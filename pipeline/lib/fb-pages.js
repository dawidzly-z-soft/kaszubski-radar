'use strict';
/**
 * Publiczne Strony Facebooka jako źródła wydarzeń – WYŁĄCZNIE oficjalną drogą Meta (Graph API + funkcja
 * „Page Public Content Access”, PPCA). Bez scrapingu, bez automatyzacji przeglądarki.
 *
 * DOMYŚLNIE WYŁĄCZONE: działa tylko przy FB_PAGES_ENABLED=true i tokenie FB_PAGES_ACCESS_TOKEN (patrz docs/meta-ppca/PRZEWODNIK.md).
 * Czyta tylko /{page-id}/feed (treść opublikowanych postów Strony), bez komentarzy, bez danych osób, bez profili prywatnych.
 * Zwraca ten sam kształt wyniku co fetchSource, więc dalej działa zwykła ekstrakcja Grokiem i weryfikacja.
 * Uwaga: wydarzenia FB (/events) są dla Stron dostępne tylko dla Marketing Partners – nie używamy ich.
 */
const crypto = require('crypto');
const fs = require('fs');

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const FIELDS = 'id,message,created_time,permalink_url,is_published'; // celowo bez from/comments/reactions – nie przetwarzamy danych osób

/** Wczytuje sources/fb_pages.json → lista aktywnych wpisów (pusta, gdy brak pliku). */
function loadFbPages(file) {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  const pages = Array.isArray(j) ? j : (j && j.pages) || [];
  return pages.filter(p => p && p.id && /^\d{5,}$/.test(String(p.page_id || '')) && p.active !== false);
}

/** Wpis z fb_pages.json → wiersz tabeli sources (fetch_method „fb_page”). Źródło nieoficjalne – wymaga potwierdzenia u organizatora. */
function fbPageToSource(p) {
  return {
    id: p.id, name: p.name || ('Strona Facebook ' + p.page_id), subregion: p.subregion || 'Kaszuby', source_type: 'media społecznościowe',
    url: 'https://www.facebook.com/' + p.page_id, rss_url: String(p.page_id), fetch_method: 'fb_page',
    is_official: false, trust_level: 3, priority: p.priority || 2, active: p.active !== false, kashubian: !!p.kashubian,
  };
}

/** Usuwa token z komunikatów (nigdy nie logujemy sekretów). */
function scrub(s, token) { s = String(s || ''); return token ? s.split(token).join('***').replace(/access_token=[^&\s"']+/g, 'access_token=***') : s.replace(/access_token=[^&\s"']+/g, 'access_token=***'); }

/**
 * Pobiera ostatnie posty publicznej Strony i składa tekst dla ekstrakcji.
 * src.rss_url = ID Strony (konwencja jak przy kaszubi.pl, gdzie rss_url niesie adres API).
 */
async function fetchFbPage(src, cfg) {
  const pageId = String(src.rss_url || '').trim();
  const url = src.url;
  if (!cfg.fbPagesEnabled) return { ok: true, status: 304, unchanged: true, url, skipped: 'FB_PAGES_ENABLED=false' }; // nic nie robimy, nie liczymy jako błąd
  const token = cfg.fbPagesToken;
  if (!token) return { ok: false, status: 0, url, error: 'brak FB_PAGES_ACCESS_TOKEN (token systemowy z dostępem PPCA)' };
  if (!/^\d{5,}$/.test(pageId)) return { ok: false, status: 0, url, error: 'nieprawidłowe ID Strony (oczekiwane liczbowe)' };
  const limit = Math.max(1, Math.min(100, cfg.fbPagesLimit || 25));
  const endpoint = `https://graph.facebook.com/${cfg.graphVersion || 'v27.0'}/${pageId}/feed?fields=${FIELDS}&limit=${limit}&access_token=${encodeURIComponent(token)}`;
  let res, body;
  try {
    res = await fetch(endpoint, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    body = await res.text();
  } catch (e) { return { ok: false, status: 0, url, error: scrub((e.name === 'TimeoutError' ? 'timeout' : e.message), token) }; }
  let j; try { j = JSON.parse(body); } catch { return { ok: false, status: res.status, url, error: 'Graph API: niepoprawny JSON (HTTP ' + res.status + ')' }; }
  if (j.error) {
    const c = j.error.code, m = scrub(j.error.message, token).slice(0, 200);
    const hint = (c === 10 || c === 200) ? ' – brak zatwierdzonej funkcji Page Public Content Access (lub token bez dostępu)' : '';
    return { ok: false, status: res.status, url, error: `Graph API ${c || ''}: ${m}${hint}` };
  }
  const minTs = Date.now() - (cfg.fbPagesMaxAgeDays || 45) * 864e5;
  const posts = (Array.isArray(j.data) ? j.data : []).filter(p => p && p.is_published !== false && typeof p.message === 'string' && p.message.trim()
    && (!p.created_time || new Date(p.created_time).getTime() >= minTs));
  if (!posts.length) return { ok: true, status: 304, unchanged: true, url };
  const blocks = posts.map(p => [
    `### Post Strony „${src.name}” z ${String(p.created_time || '').slice(0, 10)}`,
    p.permalink_url ? `Link: ${p.permalink_url}` : '',
    'Źródło: publiczny post Strony na Facebooku – wydarzenie podawaj tylko, jeśli post zawiera konkretną datę; organizatorem jest Strona, chyba że tekst mówi inaczej.',
    p.message.replace(/\s+\n/g, '\n').trim(),
  ].filter(Boolean).join('\n'));
  const text = blocks.join('\n\n').slice(0, cfg.pageTextLimit || 8000);
  return { ok: true, status: 200, text, hash: sha256(text), url };
}

module.exports = { loadFbPages, fbPageToSource, fetchFbPage, FIELDS };
