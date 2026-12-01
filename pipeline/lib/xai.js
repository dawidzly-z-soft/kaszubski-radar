'use strict';
/**
 * Klient xAI Grok (Responses API: POST {base}/responses). Liczy tokeny i koszt każdego wywołania,
 * pilnuje twardego limitu wywołań na przebieg (MAX_GROK_CALLS) i zapisuje zużycie do api_usage.
 */
const { log } = require('./log');

class BudgetExceeded extends Error { constructor(m) { super(m); this.code = 'GROK_BUDGET'; } }

class Grok {
  constructor(cfg, db, runRef) {
    this.cfg = cfg; this.db = db; this.runRef = runRef;
    this.calls = 0; this.usage = { input: 0, cached: 0, output: 0, reasoning: 0, webSearch: 0, xSearch: 0, cost: 0 };
    this.byPurpose = {};
    this.prices = {};          // model → { in, cached, out } USD / 1 mln tokenów (z GET /v1/language-models)
    this.monthSpent = 0;       // koszt z api_usage w bieżącym miesiącu (przed tym przebiegiem)
    this.runAllowance = Infinity;
    this.stopReason = null;
  }
  remaining() { return this.stopReason ? 0 : this.cfg.maxGrokCalls - this.calls; }
  budgetLeft() { return this.cfg.monthlyBudgetUsd - this.monthSpent - this.usage.cost; }

  /** Cennik modeli prosto z API (bez zgadywania). Jednostka API: 1e-4 USD za 1 mln tokenów (12500 → 1,25 USD). */
  async loadPrices() {
    try {
      const r = await fetch(this.cfg.xaiBase.replace(/\/$/, '') + '/language-models', { headers: { Authorization: `Bearer ${this.cfg.xaiKey}` }, signal: AbortSignal.timeout(20000) });
      const j = await r.json();
      for (const m of j.models || []) {
        const p = { in: m.prompt_text_token_price / 1e4, cached: (m.cached_prompt_text_token_price ?? m.prompt_text_token_price) / 1e4, out: m.completion_text_token_price / 1e4 };
        for (const id of [m.id, ...(m.aliases || [])]) this.prices[id] = p;
      }
    } catch (e) { log.warn('Nie udało się pobrać cennika xAI – używam cen z konfiguracji: ' + e.message); }
  }
  priceFor(model) { return this.prices[model] || this.cfg.price; }

  /** Ustala budżet: miesięczny (twardy) i przydział na ten przebieg = pozostały budżet / pozostałe dni × 2. */
  setBudget(monthSpent) {
    this.monthSpent = monthSpent || 0;
    const now = new Date(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date()) + 'T12:00:00Z');
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const daysLeft = daysInMonth - now.getUTCDate() + 1;
    const left = this.cfg.monthlyBudgetUsd - this.monthSpent;
    this.runAllowance = Math.max(0, (left / daysLeft) * 2);
    if (left <= 0) this.stopReason = `budżet miesięczny ${this.cfg.monthlyBudgetUsd} USD wyczerpany (wydano ${this.monthSpent.toFixed(4)} USD)`;
    return { left, daysLeft, runAllowance: this.runAllowance };
  }

  /** Jedno wywołanie. opts: { purpose, system, user, schema, schemaName, webSearch, maxOutputTokens } */
  async call(opts) {
    if (!this.cfg.xaiKey) throw new Error('Brak XAI_API_KEY');
    if (this.stopReason) throw new BudgetExceeded(this.stopReason);
    if (this.calls >= this.cfg.maxGrokCalls) throw new BudgetExceeded(`limit wywołań Grok (${this.cfg.maxGrokCalls}) wyczerpany`);
    const reserve = opts.reserveUsd || 0; // np. zapas na teksty postów
    if (this.budgetLeft() - reserve <= 0) { this.stopReason = `budżet miesięczny ${this.cfg.monthlyBudgetUsd} USD wyczerpany`; throw new BudgetExceeded(this.stopReason); }
    if (opts.purpose !== 'compose' && this.usage.cost + reserve >= this.runAllowance) throw new BudgetExceeded(`dzienny przydział budżetu (${this.runAllowance.toFixed(3)} USD) wykorzystany`);
    this.calls++;
    const model = opts.model || this.cfg.xaiModel;
    const body = {
      model,
      store: false,
      temperature: 0,
      input: [{ role: 'system', content: opts.system }, { role: 'user', content: opts.user }],
    };
    if (opts.maxOutputTokens) body.max_output_tokens = opts.maxOutputTokens;
    if (opts.schema) body.text = { format: { type: 'json_schema', name: opts.schemaName || 'out', strict: true, schema: opts.schema } };
    if (opts.webSearch) body.tools = [{ type: 'web_search', user_location: { type: 'approximate', country: 'PL', region: 'Pomorskie', timezone: 'Europe/Warsaw' } }];

    let res, json, lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        res = await fetch(this.cfg.xaiBase.replace(/\/$/, '') + '/responses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.cfg.xaiKey}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.webSearch ? 240000 : 120000),
        });
        json = await res.json().catch(() => ({}));
        if (res.ok) break;
        lastErr = new Error(`xAI HTTP ${res.status}: ${(json.error && (json.error.message || json.error)) || json.code || ''}`);
        if (![429, 500, 502, 503, 504].includes(res.status)) break;
      } catch (e) { lastErr = e; }
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
    if (!res || !res.ok) throw lastErr || new Error('xAI: brak odpowiedzi');

    const u = this.recordUsage(json, opts.purpose, model);
    const text = json.output_text || (json.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('');
    const citations = (json.output || []).flatMap(o => o.content || []).flatMap(c => c.annotations || []).map(a => a.url).filter(Boolean);
    let data = null;
    if (opts.schema) {
      try { data = JSON.parse(text); } catch (e) { const err = new Error('Nie udało się sparsować JSON z Groka: ' + e.message); err.raw = text.slice(0, 500); throw err; }
    }
    return { text, data, usage: u, citations, raw: json };
  }

  recordUsage(json, purpose, model) {
    const u = json.usage || {};
    const input = u.input_tokens || u.prompt_tokens || 0;
    const cached = (u.input_tokens_details && u.input_tokens_details.cached_tokens) || (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0;
    const output = u.output_tokens || u.completion_tokens || 0;
    const reasoning = (u.output_tokens_details && u.output_tokens_details.reasoning_tokens) || 0;
    // liczba wywołań narzędzi po stronie serwera – xAI podaje ją w usage; awaryjnie liczymy elementy output
    const std = u.server_side_tool_usage_details || {};
    let web = std.web_search_calls ?? u.num_server_side_tools_used ?? 0;
    if (!web) web = (json.output || []).filter(o => o.type === 'web_search_call').length;
    const xs = std.x_search_calls || 0;
    const p = { ...this.priceFor(model), webSearchCall: this.cfg.price.webSearchCall };
    let cost = ((input - cached) * p.in + cached * p.cached + output * p.out) / 1e6 + web * p.webSearchCall;
    if (typeof u.cost_in_usd_ticks === 'number') cost = u.cost_in_usd_ticks / 1e10; // jeśli API zwraca koszt – bierzemy go
    const rec = { input, cached, output, reasoning, webSearch: web, xSearch: xs, cost };
    for (const k of Object.keys(this.usage)) this.usage[k] += rec[k] || 0;
    const b = (this.byPurpose[purpose] = this.byPurpose[purpose] || { calls: 0, cost: 0, input: 0, output: 0, webSearch: 0 });
    b.calls++; b.cost += cost; b.input += input; b.output += output; b.webSearch += web;
    this.db.insertUsage({
      run_id: this.runRef.id, provider: 'xai', model, purpose,
      input_tokens: input, cached_tokens: cached, output_tokens: output, reasoning_tokens: reasoning,
      web_search_calls: web, x_search_items: xs, cost_usd: Number(cost.toFixed(6)),
    }).catch(e => log.warn('api_usage: ' + e.message));
    return rec;
  }
}

module.exports = { Grok, BudgetExceeded };
