'use strict';
/**
 * Tworzy TYMCZASOWE symbole-zastępniki (PLACEHOLDER) do testu potoku.
 * Docelowo administrator wgrywa własne pliki 01-muzyka.png … 11-inne.png do banner/symbols/.
 * Zastępniki są wyraźnie podpisane „PLACEHOLDER” i NIE nadają się do publikacji.
 */
const fs = require('fs'); const path = require('path'); const sharp = require('sharp');
const { SYMBOLS } = require('../src/symbols');
const OUT = path.join(__dirname, 'symbols-placeholder');
fs.mkdirSync(OUT, { recursive: true });
const NAVY = '#0B2545', BLUE = '#5FA8D3', LIGHT = '#CFE6F5';

// proste, geometryczne kształty – tylko po to, by odróżnić symbole w teście
const shapes = {
  muzyka:     `<path d="M400 170c-95 0-150 80-150 190v120l-55 75h410l-55-75V360c0-110-55-190-150-190z" fill="${NAVY}"/><circle cx="400" cy="590" r="38" fill="${BLUE}"/>`,
  literatura: `<path d="M400 160c40 90 40 210 0 330c-40-120-40-240 0-330z" fill="${NAVY}"/><path d="M400 490c-60-110-170-150-230-130c40 70 120 130 230 130zM400 490c60-110 170-150 230-130c-40 70-120 130-230 130z" fill="${BLUE}"/><rect x="390" y="490" width="20" height="130" fill="${NAVY}"/>`,
  sztuka:     `<circle cx="400" cy="420" r="190" fill="${NAVY}"/><path d="M345 230l55-70 55 70z" fill="${NAVY}"/><circle cx="350" cy="400" r="28" fill="${BLUE}"/><circle cx="440" cy="380" r="28" fill="${BLUE}"/><circle cx="400" cy="460" r="28" fill="${BLUE}"/><circle cx="460" cy="470" r="28" fill="${BLUE}"/><circle cx="340" cy="490" r="28" fill="${BLUE}"/>`,
  warsztaty:  [...Array(8)].map((_, i) => `<ellipse cx="400" cy="270" rx="45" ry="110" fill="${i % 2 ? BLUE : NAVY}" transform="rotate(${i * 45} 400 400)"/>`).join('') + `<circle cx="400" cy="400" r="60" fill="${LIGHT}" stroke="${NAVY}" stroke-width="14"/>`,
  nauka:      [...Array(10)].map((_, i) => `<path d="M400 400l-28-170h56z" fill="${i % 2 ? BLUE : NAVY}" transform="rotate(${i * 36} 400 400)"/>`).join('') + `<circle cx="400" cy="400" r="55" fill="${NAVY}"/>`,
  festyny:    [...Array(7)].map((_, i) => `<ellipse cx="400" cy="300" rx="34" ry="130" fill="${i % 2 ? BLUE : NAVY}" transform="rotate(${-72 + i * 24} 400 520)"/>`).join('') + `<path d="M330 520h140l-30 90h-80z" fill="${NAVY}"/>`,
  sport:      `<path d="M400 640V200" stroke="${NAVY}" stroke-width="18" fill="none"/>` + [...Array(5)].map((_, i) => `<ellipse cx="${i % 2 ? 470 : 330}" cy="${250 + i * 75}" rx="70" ry="30" fill="${i % 2 ? BLUE : NAVY}" transform="rotate(${i % 2 ? -30 : 30} ${i % 2 ? 470 : 330} ${250 + i * 75})"/>`).join(''),
  rodzina:    [...Array(12)].map((_, i) => `<path d="M400 400l-22-210h44z" fill="${BLUE}" transform="rotate(${i * 30} 400 400)"/>`).join('') + `<circle cx="400" cy="400" r="120" fill="${NAVY}"/>`,
  kaszuby:    `<path d="M400 620C230 500 170 410 170 330c0-80 60-130 120-130c50 0 85 30 110 70c25-40 60-70 110-70c60 0 120 50 120 130c0 80-60 170-230 290z" fill="${NAVY}"/><path d="M400 520c-80-60-120-110-120-160c0-35 25-60 55-60c30 0 50 20 65 45c15-25 35-45 65-45c30 0 55 25 55 60c0 50-40 100-120 160z" fill="${BLUE}"/>`,
  kulinaria:  `<path d="M400 620V420" stroke="${NAVY}" stroke-width="18"/><path d="M290 250c0 120 50 180 110 180s110-60 110-180l-55 60-55-90-55 90z" fill="${NAVY}"/><path d="M400 520c-40-50-110-60-150-40c40 40 100 50 150 40zM400 560c40-50 110-60 150-40c-40 40-100 50-150 40z" fill="${BLUE}"/>`,
  inne:       `<circle cx="400" cy="400" r="200" fill="none" stroke="${BLUE}" stroke-width="16"/><circle cx="400" cy="400" r="120" fill="#C9A227"/>`,
};

(async () => {
  for (const [cat, s] of Object.entries(SYMBOLS)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
      ${shapes[cat]}
      <rect x="120" y="680" width="560" height="84" rx="10" fill="#FFFFFF" stroke="#D7263D" stroke-width="5" stroke-dasharray="14 8"/>
      <text x="400" y="716" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="700" fill="#D7263D">PLACEHOLDER</text>
      <text x="400" y="750" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" fill="#D7263D">${s.motif} · ${s.file}</text>
    </svg>`;
    await sharp(Buffer.from(svg)).png().toFile(path.join(OUT, s.file));
    console.log('placeholder:', s.file);
  }
})();
