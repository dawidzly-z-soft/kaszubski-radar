'use strict';
/** Pobieranie źródeł: RSS / WordPress REST / HTML → czysty tekst + SHA-256 (pomijamy Groka, gdy treść bez zmian). */
const crypto = require('crypto');

const ENT = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '–', mdash: '—', hellip: '…', oacute: 'ó', Oacute: 'Ó', laquo: '«', raquo: '»', bdquo: '„', rdquo: '”', ldquo: '“', rsquo: '’', lsquo: '‘' };
function decodeEntities(s) {
  return s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m);
}

/** HTML/XML → tekst; zachowuje linki <a href> jako „tekst [url]”, żeby Grok mógł podać podstronę wydarzenia. */
function htmlToText(html, baseUrl) {
  let s = String(html)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style|noscript|svg|iframe|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|footer)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
    const t = inner.replace(/<[^>]+>/g, ' ').trim();
    let abs = href; try { abs = new URL(href, baseUrl).href; } catch {}
    if (!t || /^(mailto|tel|javascript):/i.test(href)) return ' ' + t + ' ';
    return ` ${t} [${abs}] `;
  });
  s = s.replace(/<br\s*\/?>|<\/(p|li|h\d|div|tr|item|entry|article|section|dt|dd)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s).replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
  return s;
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

const MONTHS_RE = /(stycz|lut|marc|kwie|maj|czerw|lip|sierp|wrze|październ|pazdziern|listopad|grud)/i;
const DATE_RE = /\b\d{1,2}[.\/\-]\d{1,2}([.\/\-]\d{2,4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\s+(stycz|lut|marc|kwie|maj|czerw|lip|sierp|wrze|październ|pazdziern|listopad|grud)/i;

/**
 * Odchudzenie tekstu przed Grokiem (koszt ∝ liczba tokenów):
 *  - usuwa krótkie linie menu, linie składające się tylko z daty/liczb, powtórzenia,
 *  - zostawia adresy URL tylko przy linkach z dłuższym opisem (prawdopodobne podstrony wydarzeń),
 *  - gdy nadal za długo: wybiera okna ±2 linie wokół linii z datą (tam są wydarzenia), potem tnie do limitu.
 * Hash liczony z tego tekstu jest stabilniejszy niż z surowego HTML → częściej „bez zmian” = bez Groka.
 */
function navUrl(u) {
  try { const p = new URL(u).pathname.replace(/\/+$/, ''); const segs = p.split('/').filter(Boolean); return segs.length <= 1 && !/\d/.test(p); } catch { return true; }
}
function slimText(text, limit) {
  const seen = new Set(); const lines = [];
  for (let l of text.split('\n')) {
    l = l.replace(/\s+/g, ' ').trim();
    l = l.replace(/\s*\[(https?:[^\]]+)\]/g, (m, u) => navUrl(u) ? '' : m); // linki menu (/, /kontakt) → bez URL; podstrony wydarzeń zostają
    if (l.length < 4 || /^[\d\s.:\-\/|]+$/.test(l)) continue;
    const key = l.toLowerCase(); if (seen.has(key)) continue; seen.add(key);
    lines.push(l);
  }
  let out = lines.join('\n');
  if (out.length <= limit) return out;
  const keep = new Set();
  lines.forEach((l, i) => { if (DATE_RE.test(l) || MONTHS_RE.test(l) && /\d/.test(l)) for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < lines.length) keep.add(k); });
  if (keep.size) out = [...keep].sort((a, b) => a - b).map(i => lines[i]).join('\n');
  return out.slice(0, limit);
}

async function fetchText(url, cfg, extraHeaders = {}, attempt = 1) {
  let res;
  try {
    res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': cfg.userAgent, 'Accept-Language': 'pl,en;q=0.5', Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/json;q=0.9,*/*;q=0.8', ...extraHeaders },
    signal: AbortSignal.timeout(cfg.fetchTimeoutMs),
    });
  } catch (e) {
    // chwilowe błędy sieci (ECONNRESET, ETIMEDOUT…) – jedna ponowna próba po 3 s
    if (attempt < 2) { await new Promise(r => setTimeout(r, 3000)); return fetchText(url, cfg, extraHeaders, attempt + 1); }
    throw e;
  }
  const body = res.status === 304 ? '' : await res.text();
  return { status: res.status, body, finalUrl: res.url || url, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'), contentType: res.headers.get('content-type') || '' };
}

/** WordPress REST: ostatnie wpisy + (jeśli jest) The Events Calendar. Zwraca tekst albo null. */
async function tryWordPress(src, cfg) {
  const base = src.url.replace(/\/+$/, '');
  for (const ep of ['/wp-json/tribe/events/v1/events?per_page=30', '/wp-json/wp/v2/posts?per_page=15&_fields=link,date,title,excerpt']) {
    try {
      const r = await fetchText(base + ep, cfg, { Accept: 'application/json' });
      if (r.status !== 200 || !/json/.test(r.contentType)) continue;
      const j = JSON.parse(r.body);
      const items = Array.isArray(j) ? j : j.events;
      if (!Array.isArray(items) || !items.length) continue;
      const lines = items.map(it => {
        if (it.start_date) return `${it.title} | start: ${it.start_date} | koniec: ${it.end_date || ''} | miejsce: ${(it.venue && (it.venue.venue + ', ' + (it.venue.city || ''))) || ''} | koszt: ${it.cost || ''} | ${it.url}\n${htmlToText(it.description || '', base).slice(0, 600)}`;
        return `${htmlToText(it.title && it.title.rendered || '', base)} | opublikowano: ${it.date} | ${it.link}\n${htmlToText(it.excerpt && it.excerpt.rendered || '', base).slice(0, 600)}`;
      });
      return { text: lines.join('\n---\n'), endpoint: base + ep, status: 200 };
    } catch { /* następny endpoint */ }
  }
  return null;
}

/** Pobiera źródło wg fetch_method. Wynik: { ok, status, text, hash, etag, lastModified, url, error } */
/**
 * Zrzeszenie Kaszubsko-Pomorskie: kaszubi.pl to aplikacja JS, ale ma publiczne API JSON z listą wydarzeń
 * (to samo, z którego korzysta strona). Budujemy z niego zwykły tekst (tytuł, miejsce, data, opis, link do podstrony).
 */
async function fetchZkpApi(src, cfg) {
  const api = src.rss_url || 'https://api.kaszubi.osadmin.pl/api/portal/event/list';
  const r = await fetchText(api, cfg, { Accept: 'application/json' });
  if (r.status >= 400 || !r.body) return { ok: false, status: r.status, url: api, error: 'HTTP ' + r.status };
  let items; try { items = JSON.parse(r.body); } catch { return { ok: false, status: r.status, url: api, error: 'API: niepoprawny JSON' }; }
  if (!Array.isArray(items)) items = Object.values(items).find(Array.isArray) || [];
  const minDate = new Date(Date.now() - 2 * 864e5);
  const upcoming = items.filter(it => it && it.isActive !== false && it.title && (!it.date || new Date(it.date) >= minDate));
  const blocks = upcoming.map(it => {
    const url = `https://kaszubi.pl/events/view/${it.id}/${it.key || ''}`;
    const body = htmlToText(String(it.content || ''), url).replace(/\[https?:[^\]]+\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    return [`### ${it.title}`, `Link: ${url}`, it.place ? `Miejsce: ${it.place}` : '', `Źródło: kalendarz wydarzeń Zrzeszenia Kaszubsko-Pomorskiego (kaszubi.pl) – organizatora podawaj tylko, jeśli opis go wymienia`,
      (it.shortDescription || '').replace(/\s+/g, ' ').trim(), body].filter(Boolean).join('\n');
  });
  const text = blocks.join('\n\n').slice(0, cfg.pageTextLimit || 8000);
  if (!blocks.length) return { ok: true, status: 304, unchanged: true, url: api }; // brak nadchodzących – nic do ekstrakcji
  return { ok: true, status: 200, text, hash: sha256(text), url: 'https://kaszubi.pl/events/list' };
}

async function fetchSource(src, cfg) {
  try {
    if (src.fetch_method === 'zkp_api') return await fetchZkpApi(src, cfg);
    if (src.fetch_method === 'wp_json') {
      const wp = await tryWordPress(src, cfg);
      if (wp) { const text = slimText(wp.text, cfg.pageTextLimit); return { ok: true, status: 200, text, hash: sha256(text), url: wp.endpoint }; }
    }
    const url = (src.fetch_method === 'rss' && src.rss_url) ? src.rss_url : src.url;
    const headers = {};
    if (src.etag) headers['If-None-Match'] = src.etag;
    if (src.last_modified) headers['If-Modified-Since'] = src.last_modified;
    const r = await fetchText(url, cfg, headers);
    if (r.status === 304) return { ok: true, status: 304, unchanged: true, url };
    if (r.status < 200 || r.status >= 400 || !r.body) return { ok: false, status: r.status, url, error: 'HTTP ' + r.status };
    const text = slimText(htmlToText(r.body, r.finalUrl), cfg.pageTextLimit);
    if (text.length < 200) return { ok: false, status: r.status, url, error: 'za mało treści (' + text.length + ' znaków) – strona renderowana JS lub blokada' };
    return { ok: true, status: r.status, text, hash: sha256(text), etag: r.etag, lastModified: r.lastModified, url: r.finalUrl };
  } catch (e) {
    return { ok: false, status: 0, url: src.url, error: (e.name === 'TimeoutError' ? 'timeout' : e.message) + (e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : '') };
  }
}

module.exports = { fetchSource, fetchText, htmlToText, slimText, sha256 };
