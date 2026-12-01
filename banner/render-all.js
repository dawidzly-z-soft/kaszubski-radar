'use strict';
// Renderuje baner dla każdej z 11 kategorii + test zapasowego symbolu i test uszkodzonego pliku.
const fs = require('fs'); const path = require('path');
const { generateBanner } = require('./generate-banner'); const { SYMBOLS } = require('../src/symbols');
(async () => {
  const theme = process.argv[2] || process.env.BANNER_THEME || undefined;
  const symbolsDir = process.argv[3] || process.env.SYMBOLS_DIR || undefined;
  const out = process.argv[4] || path.join(__dirname, 'output'); fs.mkdirSync(out, { recursive: true });
  const results = [], files = [];
  for (const cat of Object.keys(SYMBOLS)) {
    const r = await generateBanner({ category: cat }, path.join(out, `sample-${SYMBOLS[cat].file}`), { theme, symbolsDir });
    files.push(r.file);
    results.push({ cat, file: path.basename(r.file), ok: r.check.ok, wh: `${r.check.width}x${r.check.height}`, bytes: r.check.bytes, placeholder: r.placeholder, theme: r.theme.name, bg: r.theme.BG });
  }
  // arkusz kontaktowy 4×3 (11 banerów)
  const sharp = require('sharp'); const tw = 270, th = 338, pad = 12;
  const tiles = await Promise.all(files.map(f => sharp(f).resize(tw, th).toBuffer()));
  await sharp({ create: { width: 4 * tw + 5 * pad, height: 3 * th + 4 * pad, channels: 3, background: '#E9E6E1' } })
    .composite(tiles.map((b, i) => ({ input: b, left: pad + (i % 4) * (tw + pad), top: pad + Math.floor(i / 4) * (th + pad) })))
    .png().toFile(path.join(out, 'contact-sheet.png'));
  // test fallbacku: biblioteka bez 03-sztuka.png i z uszkodzonym 01-muzyka.png
  const broken = path.join(__dirname, 'symbols-test-broken'); fs.rmSync(broken, { recursive: true, force: true }); fs.mkdirSync(broken);
  for (const f of fs.readdirSync(path.join(__dirname, 'symbols-placeholder'))) if (f !== '03-sztuka.png') fs.copyFileSync(path.join(__dirname, 'symbols-placeholder', f), path.join(broken, f));
  fs.writeFileSync(path.join(broken, '01-muzyka.png'), Buffer.from('to nie jest png'.repeat(100)));
  const fb1 = await generateBanner({ category: 'sztuka' }, path.join(out, 'test-fallback-sztuka.png'), { symbolsDir: broken });
  const fb2 = await generateBanner({ category: 'muzyka' }, path.join(out, 'test-fallback-muzyka.png'), { symbolsDir: broken });
  results.push({ test: 'brak 03-sztuka.png → fallback', used: fb1.symbol.file, fallbackUsed: fb1.symbol.fallbackUsed });
  results.push({ test: 'uszkodzony 01-muzyka.png → fallback', used: fb2.symbol.file, fallbackUsed: fb2.symbol.fallbackUsed, reason: fb2.symbol.tried[0].reason });
  // test: pusta biblioteka → błąd, brak pliku wyjściowego
  const empty = path.join(__dirname, 'symbols-test-empty'); fs.rmSync(empty, { recursive: true, force: true }); fs.mkdirSync(empty);
  try { await generateBanner({ category: 'sport' }, path.join(out, 'test-empty.png'), { symbolsDir: empty }); results.push({ test: 'pusta biblioteka', result: 'BŁĄD TESTU – powinien rzucić' }); }
  catch (e) { results.push({ test: 'pusta biblioteka → blokada publikacji', code: e.code, outputExists: fs.existsSync(path.join(out, 'test-empty.png')) }); }
  fs.rmSync(broken, { recursive: true, force: true }); fs.rmSync(empty, { recursive: true, force: true });
  console.log(JSON.stringify(results, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
