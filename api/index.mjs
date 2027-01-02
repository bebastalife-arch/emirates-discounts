/* Emirates Discounts server. The business rules live in src/engine.js; this file adds the database, sign-in and visitor access. */
import { createRequire } from 'node:module';
import { createHash, randomBytes, pbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { waitUntil } from '@vercel/functions';
import pg from 'pg';
import { SEND, deliver, phone, feed, card } from '../server/ads.mjs';
import * as WA from '../server/wa.mjs';
import * as TG from '../server/tg.mjs';
import * as ZI from '../server/ziina.mjs';
const after = (...jobs) => waitUntil(Promise.all(jobs.map(j => Promise.resolve().then(j).catch(e => console.error('notify', e.message)))));
const ED = createRequire(import.meta.url)('../src/engine.js');
const kdf = promisify(pbkdf2), sha = s => createHash('sha256').update(s).digest('hex');
const DBURL = process.env.DATABASE_URL, pool = new pg.Pool({ connectionString: DBURL, max: 4, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
pool.on('error', e => console.error('pool', e.message));

const SCHEMA = `
create table if not exists ed_data (k text primary key, v text not null);
create table if not exists ed_sessions (t text primary key, uid text not null, exp timestamptz not null);
create table if not exists ed_files (id text primary key, mime text not null, private boolean not null default false, body bytea not null, ts timestamptz not null default now());
create table if not exists ed_rate (k text primary key, n int not null, until timestamptz not null);
create table if not exists ed_backup (day text primary key, v bytea not null);
create table if not exists ed_secrets (k text primary key, v text not null);
create table if not exists ed_adlog (id bigserial primary key, ts timestamptz not null default now(), k text not null, ev text not null, ok boolean not null, msg text not null default '');
create table if not exists ed_hold (k text primary key, v text not null, ts timestamptz not null default now());
insert into ed_data values ('_rev','0'),('traffic','null') on conflict do nothing;`;
let ready; const init = () => ready ||= pool.query('begin; select pg_advisory_xact_lock(7714); ' + SCHEMA + ' commit;').catch(e => { ready = null; throw e; });

class E extends Error { constructor(code, status = 400) { super(code); this.status = status; } }
async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('begin'); const r = await fn(c); await c.query('commit'); return r; }
  catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
/* the whole business state is stored one row per collection, and only changed collections are written */
async function read(c, lock) {
  let rev; if (lock) rev = +(await c.query("select v from ed_data where k='_rev' for update")).rows[0].v;
  const raw = {}, d = ED.empty(); for (const r of (await c.query("select k,v from ed_data where k<>'traffic'")).rows) raw[r.k] = r.v;
  rev ??= +raw._rev; delete raw._rev; for (const k in raw) d[k] = JSON.parse(raw[k]); d.settings = { ...ED.empty().settings, ...d.settings }; return { d, raw, rev };
}
async function write(c, s, d) {
  const day = ED.day(Date.now());
  if (Object.keys(s.raw).length && !(await c.query('select 1 from ed_backup where day=$1', [day])).rowCount) {
    await c.query('insert into ed_backup values ($1,$2) on conflict do nothing', [day, gzipSync(JSON.stringify({ ...s.d, users: [] }))]);
    await c.query('delete from ed_backup where day not in (select day from ed_backup order by day desc limit 14)');
  }
  const changed = []; for (const k in d) { const v = JSON.stringify(d[k]); if (v !== undefined && v !== s.raw[k]) { changed.push(k); await c.query('insert into ed_data values ($1,$2) on conflict (k) do update set v=excluded.v', [k, v]); } }
  for (const k in s.raw) if (!(k in d)) await c.query('delete from ed_data where k=$1', [k]);
  const rev = s.rev + 1; await c.query("update ed_data set v=$1 where k='_rev'", [String(rev)]); return { rev, changed };
}
async function limit(k, max, secs) {
  const r = await pool.query(`insert into ed_rate values ($1,1,now()+$2*interval '1 second') on conflict (k) do update set n=case when ed_rate.until<now() then 1 else ed_rate.n+1 end, until=case when ed_rate.until<now() then excluded.until else ed_rate.until end returning n`, [k, secs]);
  if (Math.random() < .01) pool.query('delete from ed_rate where until<now()').catch(() => {}); if (r.rows[0].n > max) throw new E('SLOW', 429);
}

/* ---------- accounts ---------- */
const hashPw = async pw => { pw = String(pw ?? ''); if (pw.length < 8 || pw.length > 200) throw new E('PASS'); const salt = randomBytes(16).toString('base64'); return { salt, hash: (await kdf(pw, Buffer.from(salt, 'base64'), 210000, 32, 'sha256')).toString('base64') }; };
const checkPw = async (pw, u) => { const a = await kdf(String(pw ?? '').slice(0, 200), Buffer.from(u ? u.salt : 'AAAAAAAAAAAAAAAAAAAAAA==', 'base64'), 210000, 32, 'sha256'), b = Buffer.from(u ? u.hash : '', 'base64'); return b.length === 32 && timingSafeEqual(a, b); };
const COOKIE = '__Host-ed', token = req => (new RegExp('(?:^|; )' + COOKIE + '=([\\w-]{40,60})').exec(req.headers.cookie || '') || [])[1];
const setCookie = (res, v, age) => res.setHeader('Set-Cookie', `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict${age === undefined ? '' : '; Max-Age=' + age}`);
async function open(c, res, uid, keep) { const t = randomBytes(32).toString('base64url'); await c.query("insert into ed_sessions values ($1,$2,now()+$3*interval '1 hour')", [sha(t), uid, keep ? 720 : 12]); await c.query('delete from ed_sessions where exp<now()'); setCookie(res, t, keep ? 2592000 : undefined); }
async function who(c, req, d) { const t = token(req), s = t && (await c.query('select uid from ed_sessions where t=$1 and exp>now()', [sha(t)])).rows[0], u = s && d.users.find(x => x.id === s.uid && x.active); if (!u) throw new E('LOGIN', 401); return u; }

/* ---------- what each person may see ---------- */
const bare = ({ hash, salt, ...u }) => u;
function view(d, u, only) {
  const can = p => ED.can(u, p), o = { ...d, users: u.role === 'owner' ? d.users.map(bare) : [] }; if (!can('settings')) o.tg = {};
  if (!can('cost')) { o.products = d.products.map(p => ({ ...p, buy: 0, ship: 0 })); o.orders = d.orders.map(x => ({ ...x, items: x.items.map(i => ({ ...i, cost: 0 })) })); o.returns = d.returns.map(x => ({ ...x, cost: 0 })); }
  if (!can('purchase')) { o.purchases = []; } if (!can('purchase') && !can('parties')) o.suppliers = []; if (!can('parties') && !can('orders') && !can('sale')) o.customers = [];
  if (!['orders', 'sale', 'reports', 'returns', 'parties'].some(can)) { o.orders = []; o.payments = []; o.returns = []; }
  if (!can('expenses') && !can('reports')) o.expenses = []; if (!can('audit')) o.audit = []; if (!can('stock') && !can('purchase')) o.moves = [];
  return only ? Object.fromEntries(only.filter(k => k in o).map(k => [k, o[k]])) : o;
}
const HIDE = ['bank', 'trn', 'credit', 'lowStock', 'invTpl', 'invColor', 'invLogo', 'invBar', 'invNote', 'invTerms', 'addr'];
function shop(d) {
  const C = ED.catalog(d), live = new Map(C.products.map(p => [p.id, p])), e = ED.empty();
  return { ...e, settings: Object.fromEntries(Object.entries(d.settings).filter(([k]) => !HIDE.includes(k))), px: (({ pinAcc, vMeta, vGoogle, vPin, ...x }) => x)(d.px || {}), fees: d.fees, qa: d.qa, sections: d.sections.filter(s => s.show), banners: C.banners, pages: C.pages,
    products: d.products.filter(p => live.has(p.id)).map(({ buy, ship, low, barcode, ...p }) => p), stock: Object.fromEntries(C.products.map(p => [p.id, { on: p.max, res: 0 }])),
    reviews: (d.reviews || []).filter(r => r.show && (!r.pid || live.has(r.pid))).map(r => ({ pid: r.pid, name: r.name, stars: r.stars, text: r.text, ts: r.ts, reply: r.reply })),
    orders: C.products.filter(p => p.best).map(p => ({ status: 'completed', items: [{ pid: p.id, qty: 13 - p.best, ret: 0 }] })) }; // order of best sellers only, no real sales
}

/* ---------- pictures: kept once in their own table, the data holds only their address ---------- */
const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm' };
async function lift(c, x, priv) {
  if (typeof x === 'string') { const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(x); if (!m) { if (x.startsWith('data:')) throw new E('BAD_INPUT'); return x; } if (!MIME[m[1]]) throw new E('BAD_INPUT'); const b = Buffer.from(m[2], 'base64'), id = sha((priv ? 'p' : '') + m[2]).slice(0, 32) + '.' + MIME[m[1]]; await c.query('insert into ed_files (id,mime,private,body) values ($1,$2,$3,$4) on conflict do nothing', [id, m[1], priv, b]); return '/api/file/' + id; }
  if (Array.isArray(x)) { const o = []; for (const y of x) o.push(await lift(c, y, priv)); return o; }
  if (x && typeof x === 'object') { const o = {}; for (const k of Object.keys(x)) o[k] = await lift(c, x[k], priv); return o; }
  return x;
}

/* ---------- requests ---------- */
async function body(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  let s = '', n = 0; for await (const c of req) { n += c.length; if (n > 4.4e6) throw new E('BIG', 413); s += c.toString('latin1'); } try { return JSON.parse(Buffer.from(s, 'latin1').toString('utf8') || '{}'); } catch { throw new E('BAD_INPUT'); }
}
const host = req => String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
const isAdmin = h => h.startsWith('admin.') || h.endsWith('.vercel.app') || /^(localhost|127\.0\.0\.1)(:|$)/.test(h);
function send(req, res, o, status = 200) { let b = Buffer.from(JSON.stringify(o)); res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store'); if (b.length > 2000 && /gzip/.test(req.headers['accept-encoding'] || '')) { b = gzipSync(b); res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); } res.end(b); }
const readTraffic = async c => JSON.parse((await c.query("select v from ed_data where k='traffic'")).rows[0].v);
const seen = new Map();

const zrun = (op, p) => tx(async c => { const s = await read(c, true), r = ED.run(s.d, null, op, p); await write(c, s, r.db); return r; });
const ZX = { pool, ED, run: zrun, tell: (d, o) => after(() => TG.tell(pool, d, o, 'pay')) };
const mine = (d, p) => { const o = /^[0-9a-f]{32}$/.test(p.tok) ? d.orders.find(x => x.tok === p.tok) : ED.found(d, p.no, p.phone); if (!o) throw new E('NOT_FOUND'); return o; };
const payNow = async (o, x = {}) => { const { d } = await read(pool); return { ...x, pay: ED.payInfo(d, d.orders.find(y => y.id === o.id)) }; };

const PUBLIC = {
  // the customer pays, or comes back from the payment page. What the browser says is not trusted, Ziina is asked each time
  async 'POST pay'(req, res, ip) { const p = await body(req); await limit('pay:' + ip, 30, 900); const { d } = await read(pool), o = mine(d, p), T = await ZI.key(pool); if (!ED.payInfo(d, o).due) return send(req, res, await payNow(o)); if (!T || !d.settings.payCard) throw new E('NOPAY'); const r = await ZI.start(ZX, T, o, d); if (r.bad) throw new E('NOPAY'); send(req, res, await payNow(o, r)); },
  async 'POST payck'(req, res, ip) { const p = await body(req); await limit('payck:' + ip, 90, 900); const { d } = await read(pool), o = mine(d, p), T = await ZI.key(pool), r = T && o.zi ? await ZI.check(ZX, T, o) : {}; send(req, res, await payNow(o, { pending: r.status === 'pending' })); },
  async 'POST paycod'(req, res, ip) { const p = await body(req); await limit('pay:' + ip, 30, 900); const { d } = await read(pool), o = mine(d, p), T = await ZI.key(pool), r = T && o.zi ? await ZI.check(ZX, T, o) : {}; if (r.status === 'pending') throw new E('PAYWAIT'); if (r.status !== 'completed') { await zrun('toCod', { id: o.id }); const h = (await pool.query('delete from ed_hold where k=$1 returning v', [o.no])).rows[0]; if (h) after(() => deliver(pool, d.px || {}, JSON.parse(h.v))); } send(req, res, await payNow(o)); },
  // Ziina's notice only names a payment; the amount and the state are then read from Ziina with the shop's key
  async 'POST ziina'(req, res, ip) {
    const p = await body(req); await limit('ziina:' + ip, 600, 600); const id = String(p?.data?.id || ''), T = await ZI.key(pool); if (id && T) { const { d } = await read(pool); let o = d.orders.find(o => o.zi?.ids.includes(id)); if (o) { if (!o.zi.paid.some(x => x.id === id)) { const r = await ZI.settle(ZX, T, o.id, id); if (!r.status) throw new E('SERVER', 503); } } else if (o = d.orders.find(o => o.zi?.back.some(b => b.rid === id))) await ZI.refundCheck(ZX, T, o); } send(req, res, {});
  },
  async 'GET shop'(req, res) { const { d, rev } = await read(pool); if (!d.settings.live) return send(req, res, { soon: true }); res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=60'); send(req, res, { rev, db: shop(d) }); },
  async 'POST order'(req, res, ip) {
    const p = await body(req); await limit('order:' + ip, 25, 3600);
    let ad, fresh; const out = await tx(async c => { const s = await read(c, true); if (!s.d.settings.live) throw new E('CLOSED'); if (!p.key) throw new E('BAD_INPUT'); const r = ED.run(s.d, null, 'storeOrder', { key: p.key, items: p.items, customer: p.customer, phone: p.phone, emirate: p.emirate, area: p.area, method: p.method }); await write(c, s, r.db); const o = r.db.orders.find(o => o.no === r.out.no); if (!s.d.orders.some(x => x.no === o.no)) fresh = [r.db, o], ad = { px: r.db.px || {}, e: event(req, p.c, { id: o.no, value: ED.r2(o.itemsTotal - o.discount), phone: phone(o.phone), items: o.items.map(i => ({ sku: i.sku, name: i.name, qty: i.qty, price: i.price })) }, r.db.settings.domain) }; return r.out; });
    if (fresh) after(() => WA.invoiceMsg(pool, ...fresh), () => TG.tell(pool, ...fresh, 'new'));
    if (ad && p.method === 'card') { await pool.query("insert into ed_hold (k,v) values ($1,$2) on conflict do nothing", [out.no, JSON.stringify(ad.e)]); await pool.query("delete from ed_hold where ts<now()-interval '7 days'"); }
    else if (ad) waitUntil(deliver(pool, ad.px, ad.e).catch(e => console.error('ads', e.message)));
    if (p.method === 'card') { const { d } = await read(pool), T = await ZI.key(pool), r = T ? await ZI.start(ZX, T, d.orders.find(o => o.no === out.no), d) : {}; out.pay = r.url || ''; } send(req, res, { out });
  },
  async 'POST track'(req, res, ip) { const p = await body(req); await limit('track:' + ip, 30, 900); const { d } = await read(pool); send(req, res, { out: ED.track(d, p.no, p.phone) }); },
  async 'POST askreturn'(req, res, ip) {
    const p = await body(req); await limit('ask:' + ip, 15, 3600); const tok = /^[0-9a-f]{32}$/.test(p.tok) ? p.tok : '';
    let fresh; const out = await tx(async c => { const s = await read(c, true), r = ED.run(s.d, null, 'askReturn', { tok, no: p.no, phone: p.phone, reason: p.reason, note: p.note, items: p.items }); await write(c, s, r.db); fresh = [r.db, r.db.orders.find((o, n) => o.ask?.status === 'open' && s.d.orders[n]?.ask?.status !== 'open')]; return r.out; });
    after(() => TG.tell(pool, ...fresh, 'ask')); send(req, res, { out });
  },
  async 'POST review'(req, res, ip) {
    const p = await body(req); await limit('rate:' + ip, 30, 3600); const tok = /^[0-9a-f]{32}$/.test(p.tok) ? p.tok : '';
    let fresh; const out = await tx(async c => { const s = await read(c, true), r = ED.run(s.d, null, 'review', { tok, no: p.no, phone: p.phone, n: p.n, stars: p.stars, text: p.text }); await write(c, s, r.db); fresh = [r.db, r.db.orders.find(o => o.id === r.db.reviews.at(-1).order)]; return r.out; });
    after(() => TG.tell(pool, ...fresh, 'rate')); send(req, res, { out });
  },
  async 'POST hit'(req, res, ip) {
    const e = await body(req), t = Date.now(), x = seen.get(ip); if (seen.size > 5000) seen.clear(); if (x && t - x.t < 6e5) { if (++x.n > 400) return send(req, res, {}); } else seen.set(ip, { t, n: 1 });
    await tx(async c => { const cur = JSON.parse((await c.query("select v from ed_data where k='traffic' for update")).rows[0].v), n = ED.hit(cur, { ...e, sid: String(e.sid || '').slice(0, 40), pid: e.pid && String(e.pid).slice(0, 40) }), days = Object.keys(n.days).sort(); while (days.length > 400) delete n.days[days.shift()]; await c.query("update ed_data set v=$1 where k='traffic'", [JSON.stringify(n)]); }); send(req, res, {});
  },
  async 'GET sitemap'(req, res) { const { d } = await read(pool), C = ED.catalog(d), day = ED.day(Date.now()), dom = d.settings.domain; res.setHeader('Content-Type', 'application/xml'); res.end('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + (d.settings.live ? ['', ...C.sections.map(s => 'c/' + s.id), ...C.products.map(p => 'p/' + encodeURIComponent(p.sku)), ...C.pages.filter(p => p.id !== 'home').map(p => 'g/' + p.id)] : []).map(u => `<url><loc>https://${dom}/${u}</loc><lastmod>${day}</lastmod></url>`).join('\n') + '\n</urlset>\n'); },
  async 'GET feed'(req, res) { const { d } = await read(pool); if (!d.settings.live) throw new E('NOT_FOUND', 404); res.setHeader('Content-Type', 'application/xml; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=600'); const b = gzipSync(feed(d, ED.catalog(d), new URL(req.url, 'http://x').searchParams.get('lang') === 'en')); if (/gzip/.test(req.headers['accept-encoding'] || '')) { res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); return res.end(b); } res.end(feed(d, ED.catalog(d), new URL(req.url, 'http://x').searchParams.get('lang') === 'en')); },
  async 'GET card'(req, res) { const { d } = await read(pool); res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(card(d, d.settings.live ? ED.catalog(d) : { products: [], sections: [] }, new URL(req.url, 'http://x').searchParams.get('path') || '')); },
  // the customer's own invoice. The address holds 128 random bits and is sent only to that customer
  async 'GET invoice'(req, res, ip) {
    await limit('inv:' + ip, 120, 600); const t = new URL(req.url, 'http://x').searchParams.get('t') || ''; if (!/^[0-9a-f]{32}$/.test(t)) throw new E('NOT_FOUND', 404);
    const { d } = await read(pool), o = d.orders.find(x => x.tok === t); if (!o) throw new E('NOT_FOUND', 404); const pick = (x, k) => Object.fromEntries(k.map(y => [y, x[y]]));
    send(req, res, { pay: ED.payInfo(d, o), back: ED.back(o), rate: ED.rates(d, o), rateShop: ED.rateShop(d, o), s: pick(d.settings, ['name', 'phone', 'whatsapp', 'email', 'addr', 'trn', 'tax', 'taxRate', 'invTpl', 'invColor', 'invLogo', 'invNote', 'invTerms']), o: { ...pick(o, ['no', 'ts', 'status', 'invoice', 'customer', 'phone', 'emirate', 'area', 'address', 'itemsTotal', 'discount', 'tax', 'delivery', 'total', 'paid', 'method']), items: o.items.map(i => pick(i, ['name', 'nameEn', 'variant', 'sku', 'qty', 'price', 'ret'])), history: o.history.map(x => ({ to: x.to, ts: x.ts })) } });
  },
  async 'GET robots'(req, res) { const { d } = await read(pool); res.setHeader('Content-Type', 'text/plain'); res.end(isAdmin(host(req)) || !d.settings.live ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nAllow: /\nAllow: /api/file/\nDisallow: /api/\nDisallow: /i/\n\nSitemap: https://${d.settings.domain}/sitemap.xml\n`); },
  // region only, so the server can be placed next to the database
  async 'GET health'(req, res) { const t = Date.now(); await pool.query('select 1'); send(req, res, { ok: true, db: Date.now() - t, dbRegion: (/\.([a-z]{2}-[a-z]+-\d)\./.exec(DBURL || '') || [])[1] || null, fn: process.env.VERCEL_REGION || null }); }
};
const full = async (c, req, s, u) => ({ rev: s.rev, me: bare(u), db: view(s.d, u), traffic: ED.can(u, 'reports') || ED.can(u, 'store') ? await readTraffic(c) : null });
const event = (req, c0, x, dom) => { const c = {}; for (const k of ['fbp', 'fbc', 'ttp', 'ttclid', 'scid', 'sccid']) { const v = c0 && String(c0[k] || ''); if (v && /^[\w.%:+=/-]{4,500}$/.test(v)) c[k] = v; } const u = String(c0?.url || ''); return { time: Math.floor(Date.now() / 1000), ip: String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim(), ua: String(req.headers['user-agent'] || '').slice(0, 500), url: u.startsWith('https://' + dom + '/') ? u.slice(0, 400) : 'https://' + dom + '/', c, ...x }; };
const adState = async () => ({ tokens: Object.fromEntries((await pool.query('select k,right(v,4) t from ed_secrets')).rows.map(r => [r.k, r.t])), log: (await pool.query('select distinct on (k) k,ts,ev,ok,msg from ed_adlog order by k,id desc')).rows });
const boss = async req => { const { d } = await read(pool), u = await who(pool, req, d); if (!ED.can(u, 'settings')) throw new E('FORBIDDEN', 403); return d; };
const waState = async d => { const T = await WA.token(pool); return { token: T ? T.slice(-4) : '', tpl: await WA.templates(pool, d), texts: WA.TPL, log: (await pool.query("select ts,ev,ok,msg from ed_adlog where k='wa' order by id desc limit 8")).rows }; };
const tgState = async d => { const T = await TG.secret(pool, 'tg'); return { token: T ? T.slice(-4) : '', bot: await TG.secret(pool, 'tgbot') || '', chats: d.tg?.chats || [], log: (await pool.query("select ts,ev,ok,msg from ed_adlog where k='tg' order by id desc limit 8")).rows }; };
const put = (k, v) => pool.query('insert into ed_secrets values ($1,$2) on conflict (k) do update set v=excluded.v', [k, v]);
const tgChat = (req, p) => tx(async c => { const s = await read(c, true), u = await who(c, req, s.d), r = ED.run(s.d, u, 'tgChat', p); await write(c, s, r.db); return r.db; });
const ziState = async d => { const T = await ZI.key(pool), g = JSON.parse(await TG.secret(pool, 'ziinfo') || '{}'); let test = ''; if (T && g.test) { const r = await ZI.call(T, 'payment_intent/' + encodeURIComponent(g.test.id)); test = r.ok ? r.data.status : ''; } return { token: T ? T.slice(-4) : '', on: !!d.settings.payCard, hook: g.hook || '', test: g.test ? { url: g.test.url, status: test } : null, log: (await pool.query("select ts,ev,ok,msg from ed_adlog where k='ziina' order by id desc limit 8")).rows }; };
const cardOn = (req, on) => tx(async c => { const s = await read(c, true), u = await who(c, req, s.d), r = ED.run(s.d, u, 'cardOn', { on }); await write(c, s, r.db); return r.db; });
const staff = async (req, perm) => { const { d } = await read(pool), u = await who(pool, req, d); if (!ED.can(u, perm)) throw new E('FORBIDDEN', 403); const T = await ZI.key(pool); if (!T) throw new E('NOKEY'); return { d, u, T }; };
const ADMIN = {
  async 'GET zi'(req, res) { send(req, res, await ziState(await boss(req))); },
  async 'POST zi'(req, res, ip) {
    const p = await body(req); let d = await boss(req); await limit('zi:' + ip, 20, 600);
    if ('on' in p) { if (p.on && !await ZI.key(pool)) throw new E('NOKEY'); return send(req, res, await ziState(await cardOn(req, !!p.on))); }
    const t = String(p.token || '').trim(), old = await ZI.key(pool);
    if (!t) { d = await cardOn(req, false); if (old) await ZI.call(old, 'webhook', undefined, 'DELETE'); await pool.query("delete from ed_secrets where k in ('ziina','ziinfo')"); return send(req, res, await ziState(d)); }
    if (!/^[\x21-\x7e]{20,4000}$/.test(t)) throw new E('TOKEN'); const r = await ZI.testPay(t, d.settings.domain); if (!r.ok) { await ZI.note(pool, 'key', r); throw new E([401, 403].includes(r.status) ? 'ZKEY' : 'ZDOWN'); }
    const w = await ZI.hook(t, d.settings.domain); await put('ziina', t); await put('ziinfo', JSON.stringify({ hook: w.ok && w.data.success !== false ? 'ok' : w.msg || w.data?.error || 'failed', test: { id: r.data.id, url: r.data.redirect_url } })); send(req, res, await ziState(d));
  },
  async 'POST zicheck'(req, res, ip) { const p = await body(req), { d, T } = await staff(req, 'orders'); await limit('zicheck:' + ip, 60, 600); const o = d.orders.find(x => x.id === p.id); if (!o?.zi) throw new E('NOT_FOUND'); const r = await ZI.check(ZX, T, o); await ZI.refundCheck(ZX, T, o); send(req, res, { status: r.status || '' }); },
  async 'POST ziback'(req, res, ip) { const p = await body(req), { u, T } = await staff(req, 'returns'); await limit('ziback:' + ip, 20, 600); send(req, res, await ZI.refund(ZX, T, String(p.id), u.name)); },
  async 'GET tg'(req, res) { send(req, res, await tgState(await boss(req))); },
  async 'POST tg'(req, res, ip) {
    const p = await body(req), d = await boss(req), t = String(p.token || '').trim(); await limit('tg:' + ip, 20, 600);
    if (p.remove) return send(req, res, await tgState(await tgChat(req, { remove: p.remove })));
    if (!t) { await pool.query("delete from ed_secrets where k in ('tg','tgbot','tgcode')"); return send(req, res, await tgState(d)); }
    if (!/^\d{6,14}:[\w-]{30,60}$/.test(t)) throw new E('TOKEN'); const me = await TG.call(t, 'getMe'); if (!me.ok || !me.result?.username) throw new E('TGBAD');
    await TG.call(t, 'deleteWebhook'); await put('tg', t); await put('tgbot', me.result.username); send(req, res, await tgState(d));
  },
  // a chat is linked only by someone who opens the one-time link made here, so a stranger who finds the bot gets nothing
  async 'POST tglink'(req, res) { await boss(req); const bot = await TG.secret(pool, 'tgbot'); if (!bot) throw new E('TGBAD'); const code = randomBytes(18).toString('base64url'); await put('tgcode', code + ' ' + (Date.now() + 9e5)); send(req, res, { user: `https://t.me/${bot}?start=${code}`, group: `https://t.me/${bot}?startgroup=${code}` }); },
  async 'POST tgcheck'(req, res, ip) {
    let d = await boss(req); await limit('tgcheck:' + ip, 150, 600); const T = await TG.secret(pool, 'tg'), [code, until] = (await TG.secret(pool, 'tgcode') || '').split(' '); if (!T || !code || +until < Date.now()) throw new E('TGCODE');
    const r = await TG.call(T, 'getUpdates', { limit: 100, allowed_updates: ['message'] }); if (!r.ok) return send(req, res, { ...await tgState(d), found: false, bad: r.msg });
    const m = r.result.map(u => u.message).filter(m => m && typeof m.text === 'string' && /^\/start(@\w+)? /.test(m.text) && m.text.split(' ')[1] === code).at(-1); if (!m) return send(req, res, { ...await tgState(d), found: false });
    const name = m.chat.title || [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || m.chat.username || 'محادثة'; d = await tgChat(req, { id: m.chat.id, name }); await pool.query("delete from ed_secrets where k='tgcode'");
    await TG.call(T, 'sendMessage', { chat_id: m.chat.id, text: 'تم الربط. ستصلك هنا الطلبات الجديدة وكل تحديث عليها.' }); send(req, res, { ...await tgState(d), found: true });
  },
  async 'POST tgtest'(req, res, ip) { const d = await boss(req); await limit('tgtest:' + ip, 15, 600); const r = await TG.tell(pool, d, { no: 'ED-TEST', channel: 'store', customer: 'تجربة', phone: '', emirate: 'دبي', area: '', items: [{ name: 'منتج تجريبي', qty: 1 }], itemsTotal: 0, discount: 0, tax: 0, delivery: 0, total: 0, paid: 0, method: 'cod', history: [] }, 'new'); send(req, res, { ...await tgState(d), result: r.find(z => !z.ok) || r[0] || { ok: false, msg: 'not linked' } }); },
  async 'GET wa'(req, res) { send(req, res, await waState(await boss(req))); },
  async 'POST wa'(req, res) { const p = await body(req), d = await boss(req), t = String(p.token || '').trim(); if (!t) await pool.query("delete from ed_secrets where k='wa'"); else { if (!/^[\x21-\x7e]{20,1000}$/.test(t)) throw new E('TOKEN'); await pool.query("insert into ed_secrets values ('wa',$1) on conflict (k) do update set v=excluded.v", [t]); } send(req, res, await waState(d)); },
  async 'POST watpl'(req, res, ip) { const d = await boss(req); await limit('watpl:' + ip, 10, 600); const bad = await WA.makeTemplates(pool, d); send(req, res, { ...await waState(d), bad }); },
  async 'POST watest'(req, res, ip) { const p = await body(req), d = await boss(req); await limit('watest:' + ip, 10, 600); if (phone(p.phone).length < 9) throw new E('CUSTOMER'); const r = await WA.invoiceMsg(pool, d, { customer: 'تجربة', no: 'ED-TEST', total: 0, method: 'cod', tok: '0'.repeat(32) }, p.phone); send(req, res, { ...await waState(d), result: r || { ok: false, msg: 'not set up' } }); },
  async 'GET ads'(req, res) { await boss(req); send(req, res, await adState()); },
  async 'POST ads'(req, res) { const p = await body(req); await boss(req); if (!Object.hasOwn(SEND, p.k)) throw new E('BAD_INPUT'); const t = String(p.token || '').trim(); if (!t) await pool.query('delete from ed_secrets where k=$1', [p.k]); else { if (!/^[\x21-\x7e]{20,1000}$/.test(t)) throw new E('TOKEN'); await pool.query('insert into ed_secrets values ($1,$2) on conflict (k) do update set v=excluded.v', [p.k, t]); } send(req, res, await adState()); },
  async 'POST adstest'(req, res, ip) { const p = await body(req), d = await boss(req); await limit('adstest:' + ip, 20, 600); if (!Object.hasOwn(SEND, p.k)) throw new E('BAD_INPUT'); const i = ED.catalog(d).products[0], r = await deliver(pool, d.px || {}, event(req, null, { test: true, code: String(p.code || '').trim().slice(0, 40), id: 'test.' + Date.now(), value: i?.price || 1, items: i ? [{ sku: i.sku, name: i.name, qty: 1, price: i.price }] : [] }, d.settings.domain), p.k); send(req, res, { ...await adState(), result: r[p.k] || { ok: false, msg: 'not set up' } }); },
  async 'GET state'(req, res) {
    let s = await read(pool); if (!s.d.users.length) return send(req, res, { setup: true }); let u = await who(pool, req, s.d);
    if (ED.noLink(s.d)) { await tx(async c => { const x = await read(c, true); if (ED.noLink(x.d)) await write(c, x, ED.links(x.d)); }); s = await read(pool); }
    const r = new URL(req.url, 'http://x').searchParams.get('rev');
    if (r !== null && +r === s.rev) return send(req, res, { rev: s.rev, me: bare(u), traffic: ED.can(u, 'reports') || ED.can(u, 'store') ? await readTraffic(pool) : null }); send(req, res, await full(pool, req, s, u));
  },
  async 'POST setup'(req, res, ip) {
    await limit('setup:' + ip, 8, 3600); const p = await body(req), code = process.env.SETUP_CODE || ''; if (code.length < 12 || !timingSafeEqual(Buffer.from(sha(String(p.code || '').trim().toUpperCase())), Buffer.from(sha(code)))) throw new E('CODE', 403);
    const pw = await hashPw(p.pw), seed = JSON.parse(readFileSync(new URL('../server/seed.json', import.meta.url), 'utf8'));
    await tx(async c => { const s = await read(c, true); if (s.d.users.length) throw new E('FORBIDDEN', 403); const r = ED.run(await lift(c, seed, false), null, 'setup', { name: p.name, email: p.email, ...pw }); await write(c, s, r.db); await open(c, res, r.db.users[0].id, false); }); send(req, res, { ok: true });
  },
  async 'POST login'(req, res, ip) {
    const p = await body(req), email = String(p.email || '').trim().toLowerCase().slice(0, 120), k = sha(email).slice(0, 20); await limit('login:' + ip + ':' + k, 6, 600); await limit('login:' + ip, 40, 600);
    const { d } = await read(pool), u = d.users.find(x => x.email === email && x.active); if (!await checkPw(p.pw, u)) throw new E('WRONG', 401);
    await pool.query('delete from ed_rate where k=$1', ['login:' + ip + ':' + k]); await open(pool, res, u.id, !!p.keep); send(req, res, { ok: true });
  },
  async 'POST logout'(req, res) { const t = token(req); if (t) await pool.query('delete from ed_sessions where t=$1', [sha(t)]); setCookie(res, '', 0); send(req, res, { ok: true }); },
  async 'POST op'(req, res) {
    const { op, p: p0 = {}, rev } = await body(req); if (op === 'setup' || typeof op !== 'string') throw new E('FORBIDDEN', 403); let { hash, salt, pw, ...p } = p0;
    let tell; const r = await tx(async c => {
      const s = await read(c, true), u = await who(c, req, s.d);
      if (op === 'myPassword') { if (!await checkPw(p.old, u)) throw new E('OLDPASS'); p = await hashPw(pw); } else if (op === 'saveUser' && pw) Object.assign(p, await hashPw(pw)); else p = await lift(c, p, op === 'saveExpense');
      const x = op === 'importRows' ? ED.importRows(s.d, u, p.rows) : ED.run(s.d, op === 'storeOrder' ? (ED.can(u, 'orders') || (() => { throw new E('FORBIDDEN', 403); })(), null) : u, op, p), w = await write(c, s, x.db);
      const EV = { sale: 'new', storeOrder: 'new', status: 'status', giveBack: 'return', payOrder: 'pay', refuseReturn: 'askno' }[op];
      if (EV) { const o = x.db.orders.find(o => op === 'sale' ? o.id === x.out : op === 'storeOrder' ? o.no === x.out.no : o.id === p.id); if (o && (EV !== 'new' || !s.d.orders.some(z => z.id === o.id))) tell = [() => TG.tell(pool, x.db, o, EV), () => EV === 'new' ? WA.invoiceMsg(pool, x.db, o) : EV === 'status' || (EV === 'return' && o.status === 'returned') ? WA.statusMsg(pool, x.db, o) : null]; }
      if (op === 'myPassword' || (op === 'saveUser' && pw) || op === 'deleteUser') await c.query('delete from ed_sessions where uid=$1 and t<>$2', [op === 'myPassword' ? u.id : p.id || '', sha(token(req))]);
      const me = x.db.users.find(y => y.id === u.id), same = rev === s.rev; return { out: x.out ?? null, rev: w.rev, me: bare(me), db: view(x.db, me, same ? w.changed : null), part: same };
    }); if (tell) after(...tell); send(req, res, r);
  }
};
async function file(req, res, id) {
  const f = /^[0-9a-f]{32}\.\w{3,4}$/.test(id) && (await pool.query('select mime,private,body from ed_files where id=$1', [id])).rows[0]; if (!f) throw new E('NOT_FOUND', 404);
  if (f.private) { if (!isAdmin(host(req))) throw new E('NOT_FOUND', 404); const { d } = await read(pool), u = await who(pool, req, d); if (!ED.can(u, 'expenses')) throw new E('FORBIDDEN', 403); }
  res.setHeader('Content-Type', f.mime); res.setHeader('Content-Security-Policy', "default-src 'none'"); res.setHeader('Cache-Control', f.private ? 'private, max-age=3600' : 'public, max-age=31536000, s-maxage=31536000, immutable'); res.end(f.body);
}
export default async function handler(req, res) {
  try {
    const u = new URL(req.url, 'http://x'), path = (u.searchParams.get('__p') ?? u.pathname.replace(/^\/api\/?/, '')).replace(/^\/|\/$/g, ''), ip = sha(String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0]).slice(0, 24), h = host(req);
    if (req.method === 'POST') { const o = req.headers.origin; if (o && new URL(o).host !== h) throw new E('FORBIDDEN', 403); if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new E('BAD_INPUT', 415); }
    await init(); if (path.startsWith('file/') && req.method === 'GET') return await file(req, res, path.slice(5));
    const k = req.method + ' ' + path, fn = Object.hasOwn(PUBLIC, k) ? PUBLIC[k] : isAdmin(h) && Object.hasOwn(ADMIN, k) ? ADMIN[k] : null; if (!fn) throw new E('NOT_FOUND', 404); await fn(req, res, ip);
  } catch (e) {
    const known = e instanceof E || /^[A-Z_]{3,20}$|^ROW:/.test(e.message); if (!known) console.error('api', e.stack || e.message); if (res.headersSent) return res.end(); send(req, res, { error: known ? e.message : 'SERVER' }, e.status || (known ? 400 : 500));
  }
}
