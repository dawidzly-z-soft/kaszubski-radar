'use strict';
/** Test offline nowej grafiki wydarzenia: render, kontrola, etykiety przypomnień, fallback na stary baner. Bez sieci i bazy. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateEventGraphic, validateEventCard } = require('./event-card');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-event-card-'));
  const ev = { id: 'abcdef12-0000-0000-0000-000000000000', title: 'Nad Kaszëbama gòrô gwiôzda. Koncert kolęd i pastorałek we Władysławowie',
    start_date: '2026-12-18', start_time: '19:00:00', town: 'Władysławowo', venue: 'patio Zespołu Szkół nr 1, ul. Morska 1',
    tickets_info: 'Wstęp wolny', organizer: null, category: 'muzyka', kashubian_score: 3 };
  for (const [kind, dl] of [['main', null], ['reminder', 2], ['reminder_early', 7]]) {
    const r = await generateEventGraphic(ev, path.join(dir, `${kind}.png`), { kind, daysLeft: dl, theme: 'cream' });
    assert.strictEqual(r.style, 'event-card', `${kind}: oczekiwano nowej grafiki`);
    assert.ok(r.check.ok && r.check.width === 1080 && r.check.height === 1350);
  }
  // brakujące pola i domyślna informacja o biletach – nadal poprawna grafika
  const sparse = { ...ev, id: '12345678-0000', title: 'Niedziela Radości w Ostrzycach', start_time: null, venue: null, tickets_info: 'Informacja o biletach u organizatora' };
  const rs = await generateEventGraphic(sparse, path.join(dir, 'sparse.png'), { kind: 'reminder', daysLeft: 1, theme: 'cream' });
  assert.strictEqual(rs.style, 'event-card');
  // fallback: brak Pythona → stary baner
  const prev = process.env.PYTHON;
  process.env.PYTHON = '/nonexistent/python3';
  const rf = await generateEventGraphic(ev, path.join(dir, 'fallback.png'), { kind: 'reminder', daysLeft: 2, theme: 'cream' });
  if (prev === undefined) delete process.env.PYTHON; else process.env.PYTHON = prev;
  assert.strictEqual(rf.style, 'legacy-banner', 'fallback na stary baner');
  assert.ok(fs.existsSync(rf.file) && rf.check.ok && !rf.placeholder);
  // fallback: błąd renderu (brak tytułu) → stary baner
  const re = await generateEventGraphic({ ...ev, title: '' }, path.join(dir, 'fallback2.png'), { kind: 'main', theme: 'cream' });
  assert.strictEqual(re.style, 'legacy-banner');
  const bad = await validateEventCard(path.join(dir, 'nie-ma.png'));
  assert.ok(!bad.ok);
  console.log('event-card selftest OK –', dir);
})().catch(e => { console.error(e); process.exit(1); });
