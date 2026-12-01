'use strict';
/** Logger z redakcją sekretów: żaden klucz/token nie może trafić do logów Actions ani do raportu. */
let SECRETS = [];
function setSecrets(list) { SECRETS = (list || []).filter(s => s && s.length >= 8); }
function redact(x) {
  let s = typeof x === 'string' ? x : (x instanceof Error ? (x.stack || x.message) : JSON.stringify(x));
  for (const sec of SECRETS) s = s.split(sec).join('***');
  return s.replace(/(access_token=)[^&\s"]+/gi, '$1***').replace(/(Bearer\s+)[A-Za-z0-9._\-]+/g, '$1***');
}
const ts = () => new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date());
const log = {
  info: (...a) => console.log(`[${ts()}]`, ...a.map(redact)),
  warn: (...a) => console.warn(`[${ts()}] UWAGA:`, ...a.map(redact)),
  error: (...a) => console.error(`[${ts()}] BŁĄD:`, ...a.map(redact)),
};
module.exports = { log, redact, setSecrets };
