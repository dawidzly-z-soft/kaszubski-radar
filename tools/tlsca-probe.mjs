// Sprawdza, czy dołożenie brakującego certyfikatu pośredniego (publiczny, z AIA) pozwala zweryfikować TLS
// dla hosta, który go nie dosyła. Weryfikacja TLS pozostaje WŁĄCZONA; nic nie jest wyłączane.
import tls from 'node:tls';
import https from 'node:https';
import fs from 'node:fs';
const inter = fs.readFileSync(new URL('../certs/certum-dv-tls-g2-r39-ca.pem', import.meta.url), 'utf8');
const agent = new https.Agent({ ca: [...tls.rootCertificates, inter] });
function get(url, n = 0) {
  return new Promise((res) => {
    const req = https.get(url, { agent, headers: { 'User-Agent': 'KaszubskiRadarBot/0.2 (+https://www.facebook.com/profile.php?id=61597095029750)', Accept: 'text/html' } }, r => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && n < 5) { r.resume(); return res(get(new URL(r.headers.location, url).href, n + 1)); }
      let d = ''; r.setEncoding('utf8'); r.on('data', c => d += c);
      r.on('end', () => { const txt = d.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); res(`${r.statusCode} ${d.length}B final=${url} txt=${txt.length} "${txt.slice(0, 120)}"`); });
    });
    req.on('error', e => res(`ERR ${e.code || e.message}`));
    req.setTimeout(20000, () => req.destroy(new Error('timeout')));
  });
}
for (const u of process.argv.slice(2)) console.log(`TLS+pośredni ${u} -> ${await get(u)}`);
