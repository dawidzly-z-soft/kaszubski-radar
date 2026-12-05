'use strict';
/**
 * Antyduplikacja. Wejście: nowe wydarzenie + lista istniejących (z bazy, okno ±1 dzień, ta sama/podobna miejscowość
 * – w produkcji pobierane funkcją SQL kr_find_similar lub zapytaniem po start_date).
 * Wynik: { action: 'new' | 'duplicate' | 'merge' | 'review', matchId, score, reason }
 */
const { fingerprint, titleSimilarity, titleKey, townKey, venueKey, dice } = require('./normalize');

function daysBetween(a, b) { return Math.round(Math.abs(new Date(a + 'T12:00:00Z') - new Date(b + 'T12:00:00Z')) / 864e5); }

function compare(e, x) {
  const fp1 = fingerprint(e).hash, fp2 = x.fingerprint || fingerprint(x).hash;
  if (fp1 === fp2) return { score: 1, reason: 'identyczny odcisk (nazwa+data+miejscowość+miejsce)' };
  const sameTown = townKey(e.town) === townKey(x.town) || dice(townKey(e.town), townKey(x.town)) > 0.8;
  const dd = daysBetween(e.start_date, x.start_date);
  const ts = titleSimilarity(e.title, x.title);
  const vs = e.venue && x.venue ? dice(venueKey(e.venue), venueKey(x.venue)) : 0.5;
  if (!sameTown || dd > 1) return { score: 0, reason: 'inna miejscowość lub data' };
  // ważony wynik: tytuł najważniejszy, data i miejsce pomocniczo
  const score = 0.65 * ts + 0.2 * vs + 0.15 * (dd === 0 ? 1 : 0.3);
  return { score: Number(score.toFixed(3)), reason: `tytuł ${ts.toFixed(2)}, miejsce ${vs.toFixed(2)}, różnica dni ${dd}` };
}

function findDuplicate(e, existing, opts = {}) {
  const DUP = opts.dup ?? 0.78, REVIEW = opts.review ?? 0.6;
  let best = null;
  for (const x of existing) { const c = compare(e, x); if (!best || c.score > best.score) best = { ...c, matchId: x.id, match: x }; }
  if (!best || best.score < REVIEW) return { action: 'new', score: best ? best.score : 0 };
  if (best.score >= DUP) {
    // to samo wydarzenie z innego źródła → dopisz źródło (event_sources), nie twórz nowego, nie publikuj ponownie
    return { action: best.match.status === 'published' || best.match.status === 'reminded' ? 'duplicate' : 'merge', matchId: best.matchId, score: best.score, reason: best.reason };
  }
  return { action: 'review', matchId: best.matchId, score: best.score, reason: 'podobne, ale niepewne: ' + best.reason };
}

/** Godzina do porównania: "9:00", "09:00:00" i "09:00" to to samo. */
function normTime(t) {
  if (t == null || t === '') return null;
  const m = String(t).trim().match(/^(\d{1,2}):(\d{2})/);
  return m ? String(m[1]).padStart(2, '0') + ':' + m[2] : null;
}

function timesCompatible(a, b) {
  const ta = normTime(a.start_time), tb = normTime(b.start_time);
  if (ta && tb) return ta === tb;
  return true; // brak godziny po jednej stronie: i tak porównujemy tytuł
}

function titlesSimilarForPublish(a, b) {
  const sim = titleSimilarity(a.title, b.title);
  const words = t => new Set(titleKey(t).split(' ').filter(w => w.length >= 4));
  const shared = [...words(a.title)].filter(w => words(b.title).has(w));
  if (shared.length) return { ok: true, reason: 'wspólne słowa: ' + shared.slice(0, 4).join(', ') + `, podobieństwo ${sim.toFixed(2)}` };
  if (sim >= 0.55) return { ok: true, reason: 'podobieństwo tytułu ' + sim.toFixed(2) };
  return { ok: false, reason: 'tytuły różne', score: sim };
}

/**
 * Bezpiecznik tuż przed publikacją (niezależny od URL źródła).
 * Trafienie: to samo znormalizowane miasto, ta sama data, ta sama godzina (gdy obie są podane)
 * oraz podobny tytuł (wspólne słowa kluczowe, np. „jarmark”, albo podobieństwo ≥ 0,55).
 * `published` = wydarzenia z już opublikowanym/zaplanowanym postem głównym (albo już wybrane w tym przebiegu).
 */
function findPublishedDuplicate(e, published) {
  if (!e || !e.town || !e.start_date || !Array.isArray(published)) return null;
  const date = String(e.start_date).slice(0, 10);
  for (const x of published) {
    if (!x || x.id === e.id) continue;
    if (townKey(e.town) !== townKey(x.town)) continue;
    if (String(x.start_date || '').slice(0, 10) !== date) continue;
    if (!timesCompatible(e, x)) continue;
    const t = titlesSimilarForPublish(e, x);
    if (t.ok) return { match: x, matchId: x.id, reason: `to samo miasto, data i godzina, podobny tytuł (${t.reason})` };
  }
  return null;
}

module.exports = { findDuplicate, compare, findPublishedDuplicate, normTime, timesCompatible, titlesSimilarForPublish };

