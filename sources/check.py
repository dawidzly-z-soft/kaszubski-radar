import csv, re, json, html, sys, concurrent.futures as cf, urllib.parse, requests, warnings
warnings.filterwarnings('ignore')
UA={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36','Accept-Language':'pl-PL,pl;q=0.9'}
rows=[l.rstrip('\n').split('|') for l in open(sys.argv[1],encoding='utf-8') if l.strip()]
def chk(r):
    sub,typ,name,url,cats=r
    out=dict(subregion=sub,type=typ,name=name,url=url,categories=cats,status=None,final_url=None,title='',rss=[],ical=False,wordpress=False,error='')
    try:
        resp=requests.get(url,headers=UA,timeout=20,verify=False,allow_redirects=True)
        out['status']=resp.status_code; out['final_url']=resp.url
        t=resp.text[:600000]
        m=re.search(r'<title[^>]*>(.*?)</title>',t,re.S|re.I)
        if m: out['title']=html.unescape(re.sub(r'\s+',' ',m.group(1))).strip()[:120]
        for lm in re.finditer(r'<link[^>]+type=["\']application/(rss|atom)\+xml["\'][^>]*>',t,re.I):
            h=re.search(r'href=["\']([^"\']+)',lm.group(0))
            if h: out['rss'].append(urllib.parse.urljoin(resp.url,html.unescape(h.group(1))))
        out['rss']=list(dict.fromkeys(out['rss']))[:3]
        out['ical']=bool(re.search(r'\.ics\b|webcal:|ical=1|outlook-ical',t,re.I))
        out['wordpress']=bool(re.search(r'wp-content|wp-json',t))
    except Exception as e:
        out['error']=type(e).__name__+': '+str(e)[:120]
    return out
with cf.ThreadPoolExecutor(24) as ex: res=list(ex.map(chk,rows))
json.dump(res,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False,indent=1)
for o in res:
    print(o['status'],'|',o['name'][:45],'|',o['url'],'->',(o['final_url'] or '')[:60],'|',o['title'][:50],'|RSS' if o['rss'] else '','|ICS' if o['ical'] else '','|WP' if o['wordpress'] else '',o['error'][:60])
