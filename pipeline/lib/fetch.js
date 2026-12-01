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

async function fetchText(url, cfg, extraHeaders = {}) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': cfg.userAgent, 'Accept-Language': 'pl,en;q=0.5', Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/json;q=0.9,*/*;q=0.8', ...extraHeaders },
    signal: AbortSignal.timeout(cfg.fetchTimeoutMs),
  });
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
async function fetchSource(src, cfg) {
  try {
    if (src.fetch_method === 'wp_json') {
      const wp = await tryWordPress(src, cfg);
      if (wp) { const text = wp.text.slice(0, cfg.pageTextLimit); return { ok: true, status: 200, text, hash: sha256(text), url: wp.endpoint }; }
    }
    const url = (src.fetch_method === 'rss' && src.rss_url) ? src.rss_url : src.url;
    const headers = {};
    if (src.etag) headers['If-None-Match'] = src.etag;
    if (src.last_modified) headers['If-Modified-Since'] = src.last_modified;
    const r = await fetchText(url, cfg, headers);
    if (r.status === 304) return { ok: true, status: 304, unchanged: true, url };
    if (r.status < 200 || r.status >= 400 || !r.body) return { ok: false, status: r.status, url, error: 'HTTP ' + r.status };
    const text = htmlToText(r.body, r.finalUrl).slice(0, cfg.pageTextLimit);
    if (text.length < 200) return { ok: false, status: r.status, url, error: 'za mało treści (' + text.length + ' znaków) – strona renderowana JS lub blokada' };
    return { ok: true, status: r.status, text, hash: sha256(text), etag: r.etag, lastModified: r.lastModified, url: r.finalUrl };
  } catch (e) {
    return { ok: false, status: 0, url: src.url, error: (e.name === 'TimeoutError' ? 'timeout' : e.message) + (e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : '') };
  }
}

module.exports = { fetchSource, fetchText, htmlToText, sha256 };
