/* WhatsApp Cloud API: the invoice when an order is made, then a short message at every step. Templates must be approved by Meta first */
import { post, phone } from './ads.mjs';
const G = 'https://graph.facebook.com/v26.0/', H = t => ({ Authorization: 'Bearer ' + t });
export const TPL = {
  invoice: { name: 'ed_invoice_ar', text: 'مرحباً {{1}}، وصلنا طلبك رقم {{2}}. الإجمالي النهائي {{3}} درهم، والدفع: {{4}}. فاتورتك وتتبع طلبك من الزر أدناه.', ex: ['أحمد', 'ED-000001', '114.99', 'الدفع عند الاستلام'] },
  status: { name: 'ed_status_ar', text: 'مرحباً {{1}}، تحديث طلبك رقم {{2}}: {{3}}. التفاصيل من الزر أدناه.', ex: ['أحمد', 'ED-000001', 'تم تأكيد الطلب'] }
};
export const STEP = { confirmed: 'تم تأكيد الطلب', received: 'تم استلام الطلب للتجهيز', shipped: 'خرج الطلب للتوصيل', completed: 'تم تسليم الطلب', cancelled: 'أُلغي الطلب', returned: 'تم تسجيل استرجاع الطلب' };
const PAY = { cod: 'الدفع عند الاستلام', cash: 'الدفع عند الاستلام', card: 'بطاقة', transfer: 'تحويل بنكي', credit: 'آجل' };
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-'; // the platform refuses line breaks
export const token = async pool => (await pool.query("select v from ed_secrets where k='wa'")).rows[0]?.v;
async function send(pool, d, to, t, vals, tok, ev) {
  const T = await token(pool); if (!d.wa?.phoneId || !T) return null;
  const r = await post(G + d.wa.phoneId + '/messages', { messaging_product: 'whatsapp', recipient_type: 'individual', to: phone(to), type: 'template', template: { name: TPL[t].name, language: { code: 'ar' }, components: [{ type: 'body', parameters: vals.map(v => ({ type: 'text', text: clean(v) })) }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: tok }] }] } }, H(T));
  r.msg = r.msg.split(T).join('…'); await pool.query("insert into ed_adlog (k,ev,ok,msg) values ('wa',$1,$2,$3)", [ev, r.ok, r.msg]); return r;
}
export const invoiceMsg = (pool, d, o, to) => send(pool, d, to || o.phone, 'invoice', [o.customer, o.no, Number(o.total).toFixed(2), PAY[o.method] || o.method], o.tok, o.no + ' فاتورة');
export const statusMsg = (pool, d, o) => STEP[o.status] && o.tok ? send(pool, d, o.phone, 'status', [o.customer, o.no, STEP[o.status]], o.tok, o.no + ' ' + STEP[o.status]) : null;
export async function templates(pool, d) {
  const T = await token(pool); if (!d.wa?.waba || !T) return [];
  try { const r = await fetch(G + d.wa.waba + '/message_templates?fields=name,status&limit=200', { headers: H(T), signal: AbortSignal.timeout(8000) }), j = JSON.parse(await r.text()); return Object.entries(TPL).map(([k, x]) => ({ k, name: x.name, status: (j.data || []).find(y => y.name === x.name)?.status || (r.ok ? 'NONE' : 'ERROR') })); } catch { return []; }
}
export async function makeTemplates(pool, d) {
  const T = await token(pool), have = await templates(pool, d); let bad = ''; if (!d.wa?.waba || !T) return 'not set up';
  for (const k in TPL) { if (!['NONE', undefined].includes(have.find(x => x.k === k)?.status)) continue; const x = TPL[k], r = await post(G + d.wa.waba + '/message_templates', { name: x.name, language: 'ar', category: 'UTILITY', components: [{ type: 'BODY', text: x.text, example: { body_text: [x.ex] } }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'عرض الفاتورة', url: `https://${d.settings.domain}/i/{{1}}`, example: [`https://${d.settings.domain}/i/0123456789abcdef`] }] }] }, H(T)); if (!r.ok) bad = r.msg.split(T).join('…'); }
  return bad;
}
