'use strict';
const crypto = require('crypto');
const PL = { 'ą':'a','ć':'c','ę':'e','ł':'l','ń':'n','ó':'o','ś':'s','ź':'z','ż':'z' };

function plain(s) {
  return String(s || '').toLowerCase()
    .replace(/[ąćęłńóśźż]/g, c => PL[c])
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // pozostałe diakrytyki (ë, ò, ù w kaszubskim)
    .replace(/[„”"'’`«»]/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// słowa, które nie odróżniają wydarzeń (szum w tytułach)
const TITLE_STOP = new Set(('zaproszenie zapraszamy zaprasza serdecznie na do w we i oraz z ze o od dla the a ' +
  'koncert spektakl wystawa wydarzenie impreza edycja edycji jubileuszowa jubileuszowy ' +
  'ogolnopolski ogolnopolska miedzynarodowy miedzynarodowa festiwal turniej bieg').split(' '));
const ROMAN = /^(?=[mdclxvi]+$)m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;

function titleKey(title) {
  return plain(title).split(' ')
    .filter(w => w && !TITLE_STOP.has(w) && !ROMAN.test(w) && !/^(19|20)\d\d$/.test(w) && !/^\d{1,2}$/.test(w))
    .join(' ');
}

const VENUE_STOP = new Set('ul ulica al aleja pl plac sala scena duza mala im imienia budynek nr'.split(' '));
function venueKey(venue) { return plain(venue).split(' ').filter(w => w && !VENUE_STOP.has(w)).slice(0, 4).join(' '); }
function townKey(town) { return plain(town).replace(/^(gm|gmina|miasto|m)\s+/, ''); }

/** Odcisk wydarzenia: nazwa + data + miejscowość + miejsce (znormalizowane). */
function fingerprint(e) {
  const raw = [titleKey(e.title), e.start_date, townKey(e.town), venueKey(e.venue)].join('|');
  return { key: raw, hash: crypto.createHash('sha256').update(raw).digest('hex') };
}

// --- podobieństwo tekstu ---
function bigrams(s) { const t = ' ' + s + ' '; const out = new Map(); for (let i = 0; i < t.length - 1; i++) { const b = t.slice(i, i + 2); out.set(b, (out.get(b) || 0) + 1); } return out; }
function dice(a, b) {
  if (!a || !b) return 0; if (a === b) return 1;
  const A = bigrams(a), B = bigrams(b); let inter = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v; for (const v of B.values()) nb += v;
  for (const [k, v] of A) if (B.has(k)) inter += Math.min(v, B.get(k));
  return (2 * inter) / (na + nb);
}
function jaccard(a, b) { const A = new Set(a.split(' ').filter(Boolean)), B = new Set(b.split(' ').filter(Boolean)); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / (A.size + B.size - i); }
function titleSimilarity(t1, t2) { const a = titleKey(t1), b = titleKey(t2); return Math.max(dice(a, b), jaccard(a, b)); }

module.exports = { plain, titleKey, venueKey, townKey, fingerprint, dice, jaccard, titleSimilarity };
