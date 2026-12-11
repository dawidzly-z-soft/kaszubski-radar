// Odkrywanie źródeł: dla każdego adresu sprawdza stronę, kanał RSS/Atom, WordPress REST i liczy nadchodzące daty w tekście
// (przybliżenie „czy strona realnie zwraca wydarzenia”). Tylko zwykłe żądania GET, bez obchodzenia zabezpieczeń.
// Użycie: node tools/discover-sources.mjs lista.txt   (jeden adres na linię; opcjonalnie „adres | nazwa”)
import fs from 'node:fs';
const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.6' };
const MONTHS = { stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6, lipca: 7, sierpnia: 8, wrzesnia: 9, września: 9, pazdziernika: 10, października: 10, listopada: 11, grudnia: 12 };
const today = new Date(); const t0 = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
const toText = h => h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
function upcoming(text) {
  const out = new Set();
  const push = (d, m, y) => { if (!y) y = today.getFullYear(); const ts = Date.UTC(y, m - 1, d); if (ts >= t0 - 864e5 && ts <= t0 + 120 * 864e5) out.add(`${y}-${m}-${d}`); };
  for (const m of text.matchAll(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](20\d\d)\b/g)) push(+m[1], +m[2], +m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrze[sś]nia|pa[zź]dziernika|listopada|grudnia)(?:\s+(20\d\d))?/gi)) push(+m[1], MONTHS[m[2].toLowerCase()], m[3] ? +m[3] : null);
  return out.size;
}
async function get(u, extra = {}) {
  try { const r = await fetch(u, { headers: { ...H, ...extra }, redirect: 'follow', signal: AbortSignal.timeout(20000) }); const b = await r.text(); return { s: r.status, b, url: r.url }; }
  catch (e) { return { s: 0, b: '', err: (e.cause && (e.cause.code || e.cause.message)) || e.message }; }
}
for (const ln of lines) {
  const [u, name = ''] = ln.split('|').map(s => s.trim());
  const r = await get(u);
  if (!r.s) { console.log(JSON.stringify({ u, name, err: r.err })); continue; }
  const title = ((r.b.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const txt = toText(r.b);
  const feeds = [...r.b.matchAll(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/gi)].map(m => (m[0].match(/href=["']([^"']+)/) || [])[1]).filter(Boolean).filter(h => !/comments/.test(h));
  let wp = null, feedOk = null;
  const base = new URL(r.url).origin;
  const w = await get(base + '/wp-json/wp/v2/posts?per_page=1&_fields=id,date');
  if (w.s === 200 && /^\s*\[/.test(w.b)) wp = 'wp-json';
  const fu = feeds[0] ? new URL(feeds[0], r.url).href : base + '/feed/';
  const f = await get(fu);
  if (f.s === 200 && /<rss|<feed/i.test(f.b)) { const ftxt = toText(f.b); feedOk = `${fu} (${f.b.length}B, dat≈${upcoming(ftxt)})`; }
  const chall = /just a moment|proszę czekać|one moment, please|cf-chl|challenge-platform/i.test(r.b.slice(0, 20000)) && r.b.length < 60000;
  console.log(JSON.stringify({ u, name, status: r.s, final: r.url !== u ? r.url : undefined, title, bytes: r.b.length, txt: txt.length, dates: upcoming(txt), wp, feed: feedOk, challenge: chall || undefined }));
}
