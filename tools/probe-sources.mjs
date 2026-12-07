// Sonda źródeł: dla każdego URL próbuje kilku wariantów nagłówków (bez łamania zabezpieczeń – tylko zwykłe żądania GET).
import fs from 'node:fs';
const urls = fs.readFileSync(new URL('./probe-urls.txt', import.meta.url), 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const variants = {
  bot: { 'User-Agent': 'KaszubskiRadarBot/0.2 (+https://www.facebook.com/profile.php?id=61597095029750)', 'Accept-Language': 'pl,en;q=0.5', Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/json;q=0.9,*/*;q=0.8' },
  chrome: { 'User-Agent': CHROME, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8', 'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7', 'Upgrade-Insecure-Requests': '1', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none', 'Sec-Fetch-User': '?1' },
};
async function one(u, h) {
  const t0 = Date.now();
  try {
    const r = await fetch(u, { redirect: 'follow', headers: h, signal: AbortSignal.timeout(25000) });
    const t = await r.text();
    const title = ((t.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim().replace(/\s+/g, ' ').slice(0, 50);
    const kind = /<rss[\s>]|<feed[\s>]/i.test(t) ? 'rss' : /<urlset|<sitemapindex/i.test(t) ? 'sitemap' : /^\s*[\[{]/.test(t) ? 'json' : 'html';
    const challenge = /Proszę czekać|Just a moment|One moment, please|cf-chl|challenge-platform|captcha/i.test(t) ? ' CHALLENGE' : '';
    const txt = t.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return `${r.status} ${t.length}B ${kind}${challenge} txt=${txt.length} "${title}" srv=${r.headers.get('server') || ''}${r.url !== u ? ' -> ' + r.url : ''}`;
  } catch (e) {
    return `ERR ${e.name === 'TimeoutError' ? 'timeout' : e.message} ${e.cause ? (e.cause.code || e.cause.message) : ''} (${Date.now() - t0}ms)`;
  }
}
for (const u of urls) {
  const a = await one(u, variants.bot);
  const b = await one(u, variants.chrome);
  console.log(`${u}\n    bot:    ${a}\n    chrome: ${b}`);
}
