'use strict';
/**
 * KASZUBSKI RADAR – mechanizm wyboru grafiki z biblioteki symboli.
 * Kategoria główna wydarzenia → symbol (plik PNG) z zapasowymi symbolami.
 * Nie generuje żadnych obrazów AI. Jeśli żaden plik nie przejdzie kontroli → rzuca błąd
 * (publikacja zostaje zablokowana – nigdy nie publikujemy uszkodzonej grafiki).
 */
const fs = require('fs');
const path = require('path');

// 11 symboli z identyfikacji wizualnej (sekcja 9 instrukcji)
const SYMBOLS = {
  muzyka:     { file: '01-muzyka.png',     motif: 'DZWONEK',      label: 'Koncerty i muzyka' },
  literatura: { file: '02-literatura.png', motif: 'LILIA',        label: 'Literatura i spotkania autorskie' },
  sztuka:     { file: '03-sztuka.png',     motif: 'GRANAT',       label: 'Teatr, kino i wystawy' },
  warsztaty:  { file: '04-warsztaty.png',  motif: 'ROZETA',       label: 'Warsztaty i rękodzieło' },
  nauka:      { file: '05-nauka.png',      motif: 'CHABER',       label: 'Nauka i wykłady' },
  festyny:    { file: '06-festyny.png',    motif: 'PALMETA',      label: 'Festyny i jarmarki' },
  sport:      { file: '07-sport.png',      motif: 'GAŁĄZKA',      label: 'Sport i turystyka' },
  rodzina:    { file: '08-rodzina.png',    motif: 'SŁONECZKO',    label: 'Dzieci i rodzina' },
  kaszuby:    { file: '09-kaszuby.png',    motif: 'SERCE',        label: 'Kultura kaszubska' },
  kulinaria:  { file: '10-kulinaria.png',  motif: 'TULIPAN',      label: 'Kulinaria i KGW' },
  inne:       { file: '11-inne.png',       motif: 'ZŁOTY PUNKT',  label: 'Pozostałe wydarzenia' },
  // KONKURSY (13.12.2026): brak osobnego symbolu w bibliotece – stary baner (zapasowy) używa symbolu ogólnego
  konkursy:   { file: '11-inne.png',       motif: 'ZŁOTY PUNKT',  label: 'Konkursy' },
};

// 19 dziedzin z sekcji 3 instrukcji → 11 kategorii graficznych
const DOMAIN_TO_CATEGORY = {
  'koncerty i muzyka': 'muzyka',
  'kultura i sztuka': 'sztuka',
  'teatr, kino i wystawy': 'sztuka',
  'spotkania autorskie i premiery książek': 'literatura',
  'warsztaty i rękodzieło': 'warsztaty',
  'wykłady, konferencje i debaty': 'nauka',
  'sport, rajdy, biegi i spływy': 'sport',
  'festyny, jarmarki i dożynki': 'festyny',
  'wydarzenia dla dzieci i rodzin': 'rodzina',
  'kultura i tradycja kaszubska': 'kaszuby',
  'historia i regionalistyka': 'nauka',
  'gastronomia i wydarzenia kulinarne': 'kulinaria',
  'działalność kół gospodyń wiejskich': 'kulinaria',
  'wydarzenia parafialne i pielgrzymki': 'inne',
  'edukacja i nauka': 'nauka',
  'turystyka i rekreacja': 'sport',
  'wydarzenia samorządowe': 'inne',
  'wydarzenia organizacji społecznych': 'inne',
  'inne interesujące wydarzenia lokalne': 'inne',
};

// Słowa kluczowe – używane, gdy Grok nie zwróci kategorii albo zwróci nieznaną.
// Kolejność ma znaczenie: konkursy, potem kultura kaszubska (priorytet regionalny).
const KEYWORDS = [
  ['konkursy',   /\bkonkurs|\bdyktand|recytatorsk|\bturniej\w* (recytat|piosenk|wiedz)/],
  ['kaszuby',    /kaszub|kaszëb|kaszëbsk|pomeran|zrzeszeni[ea] kaszubsko|haft kaszub|tabaka|kaszubsk/],
  ['kulinaria',  /\bkgw\b|koło gospodyń|kola gospodyn|kulinar|gastronom|degustac|smak|festiwal (pierog|zup|nalew)|kuchni/],
  ['muzyka',     /koncert|recital|festiwal muz|jazz|rock|disco|chór|chor\b|orkiestr|filharmon|opera|kapel/],
  ['literatura', /spotkanie autorskie|premiera książki|promocja książki|poezj|pisarz|literac|wieczór autorski|czytani/],
  ['sztuka',     /spektakl|teatr|kino|film|seans|wystaw|wernisaż|galeri|performance|stand-?up|kabaret/],
  ['warsztaty',  /warsztat|rękodzie|rekodziel|haft|ceramik|zajęcia plastyczne|kurs/],
  ['nauka',      /wykład|wyklad|konferencj|debat|seminari|prelekcj|histori|regionalist|naukow|edukac/],
  ['sport',      /bieg|maraton|rajd|spływ|splyw|rower|turniej|mecz|zawody|nordic|triathlon|kajak|wędrów|turyst|rekreac/],
  ['festyny',    /festyn|jarmark|dożynk|dozynk|piknik|odpust|święto (miasta|gminy|wsi)|kiermasz/],
  ['rodzina',    /dla dzieci|rodzin|familij|mikołaj|bajk|dzień dziecka|maluch/],
];

function normalizeCategory(raw) {
  if (!raw) return null;
  const k = String(raw).trim().toLowerCase();
  if (SYMBOLS[k]) return k;
  if (DOMAIN_TO_CATEGORY[k]) return DOMAIN_TO_CATEGORY[k];
  return null;
}

function categoryFromText(text) {
  const t = String(text || '').toLowerCase();
  for (const [cat, re] of KEYWORDS) if (re.test(t)) return cat;
  return 'inne';
}

/** Ustala kategorię graficzną: 1) kategoria od Groka, 2) dziedzina z instrukcji, 3) słowa kluczowe, 4) 'inne'. */
function resolveCategory(event) {
  return normalizeCategory(event.category)
      || normalizeCategory(event.domain)
      || categoryFromText([event.title, event.event_type, event.description].join(' '));
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Kontrola pliku symbolu: istnieje, podpis PNG, rozmiar, wymiary (sprawdzane przez sharp – asynchronicznie). */
async function checkSymbolFile(fullPath) {
  try {
    const st = fs.statSync(fullPath);
    if (st.size < 512) return { ok: false, reason: 'plik za mały' };
    const fd = fs.openSync(fullPath, 'r'); const head = Buffer.alloc(8); fs.readSync(fd, head, 0, 8, 0); fs.closeSync(fd);
    if (!head.equals(PNG_SIG)) return { ok: false, reason: 'to nie jest PNG' };
    const sharp = require('sharp');
    const meta = await sharp(fullPath).metadata();
    if (!meta.width || meta.width < 256 || meta.height < 256) return { ok: false, reason: `za mała rozdzielczość ${meta.width}x${meta.height}` };
    await sharp(fullPath).stats(); // pełne zdekodowanie – wykrywa uszkodzone dane
    return { ok: true, width: meta.width, height: meta.height, hasAlpha: !!meta.hasAlpha };
  } catch (e) {
    return { ok: false, reason: e.code === 'ENOENT' ? 'brak pliku' : 'uszkodzony plik: ' + e.message };
  }
}

/**
 * Wybór symbolu z zapasowymi: [kategoria] → [inne (ZŁOTY PUNKT – symbol ogólny)] → [kaszuby (SERCE – symbol regionalny)].
 * Zwraca { category, file, path, motif, fallbackUsed, tried[] } albo rzuca błąd SYMBOL_UNAVAILABLE.
 */
async function selectSymbol(event, libraryDir) {
  const primary = resolveCategory(event);
  const chain = [...new Set([primary, 'inne', 'kaszuby'])];
  const tried = [];
  for (const cat of chain) {
    const s = SYMBOLS[cat];
    const full = path.join(libraryDir, s.file);
    const res = await checkSymbolFile(full);
    tried.push({ category: cat, file: s.file, ...res });
    if (res.ok) return { category: primary, symbolCategory: cat, file: s.file, path: full, motif: s.motif, fallbackUsed: cat !== primary, tried };
  }
  const err = new Error('SYMBOL_UNAVAILABLE: brak poprawnego symbolu w bibliotece – publikacja wstrzymana');
  err.code = 'SYMBOL_UNAVAILABLE'; err.tried = tried; throw err;
}

module.exports = { SYMBOLS, DOMAIN_TO_CATEGORY, resolveCategory, categoryFromText, selectSymbol, checkSymbolFile };
