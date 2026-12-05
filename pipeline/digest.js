#!/usr/bin/env node
'use strict';
/**
 * KASZUBSKI RADAR – przeglądy (karuzele): „Weekend na Kaszubach” i „Kalendarz miesiąca”.
 *
 *   node pipeline/digest.js --kind auto                     # produkcja: robi to, co jest w oknie (czwartek 17:30+, 1. dnia 08:30+)
 *   node pipeline/digest.js --dry-run --as-of 2026-12-10T18:00        # test: weekend 11–13.12 (nic nie publikuje, nic nie zapisuje w bazie)
 *   node pipeline/digest.js --dry-run --as-of 2027-01-01T09:00        # test: kalendarz stycznia 2027
 *
 * Opcje: --kind auto|weekend|month, --as-of YYYY-MM-DDTHH:MM (tylko z --dry-run), --out katalog.
 * Publikacja tylko przy PUBLISH_ENABLED=true i bez --dry-run. Koszt: 0 USD (tekst z szablonu, bez Groka).
 */
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./lib/config');
const { log, setSecrets } = require('./lib/log');
const { openDb } = require('./lib/db');
const { runDigests } = require('./lib/digest');

async function main() {
  const cfg = loadConfig();
  setSecrets(cfg.secrets);
  if (cfg.args.help) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); return; }
  if (cfg.digestAsOf && cfg.canPublish) throw new Error('--as-of / DIGEST_AS_OF działa tylko w trybie testowym (dry-run) – publikacja zawsze o rzeczywistej porze.');
  if (cfg.publishEnabled && !cfg.canPublish) log.warn('PUBLISH_ENABLED=true, ale publikacja zablokowana (dry-run, --no-db albo brak META_PAGE_ID / META_PAGE_TOKEN).');
  const db = openDb(cfg);
  const results = await runDigests({ cfg, db });
  fs.mkdirSync(cfg.outDir, { recursive: true });
  const file = path.join(cfg.outDir, 'digest-report.json');
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), mode: cfg.canPublish ? 'publish' : 'dry-run', results }, null, 2));
  for (const r of results) {
    log.info(`[${r.kind}] ${r.status}${r.reason ? ' – ' + r.reason : ''}${r.items ? ` · wydarzeń: ${r.items.length}` : ''}${r.files ? ` · slajdów: ${r.files.length}` : ''}${r.post_id ? ' · post ' + r.post_id : ''}`);
    if (r.pin) log.info(`[${r.kind}] przypięcie: ${r.pin.pinned ? 'TAK' : 'NIE'} – ${r.pin.note}`);
  }
  log.info('Raport: ' + file);
  if (results.some(r => r.status === 'error')) process.exitCode = 1;
}

main().catch(e => { log.error(e); process.exit(1); });
