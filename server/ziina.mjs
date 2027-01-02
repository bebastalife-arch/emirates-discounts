/* Ziina card payments. The key stays in ed_secrets. An order is paid only after Ziina itself says so, never because a page or a notice claims it */
import { randomUUID } from 'node:crypto';
import { deliver } from './ads.mjs';
const API = 'https://api-v2.ziina.com/api/', fils = v => Math.round(v * 100);
export const key = async pool => (await pool.query("select v from ed_secrets where k='ziina'")).rows[0]?.v;
export async function call(T, path, body, method = body ? 'POST' : 'GET') {
  try {
    const r = await fetch(API + path, { method, signal: AbortSignal.timeout(10000), headers: { Authorization: 'Bearer ' + T, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
    return r.ok ? { ok: true, status: r.status, data: j } : { ok: false, status: r.status, msg: String(j.message || j.error?.message || 'HTTP ' + r.status).split(T).join('…').slice(0, 300) };
  } catch (e) { return { ok: false, status: 0, msg: e.name === 'TimeoutError' ? 'no answer in 10 seconds' : 'connection failed' }; }
}
export const note = (pool, ev, r) => pool.query("insert into ed_adlog (k,ev,ok,msg) values ('ziina',$1,$2,$3)", [ev, r.ok, r.ok ? '' : r.msg]);
const safe = u => typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : '';
export const testPay = async (T, domain) => { const back = `https://admin.${domain}/#settings/zi`, r = await call(T, 'payment_intent', { amount: 200, currency_code: 'AED', message: 'Emirates Discounts test', success_url: back, cancel_url: back, failure_url: back, test: true }); return r.ok && !(r.data.id && safe(r.data.redirect_url)) ? { ok: false, status: r.status, msg: 'unexpected answer' } : r; };
export const hook = (T, domain) => call(T, 'webhook', { url: `https://${domain}/api/ziina` });

/* cx = { pool, ED, run, tell }: run(op, payload) saves one engine operation as the server and returns { db, out } */
// asks Ziina about one payment and records it once
export async function settle(cx, T, oid, zid) {
  const r = await call(T, 'payment_intent/' + encodeURIComponent(zid)); if (!r.ok || r.data.id !== zid) return { status: '', msg: r.msg }; const x = r.data;
  if (x.status === 'completed' && x.currency_code === 'AED' && Number.isInteger(+x.amount) && +x.amount > 0) {
    const s = await cx.run('zPaid', { id: oid, zid, amount: +x.amount / 100 }), o = s.db.orders.find(o => o.id === oid);
    if (s.out) { await note(cx.pool, o.no, { ok: true }); cx.tell(s.db, o); await sale(cx.pool, s.db, o.no); }
    return { status: 'completed' };
  }
  return { status: x.status, url: safe(x.redirect_url), amount: +x.amount, msg: x.latest_error?.message };
}
// the purchase is reported to the ad platforms when it is paid, not when the payment page opens
async function sale(pool, d, no) { const r = (await pool.query('delete from ed_hold where k=$1 returning v', [no])).rows[0]; if (r) await deliver(pool, d.px || {}, JSON.parse(r.v)).catch(e => console.error('ads', e.message)); }
// every payment page opened for an order is checked, so a late payment is never lost
export async function check(cx, T, o) { let last = {}; for (const z of (o.zi?.ids || []).filter(z => !o.zi.paid.some(p => p.id === z)).slice(-5)) { last = { ...await settle(cx, T, o.id, z), id: z }; if (last.status === 'completed') break; } return last; }
export async function start(cx, T, o, d) {
  const last = await check(cx, T, o); if (last.status === 'completed') return {}; if (last.status === 'pending') return { pending: true };
  const due = cx.ED.payInfo(d, o).due; if (!due) return {}; if (['requires_payment_instrument', 'requires_user_action'].includes(last.status) && last.url && last.amount === fils(due)) return { url: last.url };
  const back = `https://${d.settings.domain}/?zp=${o.no}`, r = await call(T, 'payment_intent', { amount: fils(due), currency_code: 'AED', message: `${d.settings.name} ${o.no}`, success_url: back, cancel_url: back, failure_url: back });
  if (!r.ok || !r.data.id || !safe(r.data.redirect_url)) { const bad = { ok: false, msg: r.msg || 'unexpected answer' }; await note(cx.pool, o.no, bad); return { bad: true }; }
  await cx.run('zIntent', { id: o.id, zid: r.data.id }); return { url: r.data.redirect_url };
}
const put = (cx, oid, rid, status) => cx.run('zBackSet', { id: oid, rid, status });
// the amount is reserved first, so pressing twice can never refund twice
export async function refund(cx, T, oid, by) {
  const s = await cx.run('zBack', { id: oid, rid: randomUUID(), by }), b = s.out, r = await call(T, 'refund', { id: b.rid, payment_intent_id: b.zid, amount: fils(b.amount), currency_code: 'AED' });
  await note(cx.pool, b.no + ' refund', r); if (r.ok) { if (r.data.status !== 'pending') await put(cx, oid, b.rid, r.data.status === 'completed' ? 'completed' : 'failed'); return r.data.status === 'failed' ? { ok: false, msg: r.data.error?.message || 'failed' } : { ok: true, pending: r.data.status !== 'completed' }; }
  if (r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status)) { await put(cx, oid, b.rid, 'failed'); return { ok: false, msg: r.msg }; } return { ok: false, pending: true, msg: r.msg };
}
export async function refundCheck(cx, T, o) { for (const b of (o.zi?.back || []).filter(b => b.status === 'pending')) { const r = await call(T, 'refund/' + b.rid); if (r.ok && ['completed', 'failed'].includes(r.data.status)) await put(cx, o.id, b.rid, r.data.status); else if (r.status === 404) await put(cx, o.id, b.rid, 'failed'); } }
