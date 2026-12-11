'use strict';
/**
 * KASZUBSKI RADAR – grafika wydarzenia w nowym stylu (banner/render_event.py, Pillow).
 * Jeśli nowa grafika się nie wyrenderuje albo nie przejdzie kontroli, używany jest dotychczasowy baner
 * (banner/generate-banner.js), żeby post – zwłaszcza przypomnienie – i tak wyszedł.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const sharp = require('sharp');
const { generateBanner } = require('./generate-banner');
const { log } = require('../pipeline/lib/log');

const W = 1080, H = 1350;
const SCRIPT = path.join(__dirname, 'render_event.py');

/** Kontrola nowej grafiki: plik istnieje, PNG 1080x1350, rozsądny rozmiar, obraz niepusty. */
async function validateEventCard(file) {
  const problems = [];
  if (!fs.existsSync(file)) return { ok: false, problems: ['plik nie powstał'] };
  const buf = fs.readFileSync(file);
  if (buf.length < 15000) problems.push(`podejrzanie mały plik (${buf.length} B)`);
  if (buf.length > 4 * 1024 * 1024) problems.push(`plik > 4 MB (${buf.length} B)`);
  let meta, stats;
  try { meta = await sharp(buf).metadata(); stats = await sharp(buf).stats(); }
  catch (e) { return { ok: false, problems: ['nie da się zdekodować PNG: ' + e.message] }; }
  if (meta.format !== 'png') problems.push('format inny niż PNG: ' + meta.format);
  if (meta.width !== W || meta.height !== H) problems.push(`zły wymiar ${meta.width}x${meta.height} (wymagane ${W}x${H})`);
  const sd = stats.channels.slice(0, 3).reduce((a, c) => a + c.stdev, 0) / 3;
  if (sd < 8) problems.push('obraz prawie jednolity (pusty?) – stdev ' + sd.toFixed(1));
  // środek musi zawierać tytuł (granatowe litery), a nie samo tło
  const center = await sharp(await sharp(buf).extract({ left: 140, top: 380, width: 800, height: 420 }).png().toBuffer()).stats();
  const csd = center.channels.slice(0, 3).reduce((a, c) => a + c.stdev, 0) / 3;
  if (csd < 6) problems.push('brak widocznego tytułu w środku grafiki');
  return { ok: problems.length === 0, problems, width: meta.width, height: meta.height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

function renderEventCard(ev, outFile, { kind = 'main', daysLeft = null } = {}) {
  const py = process.env.PYTHON || 'python3';
  const args = [SCRIPT, '--event', '-', '--out', outFile, '--kind', kind, '--format', `${W}x${H}`];
  if (daysLeft != null && Number.isFinite(Number(daysLeft))) args.push('--days-left', String(Number(daysLeft)));
  const r = spawnSync(py, args, { input: JSON.stringify(ev), encoding: 'utf8', timeout: 120000 });
  if (r.error) throw new Error(`nie udało się uruchomić ${py}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`render_event.py kod ${r.status}: ${(r.stdout || '').trim() || (r.stderr || '').trim().slice(-400)}`);
}

/**
 * Zwraca { file, symbol: { file }, check, style, fallbackReason? } – ten sam kształt co generateBanner,
 * więc publish.js zapisuje wynik bez zmian (symbol_file = 'event-card' dla nowej grafiki).
 */
async function generateEventGraphic(ev, outFile, { kind = 'main', daysLeft = null, theme } = {}) {
  let reason = null;
  try {
    renderEventCard(ev, outFile, { kind, daysLeft });
    const check = await validateEventCard(outFile);
    if (!check.ok) throw new Error('EVENT_CARD_INVALID: ' + check.problems.join('; '));
    return { file: outFile, symbol: { file: 'event-card' }, check, style: 'event-card', placeholder: false };
  } catch (e) {
    reason = e.message;
    try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch (_) { /* nic */ }
    log.warn(`Nowa grafika nie powstała („${ev.title}”): ${reason} – używam dotychczasowego banera`);
  }
  const old = await generateBanner(ev, outFile, { theme });
  return { ...old, style: 'legacy-banner', fallbackReason: reason };
}

module.exports = { generateEventGraphic, validateEventCard, renderEventCard, W, H };
