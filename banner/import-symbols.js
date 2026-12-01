'use strict';
/**
 * Import symboli administratora do banner/symbols/ pod nazwami 01-muzyka.png … 11-inne.png.
 * Użycie: node banner/import-symbols.js plik01.png plik02.png … plik11.png   (kolejność = numeracja z identyfikacji)
 * Każdy plik: kontrola dekodowania, skalowanie do max 1400 px (dłuższy bok), PNG zoptymalizowany (bez metadanych).
 */
const fs = require('fs'); const path = require('path'); const sharp = require('sharp');
const { SYMBOLS } = require('../src/symbols');
const files = process.argv.slice(2); const names = Object.values(SYMBOLS).map(s => s.file);
if (files.length !== 11) { console.error('Podaj dokładnie 11 plików w kolejności 01…11'); process.exit(1); }
const OUT = path.join(__dirname, 'symbols'); fs.mkdirSync(OUT, { recursive: true });
(async () => {
  for (let i = 0; i < 11; i++) {
    const src = files[i], dst = path.join(OUT, names[i]);
    const m = await sharp(src).metadata();
    await sharp(src).rotate().resize(1400, 1400, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9, adaptiveFiltering: true, palette: false }).toFile(dst);
    const m2 = await sharp(dst).metadata();
    console.log(`${names[i]} ← ${path.basename(src)} | ${m.width}x${m.height} ${(fs.statSync(src).size / 1e6).toFixed(1)} MB → ${m2.width}x${m2.height} ${(fs.statSync(dst).size / 1e6).toFixed(2)} MB`);
  }
})().catch(e => { console.error('BŁĄD importu:', e.message); process.exit(2); });
