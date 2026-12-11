// Naprawa problematycznych źródeł (SS-22): dla każdego hosta sprawdza warianty: http/https, z „www” i bez, dwa nagłówki User-Agent
// (przeglądarkowy i nasz bot), dłuższy timeout (45 s), a potem podstrony: /, kanały RSS, sitemap, WordPress REST, typowe strony wydarzeń.
// Tylko zwykłe żądania GET, bez obchodzenia zabezpieczeń (strona weryfikacji antybotowej = „nie działa”).
// Użycie: node tools/repair-probe.mjs hosty.txt   (jeden host na linię, np. „powiat.bytow.pl”)
import fs from 'node:fs';
const hosts = fs.readFileSync(process.argv[2], 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
const UAS = {
  browser: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  bot: 'KaszubskiRadarBot/0.2 (+https://www.facebook.com/profile.php?id=61597095029750)',
};
const PATHS = ['/', '/feed/', '/rss', '/rss.xml', '/feed.xml', '/aktualnosci.xml', '/asp/_private/rss.xml', '/sitemap.xml', '/wp-json/wp/v2/posts?per_page=1&_fields=id,date', '/wydarzenia', '/kalendarz', '/aktualnosci', '/kalendarz-imprez', '/asp/start,0'];
const TIMEOUT = 45000;
const MONTHS = /stycz|lut|marc|kwie|maj|czerw|lip|sierp|wrze|pa[zź]dz|listopad|grud/i;
async function get(u, ua) {
  const t0 = Date.now();
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UAS[ua], Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'pl-PL,pl;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT) });
    const b = await r.text();
    return { s: r.status, b, url: r.url, ms: Date.now() - t0 };
  } catch (e) { return { s: 0, b: '', err: (e.cause && (e.cause.code || e.cause.message)) || e.message, ms: Date.now() - t0 }; }
}
const chall = (b) => /just a moment|proszę czekać|one moment, please|cf-chl|challenge-platform|jdm shield/i.test(b.slice(0, 20000)) && b.length < 60000;
const toText = h => h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
async function one(host) {
  const bare = host.replace(/^www\./, '');
  const variants = [];
  for (const sch of ['https', 'http']) for (const h of [bare, 'www.' + bare]) for (const ua of ['browser', 'bot']) variants.push({ base: `${sch}://${h}`, ua });
  const tried = [];
  let best = null;
  for (const v of variants) {
    const r = await get(v.base + '/', v.ua);
    tried.push(`${v.base} [${v.ua}] → ${r.s || r.err} (${r.ms}ms)`);
    if (r.s === 200 && r.b.length > 500 && !chall(r.b)) { best = { ...v, r }; break; }
  }
  const out = { host, tried: tried.slice(0, 8) };
  if (!best) { console.log(JSON.stringify(out)); return; }
  out.ok = { base: new URL(best.r.url).origin, ua: best.ua, bytes: best.r.b.length, ms: best.r.ms };
  out.paths = {};
  const origin = new URL(best.r.url).origin;
  for (const p of PATHS.slice(1)) {
    const r = await get(origin + p, best.ua);
    if (r.s === 200 && !chall(r.b) && r.b.length > 200) {
      const isFeed = /<rss|<feed|<urlset|<sitemapindex/i.test(r.b.slice(0, 2000)) || /^\s*\[/.test(r.b);
      const txt = toText(r.b);
      out.paths[p] = { bytes: r.b.length, feed: isFeed || undefined, monthWords: (txt.match(new RegExp(MONTHS, 'gi')) || []).length };
    }
  }
  const home = toText(best.r.b);
  out.home = { title: ((best.r.b.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim().slice(0, 70), monthWords: (home.match(new RegExp(MONTHS, 'gi')) || []).length };
  console.log(JSON.stringify(out));
}
// po 4 hosty równolegle
for (let i = 0; i < hosts.length; i += 4) await Promise.all(hosts.slice(i, i + 4).map(h => one(h).catch(e => console.log(JSON.stringify({ host: h, error: String(e) })))));
