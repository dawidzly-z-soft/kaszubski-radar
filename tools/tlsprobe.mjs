import tls from 'node:tls';
for (const h of process.argv.slice(2)) {
  await new Promise(res => {
    const s = tls.connect({ host: h, port: 443, servername: h, rejectUnauthorized: false, timeout: 15000 }, () => {
      const c = s.getPeerCertificate(true);
      const chain = []; let x = c; const seen = new Set();
      while (x && !seen.has(x.fingerprint)) { seen.add(x.fingerprint); chain.push(`${x.subject?.CN} <- ${x.issuer?.CN}`); x = x.issuerCertificate; }
      console.log(`TLS ${h}: authorized=${s.authorized} err=${s.authorizationError || ''}\n   SAN=${c.subjectaltname}\n   chain: ${chain.join(' | ')}`);
      s.end(); res();
    });
    s.on('error', e => { console.log(`TLS ${h}: ERR ${e.code || e.message}`); res(); });
    s.on('timeout', () => { console.log(`TLS ${h}: timeout`); s.destroy(); res(); });
  });
}
