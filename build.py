import json,base64,os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
R=lambda p:open(p,encoding='utf-8').read()
F='assets/fonts/cairo-%s-%d-normal.woff2'
rng={'arabic':'U+0600-06FF,U+0750-077F,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC','latin':'U+0000-00FF,U+0131,U+2000-206F,U+2212'}
css=''.join("@font-face{font-family:Cairo;font-weight:%d;font-display:swap;src:url(data:font/woff2;base64,%s) format('woff2');unicode-range:%s}"%(w,base64.b64encode(open(F%(s,w),'rb').read()).decode(),rng[s]) for s in rng for w in(400,700,800))
P=json.load(open('assets/products.json'));M={'ka3178':('ED-KA3178','DSP','KA3178'),'cm5105':('ED-CM5105','Aeomjk','CM-5105'),'ka3157':('ED-KA3157','DSP','KA3157'),'amune':('ED-AMUNE4B1','AMUNE','KF-3000')}
seed=[dict(id=p['id'],now=p['now'],old=p['old'],n=p['n'],d=p['d'],f=p['f'],sku=M[p['id']][0],brand=M[p['id']][1],model=M[p['id']][2]) for p in P]
safe=lambda s:s.replace('</script','<\\/script')
STH=''
def page(title,js,css2,store,body,inner=False):
    dat=f'const STORE={"true" if store else "false"},STORE_URL="emirates-store.html",LOGO="data:image/jpeg;base64,{R("assets/logo.b64").strip()}",IMGS={R("assets/images.json")},SEED={json.dumps(seed,ensure_ascii=False)};'
    if store: dat+='const VIDS='+json.dumps({k:'data:video/mp4;base64,'+base64.b64encode(open('assets/videos/'+k+'.mp4','rb').read()).decode() for k in('v1','v2','v3','v1e','v2e','v3e')})+',POST='+R('assets/posters.json')+';\n'+safe(R('src/bot.js'))
    else: dat+='const STORE_HTML='+json.dumps(STH,ensure_ascii=False).replace('</','<\\/').replace('<!--','<\\!--').replace('<script','<\\u0073cript')+';'
    dat+='const TH='+('/*TH*/{}' if store and inner else R('assets/thumbs.json'))+';'
    jb='' if store else f'<script>{safe(R("assets/JsBarcode.code128.min.js"))}</script>'
    return f'<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title><style>{css}{R("src/style.css")}{R("src/invoice.css")}{R('src/'+css2)}</style><style id="pgs"></style></head><body>{body}{jb}<script>{safe(R("src/engine.js"))}</script><script>{dat}\n{safe(R("src/catalog.js"))}\n{safe(R("src/areas.js"))}\n{safe(R("src/demo.js"))}\n{safe(R("src/core.js"))}\n{safe(R("src/invoice.js"))}\n{safe(R('src/'+js))}</script></body></html>'
O='dist/'
T='<div id="app"></div><div id="toast" role="status"></div>'
BS=T+'<div id="ov" onclick="closeSide();closeCart()"></div><aside id="cd" aria-label="Cart"></aside><div id="bp" role="dialog" aria-label="Assistant"></div><dialog id="qd"></dialog>'
BA=T+'<dialog id="dlg"></dialog><div id="sv"></div><div id="pm"><div class="bar"><button class="btn" onclick="doPrint()">طباعة أو حفظ PDF</button><span id="pmt" class="row"></span><button class="btn g" onclick="closeP()">إغلاق</button></div><div id="sheet"></div></div>'
STH=page('Emirates Discounts','store.js','store.css',True,BS,True);AD=page('لوحة التحكم | Emirates Discounts','admin.js','admin.css',False,BA)
for n,h in {'emirates-store.html':page('Emirates Discounts','store.js','store.css',True,BS),'emirates-admin.html':AD}.items():
    open(O+n,'w',encoding='utf-8').write(h);print(n,len(h)//1024,'KB')
