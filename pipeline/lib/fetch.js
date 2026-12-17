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
/**
 * Kalendarze, w których tytuł wpisu zaczyna się od daty z adresu podstrony (np. KCK Kosakowo: „2025-12-19 Etiuda Świąteczna …”,
 * choć wydarzenie jest 19 grudnia 2026 – stary adres zostaje po skopiowaniu wpisu). Data z adresu bywa błędna, więc Grok wziąłby
 * ją za przeszłą. Jeśli w kilku następnych liniach jest wyświetlana data wydarzenia („19 gru 2026”), ona wygrywa.
 */
const PL_MON = { sty: 1, lut: 2, mar: 3, kwi: 4, maj: 5, cze: 6, lip: 7, sie: 8, wrz: 9, 'paź': 10, paz: 10, lis: 11, gru: 12 };
function fixLeadingSlugDates(text) {
  const lines = String(text).split('\n');
  const lead = /^(\d{4})-(\d{2})-(\d{2})(\s+\S.*)$/;
  const shown = /^(\d{1,2})\s+(sty|lut|mar|kwi|maj|cze|lip|sie|wrz|paź|paz|lis|gru)\S*\s+(\d{4})\s*$/i;
  for (let i = 0; i < lines.length; i++) {
    const m = lead.exec(lines[i]); if (!m || !/\[https?:[^\]]+\]/.test(m[4])) continue;
    for (let k = i + 1; k <= i + 8 && k < lines.length && !lead.test(lines[k]); k++) {
      const s = shown.exec(lines[k].trim()); if (!s) continue;
      const iso = `${s[3]}-${String(PL_MON[s[2].toLowerCase()]).padStart(2, '0')}-${s[1].padStart(2, '0')}`;
      if (iso !== `${m[1]}-${m[2]}-${m[3]}`) lines[i] = `${iso}${m[4]} (data z adresu podstrony ${m[1]}-${m[2]}-${m[3]} jest nieaktualna – obowiązuje ${iso})`;
      break;
    }
  }
  return lines.join('\n');
}
/**
 * Bilety24 – strony organizatora/obiektu (np. Teatr Zymk: organizator PROCSB Adam Hebel, obiekt „Zakątek Wyobraźni”).
 * Strona ma długie menu (lista miast) i sekcję „Popularne w serwisie” z obcymi koncertami z całej Polski; przez to tekst
 * przekracza limit i slimText wycina okna wokół dat, gubiąc tytuły wydarzeń. Zostawiamy tylko listę wydarzeń organizatora/obiektu.
 */
function trimBilety24Listing(text, url) {
  if (!/^https?:\/\/(?:www\.)?bilety24\.pl\/(?:organizator|obiekt)\//i.test(String(url || ''))) return text;
  const lines = String(text).split('\n');
  let start = lines.findIndex(l => l.trim() === 'WIDOK:');
  if (start < 0) return text;
  let end = lines.findIndex((l, i) => i > start && /^Popularne w serwisie\b/.test(l.trim()));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n');
}
/**
 * Kalendarze, w których data stoi w osobnej linii pod tytułem (np. miasto Puck: „Festiwal Kolęd… 2026” / „19 - 12 - 2026”).
 * slimText usuwa linie będące samą datą, więc tytuł tracił datę. Doklejamy taką datę (z rokiem) na koniec poprzedniej linii z tytułem.
 */
const FULL_DATE_LINE = /^\d{1,2}\s*[.\/\-]\s*\d{1,2}\s*[.\/\-]\s*\d{4}\s*r?\.?$|^\d{4}-\d{2}-\d{2}$/;
function attachStandaloneDates(text) {
  const lines = String(text).split('\n');
  const out = [];
  for (const raw of lines) {
    const l = raw.replace(/\s+/g, ' ').trim();
    if (FULL_DATE_LINE.test(l)) {
      let j = out.length - 1;
      while (j >= 0 && !out[j].replace(/\s+/g, ' ').trim()) j--;
      const prev = j >= 0 ? out[j].replace(/\s+/g, ' ').trim() : '';
      if (prev && prev.length >= 4 && !/[\d]\s*[.\/\-]\s*\d/.test(prev) && !/^zobacz/i.test(prev)) { out[j] = out[j].trimEnd() + ' – ' + l; continue; }
    }
    out.push(raw);
  }
  return out.join('\n');
}
function slimText(text, limit) {
  text = attachStandaloneDates(fixLeadingSlugDates(text));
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


/**
 * Nagłówki zwykłej przeglądarki (SS-20). Część serwerów (WAF) odrzuca klientów bez typowych nagłówków Accept.
 * To nie jest obchodzenie zabezpieczeń: nie rozwiązujemy captchy ani wyzwań JS – jeśli serwer zwróci stronę
 * weryfikacji, źródło jest oznaczane jako zablokowane (patrz isChallengePage).
 */
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
/** Serwery, które odrzucają nagłówki przeglądarki (403), a przyjmują nasz jawny identyfikator bota (sprawdzone z Actions 11.12.2026, SS-22). */
const BOT_UA = 'KaszubskiRadarBot/0.2 (+https://www.facebook.com/profile.php?id=61597095029750)';
const BOT_UA_HOSTS = ['bytow.com.pl', 'kupbilecik.pl'];
function wantsBotUa(url) { try { const h = new URL(url).hostname.replace(/^www\./, ''); return BOT_UA_HOSTS.some(b => h === b || h.endsWith('.' + b)); } catch { return false; } }
function requestHeaders(cfg, url) {
  if ((cfg && cfg.browserHeaders === false) || (url && wantsBotUa(url))) return { 'User-Agent': (cfg && cfg.userAgent) || BOT_UA, 'Accept-Language': 'pl,en;q=0.5', Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/json;q=0.9,*/*;q=0.8' };
  return {
    'User-Agent': BROWSER_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml;q=0.8,application/json;q=0.7,*/*;q=0.5',
    'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7',
    'Upgrade-Insecure-Requests': '1',
  };
}

/**
 * Strona weryfikacji antybotowej (Cloudflare „Just a moment…”, „Proszę czekać…”, „One moment, please…”, JDM Shield).
 * Rozpoznajemy po tytule / charakterystycznym skrypcie – NIE po słowie „captcha” (występuje w zwykłych formularzach).
 */
function isChallengePage(body, status) {
  if (!body) return false;
  const head = String(body).slice(0, 20000);
  const title = ((head.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim();
  if (/^(just a moment|one moment, please|proszę czekać|please wait|attention required)/i.test(title)) return true;
  if (/weryfikacja bezpiecze/i.test(title)) return true;
  if (/cf-chl-|challenge-platform|cf_chl_opt|_cf_chl/.test(head) && String(body).length < 60000) return true;
  if (status === 202 && /jdm|shield|weryfikacja/i.test(head)) return true;
  return false;
}

async function fetchText(url, cfg, extraHeaders = {}, attempt = 1) {
  let res;
  try {
    res = await fetch(url, {
    redirect: 'follow',
    headers: { ...requestHeaders(cfg, url), ...extraHeaders },
    signal: AbortSignal.timeout(cfg.fetchTimeoutMs),
    });
  } catch (e) {
    // chwilowe błędy sieci (ECONNRESET, timeout połączenia…) – do dwóch ponownych prób (3 s, 6 s); źródła Bytowa, Lęborka i parków zawodziły przez pojedyncze timeouty
    if (attempt < 3) { await new Promise(r => setTimeout(r, 3000 * attempt)); return fetchText(url, cfg, extraHeaders, attempt + 1); }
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
 * Zrzeszenie Kaszubsko-Pomorskie: kaszubi.pl to aplikacja JS, ale ma publiczne API JSON (to samo, z którego korzysta strona):
 *   • /event/list           – kalendarz wydarzeń ZKP (data wydarzenia w polu date),
 *   • /message/list/1       – komunikaty oddziałów terenowych (ok. 70 oddziałów; zaproszenia, relacje; date = data publikacji),
 *   • /news/list            – aktualności centrali.
 * Z listy budujemy zwykły tekst (tytuł, oddział, miejsce, opis, link do podstrony). Strona widoku ma adres /events|messages|news/view/<klucz>
 * (UWAGA: sam klucz, bez numeru – wcześniejszy adres z numerem odsyłał do listy).
 */
const ZKP_KINDS = { event: { web: 'events', api: 'event' }, message: { web: 'messages', api: 'message' }, news: { web: 'news', api: 'news' } };
const ZKP_API = 'https://api.kaszubi.osadmin.pl/api/portal';
function zkpKind(apiUrl) { return /\/message\//.test(apiUrl) ? 'message' : /\/news\//.test(apiUrl) ? 'news' : 'event'; }
function zkpWebUrl(kind, it) { return `https://kaszubi.pl/${ZKP_KINDS[kind].web}/view/${it.key || it.id}`; }
function zkpItemBody(it, url) {
  return htmlToText(String(it.content || ''), url).replace(/\[https?:[^\]]+\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 1500);
}
/** Strona widoku ZKP (kaszubi.pl/events|messages|news/view/<klucz>) jest renderowana w JS – tekst bierzemy z API. Zwraca { status, body, finalUrl } albo null. */
async function fetchZkpPage(url, cfg) {
  const m = /^https?:\/\/(?:www\.)?kaszubi\.pl\/(events|messages|news)\/view\/(?:\d+\/)?([^/?#]+)/i.exec(url || '');
  if (!m) return null;
  const kind = Object.keys(ZKP_KINDS).find(k => ZKP_KINDS[k].web === m[1].toLowerCase());
  const r = await fetchText(`${ZKP_API}/${ZKP_KINDS[kind].api}/view/${m[2]}`, cfg, { Accept: 'application/json' });
  if (r.status >= 400 || !r.body) return { status: r.status || 502, body: '', finalUrl: url };
  let it; try { it = JSON.parse(r.body); } catch { return { status: 502, body: '', finalUrl: url }; }
  const webUrl = zkpWebUrl(kind, it);
  const body = `<h1>${it.title || ''}</h1><p>${it.shortDescription || ''}</p>${it.place ? `<p>Miejsce: ${it.place}</p>` : ''}${it.content || ''}`;
  return { status: 200, body, finalUrl: webUrl };
}
/** Pobranie strony wydarzenia: zwykły GET, a dla kaszubi.pl – przez API. */
async function fetchPage(url, cfg, extraHeaders) {
  const z = await fetchZkpPage(url, cfg);
  return z || await fetchText(url, cfg, extraHeaders);
}

async function fetchZkpApi(src, cfg) {
  const api = src.rss_url || `${ZKP_API}/event/list`;
  const kind = zkpKind(api);
  const r = await fetchText(api, cfg, { Accept: 'application/json' });
  if (r.status >= 400 || !r.body) return { ok: false, status: r.status, url: api, error: 'HTTP ' + r.status };
  let items; try { items = JSON.parse(r.body); } catch { return { ok: false, status: r.status, url: api, error: 'API: niepoprawny JSON' }; }
  if (!Array.isArray(items)) items = Object.values(items).find(Array.isArray) || [];
  // wydarzenia: data = termin (bierzemy od 2 dni wstecz); komunikaty/aktualności: data = publikacja (zaproszenia z ostatnich 45 dni)
  const minDate = new Date(Date.now() - (kind === 'event' ? 2 : 45) * 864e5);
  const dateOf = it => new Date(kind === 'event' ? it.date : (it.publicationDate || it.date));
  const upcoming = items.filter(it => it && it.isActive !== false && it.title && (!dateOf(it).getTime() || dateOf(it) >= minDate));
  const label = { event: 'kalendarz wydarzeń', message: 'komunikat oddziału terenowego', news: 'aktualności' }[kind];
  const blocks = upcoming.map(it => {
    const url = zkpWebUrl(kind, it);
    const body = zkpItemBody(it, url);
    const part = it.part && it.part.name;
    return [`### ${it.title}`, `Link: ${url}`, part ? `Oddział ZKP: ${part}` : '', it.place ? `Miejsce: ${it.place}` : '',
      `Źródło: ${label} Zrzeszenia Kaszubsko-Pomorskiego (kaszubi.pl)${kind === 'event' ? ' – organizatora podawaj tylko, jeśli opis go wymienia' : (part ? ` – oddział ${part} jest organizatorem tylko, jeśli opis tak mówi` : '')}${kind === 'event' ? '' : `; data publikacji: ${String(it.publicationDate || it.date || '').slice(0, 10)}`}`,
      (it.shortDescription || '').replace(/\s+/g, ' ').trim(), body].filter(Boolean).join('\n');
  });
  const text = blocks.join('\n\n').slice(0, cfg.pageTextLimit || 8000);
  if (!blocks.length) return { ok: true, status: 304, unchanged: true, url: api }; // brak nadchodzących – nic do ekstrakcji
  return { ok: true, status: 200, text, hash: sha256(text), url: 'https://kaszubi.pl/' + ZKP_KINDS[kind].web + '/list' };
}

async function fetchSource(src, cfg) {
  try {
    if (src.fetch_method === 'zkp_api') return await fetchZkpApi(src, cfg);
    if (src.fetch_method === 'fb_page') return await require('./fb-pages').fetchFbPage(src, cfg); // oficjalne Graph API (PPCA), domyślnie wyłączone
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
    if (isChallengePage(r.body, r.status)) return { ok: false, status: r.status, url, error: `HTTP ${r.status} – strona weryfikacji antybotowej (blokada dla serwerów; nie obchodzimy jej)` };
    if (r.status < 200 || r.status >= 400 || !r.body) return { ok: false, status: r.status, url, error: 'HTTP ' + r.status };
    const text = slimText(trimBilety24Listing(htmlToText(r.body, r.finalUrl), r.finalUrl), cfg.pageTextLimit);
    if (text.length < 200) return { ok: false, status: r.status, url, error: 'za mało treści (' + text.length + ' znaków) – strona renderowana JS lub blokada' };
    return { ok: true, status: r.status, text, hash: sha256(text), etag: r.etag, lastModified: r.lastModified, url: r.finalUrl };
  } catch (e) {
    return { ok: false, status: 0, url: src.url, error: (e.name === 'TimeoutError' ? 'timeout' : e.message) + (e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : '') };
  }
}

module.exports = { attachStandaloneDates, trimBilety24Listing, fixLeadingSlugDates, wantsBotUa, fetchSource, fetchText, fetchPage, fetchZkpPage, htmlToText, slimText, sha256, isChallengePage, requestHeaders };
