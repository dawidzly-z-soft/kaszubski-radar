'use strict';
/**
 * KASZUBSKI RADAR – generator banera (SVG + Sharp). Bez AI, bez tokenów Groka.
 * Użycie (CLI):
 *   node banner/generate-banner.js --category kaszuby --out banner/output/x.png [--symbols banner/symbols] [--no-wordmark]
 *   node banner/generate-banner.js --event '{"title":"Koncert kolęd","category":"muzyka"}' --out x.png
 * Użycie (moduł / n8n Code node / Execute Command): const { generateBanner } = require('./generate-banner');
 */
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const sharp = require('sharp');
const { selectSymbol } = require('../src/symbols');

const W = 1080, H = 1350, SYMBOL_BOX = 600, CX = 540, CY = 610;
const THEMES = JSON.parse(fs.readFileSync(path.join(__dirname, 'themes.json'), 'utf8'));
const bgCache = new Map();

/** Kolor tła próbkowany z narożników wszystkich symboli w bibliotece (mediana) – dla motywu 'cream'. */
async function sampleLibraryBg(lib) {
  if (bgCache.has(lib)) return bgCache.get(lib);
  const px = [];
  for (const f of fs.readdirSync(lib).filter(f => /^\d\d-.*\.png$/.test(f))) {
    try {
      const img = sharp(path.join(lib, f)); const m = await img.metadata(); const k = Math.max(8, Math.round(Math.min(m.width, m.height) * 0.04));
      const o = Math.round(Math.min(m.width, m.height) * 0.03); // lekko od krawędzi (pomija obwódki/winiety)
      for (const [l, t] of [[o, o], [m.width - k - o, o], [o, m.height - k - o], [m.width - k - o, m.height - k - o]]) {
        const patch = await sharp(path.join(lib, f)).extract({ left: l, top: t, width: k, height: k }).ensureAlpha().png().toBuffer();
        const st = await sharp(patch).stats();          // stats() liczone na wyciętym fragmencie (osobny bufor)
        if (st.channels[3].mean < 200) continue;          // przezroczysty narożnik – nie próbkujemy
        px.push(st.channels.slice(0, 3).map(c => c.mean));
      }
    } catch (_) { /* uszkodzony plik – pomijamy przy próbkowaniu */ }
  }
  if (!px.length) { bgCache.set(lib, null); return null; }
  const med = i => { const v = px.map(p => p[i]).sort((a, b) => a - b); return Math.round(v[Math.floor(v.length / 2)]); };
  const hex = '#' + [0, 1, 2].map(i => med(i).toString(16).padStart(2, '0')).join('').toUpperCase();
  bgCache.set(lib, hex); return hex;
}
function hexRgb(hex) { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
/** Kolor papieru jednego symbolu: mediana 8 próbek (narożniki + środki boków, ok. 7% od krawędzi – tam, gdzie kończy się wygaszenie karty). */
async function paperColor(file) {
  const m = await sharp(file).metadata(); const k = Math.max(8, Math.round(Math.min(m.width, m.height) * 0.04)); const o = Math.round(Math.min(m.width, m.height) * 0.07);
  const px = []; const R = m.width - k - o, B = m.height - k - o, MX = Math.round((m.width - k) / 2), MY = Math.round((m.height - k) / 2);
  for (const [l, t] of [[o, o], [R, o], [o, B], [R, B], [MX, o], [MX, B], [o, MY], [R, MY]]) {
    const st = await sharp(await sharp(file).extract({ left: l, top: t, width: k, height: k }).ensureAlpha().png().toBuffer()).stats();
    const c = st.channels.slice(0, 3).map(x => x.mean);
    // tylko próbki „papierowe”: jasne i mało nasycone (pomija próbki, które trafiły w granat/pomarańcz grafiki)
    if (st.channels[3].mean >= 200 && Math.min(...c) > 150 && Math.max(...c) - Math.min(...c) < 50) px.push(c);
  }
  if (!px.length) return null;
  return [0, 1, 2].map(i => { const v = px.map(p => p[i]).sort((a, b) => a - b); return (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2; });
}
let grainCache = null;
/** Delikatna, deterministyczna faktura papieru (szum) – ta sama na każdym banerze. */
async function grainLayer() {
  if (grainCache) return grainCache;
  const buf = Buffer.alloc(W * H); let seed = 20261129;
  for (let i = 0; i < buf.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; buf[i] = 128 + ((seed >> 16) % 25) - 12; }
  grainCache = await sharp(buf, { raw: { width: W, height: H, channels: 1 } }).blur(0.7).toColourspace('srgb').png().toBuffer();
  return grainCache;
}
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f)))); return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(); }

async function resolveTheme(name, lib) {
  const t = { ...(THEMES[name || process.env.BANNER_THEME || THEMES.default] || THEMES.cream) };
  if (t.BG === 'auto') t.BG = (await sampleLibraryBg(lib)) || t.BG_FALLBACK;
  if (t.TINT === 'auto') t.TINT = shade(t.BG, 0.97);
  return t;
}
const TEMPLATE = path.join(__dirname, 'template.svg');
const DEFAULT_LIB = fs.existsSync(path.join(__dirname, 'symbols')) && fs.readdirSync(path.join(__dirname, 'symbols')).some(f => f.endsWith('.png'))
  ? path.join(__dirname, 'symbols') : path.join(__dirname, 'symbols-placeholder');

/** Kontrola gotowego banera – wywoływana ZAWSZE przed oznaczeniem posta jako gotowy do publikacji. */
async function validateBanner(file) {
  const problems = [];
  const buf = fs.readFileSync(file);
  if (buf.length < 15000) problems.push(`podejrzanie mały plik (${buf.length} B)`);
  if (buf.length > 4 * 1024 * 1024) problems.push('plik > 4 MB (limit FB dla zdjęć to 4 MB przy url/source – zalecane < 4 MB)');
  let meta, stats;
  try { meta = await sharp(buf).metadata(); stats = await sharp(buf).stats(); }
  catch (e) { return { ok: false, problems: ['nie da się zdekodować PNG: ' + e.message] }; }
  if (meta.format !== 'png') problems.push('format inny niż PNG: ' + meta.format);
  if (meta.width !== W || meta.height !== H) problems.push(`zły wymiar ${meta.width}x${meta.height} (wymagane ${W}x${H})`);
  const sd = stats.channels.slice(0, 3).reduce((a, c) => a + c.stdev, 0) / 3;
  if (sd < 8) problems.push('obraz prawie jednolity (pusty?) – stdev ' + sd.toFixed(1));
  // centrum musi zawierać symbol (nie może być samym tłem)
  const center = await sharp(await sharp(buf).extract({ left: CX - 150, top: CY - 150, width: 300, height: 300 }).png().toBuffer()).stats();
  const csd = center.channels.slice(0, 3).reduce((a, c) => a + c.stdev, 0) / 3;
  if (csd < 10) problems.push('brak widocznego symbolu w centrum');
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { ok: problems.length === 0, problems, width: meta.width, height: meta.height, bytes: buf.length, sha256 };
}

async function generateBanner(event, outFile, opts = {}) {
  const lib = opts.symbolsDir || DEFAULT_LIB;
  const sym = await selectSymbol(event, lib);             // rzuca SYMBOL_UNAVAILABLE, jeśli nic nie przejdzie kontroli
  const theme = await resolveTheme(opts.theme, lib);
  let svg = fs.readFileSync(TEMPLATE, 'utf8').replace(/\{\{(BG|NAVY|ACCENT|SOFT|TINT)\}\}/g, (_, k) => theme[k]);
  if (opts.wordmark === false) svg = svg.replace(/<!--WORDMARK_START-->[\s\S]*<!--WORDMARK_END-->/, '');
  let symbolPng, sw = SYMBOL_BOX, sh = SYMBOL_BOX;
  if (theme.symbolMode === 'card') {
    // symbole z własnym, papierowym tłem (ok. 4:3): pokazujemy CAŁY symbol w karcie 880×660,
    // krawędzie karty miękko wygaszone (maska z rozmyciem), więc nie widać twardego prostokąta ani różnicy odcieni tła.
    svg = svg.replace(/<!--DISC_START-->[\s\S]*?<!--DISC_END-->/, '');
    sw = 880; sh = 660; const F = theme.feather || 40; // szerokość wygaszenia krawędzi [px]
    let pipe = sharp(sym.path).resize(sw, sh, { fit: 'cover', position: 'centre' }).flatten({ background: theme.BG });
    if (theme.toneMatch) {
      // dopasowanie odcienia papieru symbolu do tła banera (mnożnik na kanał, ograniczony do ±15%)
      const paper = await paperColor(sym.path);
      if (paper) {
        const bg = hexRgb(theme.BG);
        pipe = pipe.linear(bg.map((v, i) => Math.min(1.15, Math.max(0.85, v / paper[i]))), [0, 0, 0]);
      }
    }
    const img = await pipe.png().toBuffer();
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${sw}" height="${sh}"><rect x="${F}" y="${F}" width="${sw - 2 * F}" height="${sh - 2 * F}" rx="${F}" fill="#fff"/></svg>`);
    const alpha = await sharp(await sharp({ create: { width: sw, height: sh, channels: 3, background: '#000' } }).composite([{ input: mask }]).blur(F / 2).png().toBuffer()).extractChannel(0).toBuffer();
    symbolPng = await sharp(img).removeAlpha().joinChannel(alpha).png().toBuffer();
  } else {
    svg = svg.replace(/<!--CARD_START-->[\s\S]*?<!--CARD_END-->/, '');
    symbolPng = await sharp(sym.path).resize(SYMBOL_BOX, SYMBOL_BOX, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = outFile + '.tmp.png';
  let base = await sharp(Buffer.from(svg), { density: 72 }).resize(W, H).png().toBuffer();
  if (theme.grain) base = await sharp(base).composite([{ input: await grainLayer(), blend: 'soft-light' }]).png().toBuffer();
  await sharp(base)
    .composite([{ input: symbolPng, left: CX - sw / 2, top: CY - sh / 2 }])
    .flatten({ background: theme.BG })                // gwarancja nieprzezroczystego tła w kolorze motywu
    .png({ compressionLevel: 9, palette: false })
    .toFile(tmp);
  const check = await validateBanner(tmp);
  if (!check.ok) { fs.unlinkSync(tmp); const e = new Error('BANNER_INVALID: ' + check.problems.join('; ')); e.code = 'BANNER_INVALID'; throw e; }
  fs.renameSync(tmp, outFile);                          // atomowo – nigdy nie zostaje „pół-plik”
  return { file: outFile, symbol: sym, check, theme: { name: opts.theme || process.env.BANNER_THEME || THEMES.default, ...theme }, placeholder: lib.includes('placeholder') };
}

module.exports = { generateBanner, validateBanner, resolveTheme, W, H };

if (require.main === module) {
  const a = process.argv.slice(2); const get = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const event = get('--event') ? JSON.parse(get('--event')) : { category: get('--category') || 'inne', title: get('--title') || '' };
  const out = get('--out') || path.join(__dirname, 'output', `banner-${Date.now()}.png`);
  generateBanner(event, out, { symbolsDir: get('--symbols'), theme: get('--theme'), wordmark: !a.includes('--no-wordmark') })
    .then(r => { console.log(JSON.stringify({ ok: true, file: r.file, symbol: r.symbol.file, fallbackUsed: r.symbol.fallbackUsed, placeholder: r.placeholder, theme: r.theme, check: r.check }, null, 2)); })
    .catch(e => { console.error(JSON.stringify({ ok: false, code: e.code, error: e.message, tried: e.tried })); process.exit(2); });
}
