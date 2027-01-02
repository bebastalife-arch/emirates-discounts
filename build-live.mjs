/* Builds the online version into public/: the store, the panel, their media, and the first data (server/seed.json). */
import fs from 'node:fs';import vm from 'node:vm';import { webcrypto } from 'node:crypto';import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const R = f => fs.readFileSync(f, 'utf8'), safe = s => s.replaceAll('</script', '<\\/script'), src = f => safe(R('src/' + f));
fs.rmSync('public', { recursive: true, force: true }); for (const d of ['img', 'thumb', 'media', 'fonts']) fs.mkdirSync('public/' + d, { recursive: true });

/* the first data is kept in the repository so every build starts from the same product ids. Remake it with: node build-live.mjs --seed */
let d; if (!process.argv.includes('--seed')) d = JSON.parse(R('server/seed.json')); else {
/* first data: the same steps the offline version runs in the browser */
const P = JSON.parse(R('assets/products.json')), M = { ka3178: ['ED-KA3178', 'DSP', 'KA3178'], cm5105: ['ED-CM5105', 'Aeomjk', 'CM-5105'], ka3157: ['ED-KA3157', 'DSP', 'KA3157'], amune: ['ED-AMUNE4B1', 'AMUNE', 'KF-3000'] };
const SEED = P.map(p => ({ id: p.id, now: p.now, old: p.old, n: p.n, d: p.d, f: p.f, sku: M[p.id][0], brand: M[p.id][1], model: M[p.id][2] }));
const ls = { getItem: () => null, setItem() {}, removeItem() {} }, box = vm.createContext({ window: {}, localStorage: ls, crypto: webcrypto, structuredClone, console, URL, btoa, atob, setTimeout, clearTimeout });
vm.runInContext(R('src/engine.js') + `\nconst STORE=false,LIVE=false,TH={},IMGS=${R('assets/images.json')},SEED=${JSON.stringify(SEED)};\n` + ['catalog', 'areas', 'demo', 'core'].map(f => R(`src/${f}.js`)).join('\n') + '\n;globalThis.OUT=JSON.stringify(DB);', box);
d = JSON.parse(box.OUT); if (d.orders.length || d.products.some(p => p.demo) || d.products.length !== 504) throw new Error('seed: ' + [d.orders.length, d.products.length]);
d.products.forEach(p => { p.images = p.images.map(x => x.replace('https://emiratesdiscounts.store/img/', '/img/')); }); d.moves.forEach(m => { if (/تجريبية للمعاينة/.test(m.note)) m.note = 'كمية مؤقتة حتى تُدخل الجرد الفعلي'; });
Object.assign(d, { counters: {}, users: [], audit: [], customers: [], payments: [] }); d.settings.live = false; fs.writeFileSync('server/seed.json', JSON.stringify(d)); console.log('seed', Math.round(fs.statSync('server/seed.json').size / 1024) + 'KB', d.products.length, 'products');
}

/* pages */
const rng = { arabic: 'U+0600-06FF,U+0750-077F,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC', latin: 'U+0000-00FF,U+0131,U+2000-206F,U+2212' }; let css = '';
for (const s in rng) for (const w of [400, 700, 800]) { fs.copyFileSync(`assets/fonts/cairo-${s}-${w}-normal.woff2`, `public/fonts/${s}-${w}.woff2`); css += `@font-face{font-family:Cairo;font-weight:${w};font-display:swap;src:url(/fonts/${s}-${w}.woff2) format('woff2');unicode-range:${rng[s]}}`; }
const V = {}, PO = {}, posters = JSON.parse(R('assets/posters.json')); for (const k of ['v1', 'v2', 'v3', 'v1e', 'v2e', 'v3e']) { fs.copyFileSync(`assets/videos/${k}.mp4`, `public/media/${k}.mp4`); V[k] = `/media/${k}.mp4`; const m = /^data:image\/(\w+);base64,(.*)$/.exec(posters[k]); fs.writeFileSync(`public/media/${k}.${m[1]}`, Buffer.from(m[2], 'base64')); PO[k] = `/media/${k}.${m[1]}`; }
/* installing as an app from the browser, and the Mac disk image made by tools/mac.py */
for (const f of fs.readdirSync('assets/app')) fs.copyFileSync('assets/app/' + f, 'public/media/' + f);
for (const [k, name, short, desc] of [['store', 'Emirates Discounts', 'Emirates Discounts', 'أجهزة وإلكترونيات مع توصيل لجميع الإمارات'], ['admin', 'Emirates Discounts Admin', 'ED Admin', 'لوحة تحكم المتجر']]) fs.writeFileSync(`public/media/${k}.webmanifest`, JSON.stringify({ id: '/', name, short_name: short, description: desc, lang: 'ar', dir: 'rtl', start_url: '/', scope: '/', display: 'standalone', background_color: '#141414', theme_color: '#141414', icons: [192, 512].flatMap(n => ['any', 'maskable'].map(purpose => ({ src: `/media/${k}-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose }))) }));
fs.writeFileSync('public/media/logo.jpg', Buffer.from(R('assets/logo.b64').trim(), 'base64'));
const TH = JSON.parse(R('assets/thumbs.json')), TM = {}; for (const k in TH) fs.writeFileSync(`public/thumb/${k}.webp`, Buffer.from(TH[k].split(',')[1], 'base64')); for (const p of d.products) if (TH[p.sku] && p.images[0]) TM[p.images[0]] = p.sku;
/* when an outside picture cannot open, our own small copy of the same product replaces it */
const FALL = `document.addEventListener('error',e=>{const x=e.target;if(x.tagName!=='IMG'||x.dataset.f)return;x.dataset.f=1;const s=x.getAttribute('src'),p=DB.products.find(p=>p.images&&p.images[0]===s);if(p&&/^ED-C\\d/.test(p.sku))x.src='/thumb/'+p.sku+'.webp';else{const b=x.closest('.th2');if(b)b.remove()}},true);`;
const T = '<div id="app"></div><div id="toast" role="status"></div>', BS = T + '<div id="ov" onclick="closeSide();closeCart()"></div><aside id="cd" aria-label="Cart"></aside><div id="bp" role="dialog" aria-label="Assistant"></div><dialog id="qd"></dialog>', BA = T + '<dialog id="dlg"></dialog><div id="sv"></div><div id="pm"><div class="bar"><button class="btn" onclick="doPrint()">طباعة أو حفظ PDF</button><span id="pmt" class="row"></span><button class="btn g" onclick="closeP()">إغلاق</button></div><div id="sheet"></div></div>';
let SH = ''; const page = (title, store) => { const dat = `const LIVE=true,STORE=${store},STORE_URL="/",LOGO="/media/logo.jpg",TH={};` + (store ? `const VIDS=${JSON.stringify(V)},POST=${JSON.stringify(PO)};\n` + src('bot.js') : `const STORE_HTML=${JSON.stringify(SH).replaceAll('</', '<\\/').replaceAll('<!--', '<\\!--').replaceAll('<script', '<\\u0073cript')};`);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${store ? '<meta name="description" content="أجهزة وإلكترونيات مع توصيل لجميع الإمارات والدفع عند الاستلام"><meta property="og:image" content="https://emiratesdiscounts.store/media/logo.jpg">' : '<meta name="robots" content="noindex">'}<link rel="icon" href="/media/logo.jpg"><link rel="manifest" href="/media/${store ? 'store' : 'admin'}.webmanifest"><link rel="apple-touch-icon" href="/media/${store ? 'store' : 'admin'}-192.png"><meta name="theme-color" content="#141414"><meta name="apple-mobile-web-app-title" content="${store ? 'Emirates Discounts' : 'ED Admin'}"><style>${css}${R('src/style.css')}${R('src/invoice.css')}${R(store ? 'src/store.css' : 'src/admin.css')}</style><style id="pgs"></style></head><body>${store ? BS : BA}${store ? '' : `<script>${safe(R('assets/JsBarcode.code128.min.js'))}</script>`}<script>${src('engine.js')}</script><script>${dat}\n${src('areas.js')}\n${src('core.js')}\n${src('invoice.js')}\n${FALL}\n${store ? src('pixels.js') : ''}\n${src(store ? 'store.js' : 'admin.js')}</script></body></html>`; };
SH = page('Emirates Discounts', true); const AD = page('لوحة التحكم | Emirates Discounts', false); fs.writeFileSync('public/shop.html', SH); fs.writeFileSync('public/panel.html', AD); console.log('shop', SH.length >> 10, 'KB, panel', AD.length >> 10, 'KB');

/* clear product pictures, kept on our own domain */
if (process.env.SKIP_IMAGES) console.log('pictures skipped'); else {
  const { default: sharp } = await import('sharp'), BASE = 'https://cdn.shopify.com/s/files/1/0769/8448/3876/files/', bad = []; let good = 0;
  const one = async (n, out) => { for (let t = 0; t < 3; t++) try { const r = await fetch(BASE + n, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status); await sharp(Buffer.from(await r.arrayBuffer())).rotate().flatten({ background: '#ffffff' }).resize(900, 900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 84, mozjpeg: true }).toFile(out); good++; return; } catch (e) { if (t === 2) bad.push(out + ' ' + e.message); } };
  const rows = R('assets/images.txt').trim().split('\n'); for (let i = 0; i < rows.length; i++) await Promise.all(rows[i].split(' ').map((n, j) => one(n, `public/img/ED-C${String(i + 1).padStart(2, '0')}-${j + 1}.jpg`))); console.log('pictures', good, 'failed', bad.length, bad.join(' | '));
}

/* a page whose script cannot be read must never be published */
for (const f of fs.readdirSync('public').filter(f => f.endsWith('.html'))) for (const m of R('public/' + f).matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(m[1], { filename: f });
