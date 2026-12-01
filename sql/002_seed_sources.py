# (kolumna kashubian wymaga sql/004_kashubian.sql)
# Generuje 002_seed_sources.sql z katalogu źródeł (sources/zrodla_pomorskie.json)
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
rows = json.load(open(root/'sources'/'zrodla_pomorskie.json', encoding='utf-8'))
def q(s): return "NULL" if s in (None, '') else "'" + str(s).replace("'", "''") + "'"
method = lambda m: 'zkp_api' if m.startswith('API JSON') else 'rss' if m.startswith('RSS') else 'ical' if m.startswith('iCal') else 'wp_json' if m.startswith('WordPress') else 'grok_search' if m.startswith('Grok') or m.startswith('Brak') else 'html'
out = ["-- Wygenerowano z sources/zrodla_pomorskie.json", "insert into sources (id,name,subregion,source_type,categories,url,rss_url,fetch_method,is_official,trust_level,priority,active,kashubian,notes) values"]
vals = []
for r in rows:
    official = r['typ'] not in ('portal','bilety','kalendarz','media społecznościowe','media')
    trust = 1 if official else (2 if r['typ'] in ('kalendarz','bilety') else 3)
    cats = "ARRAY[" + ",".join(q(c.strip()) for c in r['kategorie'].split(',') if c.strip()) + "]::text[]"
    rss = r['rss'].split(';')[0] if r['rss'] else ''
    vals.append(f"({q(r['id'])},{q(r['nazwa'])},{q(r['subregion'])},{q(r['typ'])},{cats},{q(r['url'])},{q(rss)},{q(method(r['metoda_pobierania']))},{str(official).lower()},{trust},{r['priorytet']},{'true' if r['aktywne']=='tak' else 'false'},{'true' if r.get('kaszubskie')=='tak' else 'false'},{q(r['zweryfikowane']+('; '+r['uwagi'] if r['uwagi'] else ''))})")
out.append(",\n".join(vals) + "\non conflict (id) do update set name=excluded.name, url=excluded.url, rss_url=excluded.rss_url, fetch_method=excluded.fetch_method, active=excluded.active, kashubian=excluded.kashubian, notes=excluded.notes;")
(root/'sql'/'002_seed_sources.sql').write_text("\n".join(out)+"\n", encoding='utf-8')
print(len(vals), 'sources')
