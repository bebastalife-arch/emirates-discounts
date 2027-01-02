/* Telegram: tells the shop team about every new order and every change. Only chats linked from the panel receive anything */
import { phone } from './ads.mjs';
const x = s => String(s ?? '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])), f = v => Number(v || 0).toFixed(2);
export const secret = async (pool, k) => (await pool.query('select v from ed_secrets where k=$1', [k])).rows[0]?.v;
export async function call(T, method, body = {}) {
  try { const r = await fetch(`https://api.telegram.org/bot${T}/${method}`, { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = JSON.parse(await r.text()); return j.ok ? { ok: true, msg: '', result: j.result } : { ok: false, msg: String(j.description || 'HTTP ' + r.status).split(T).join('…').slice(0, 300) }; }
  catch (e) { return { ok: false, msg: e.name === 'TimeoutError' ? 'no answer in 8 seconds' : 'connection failed' }; }
}
const HEAD = { new: '🆕 طلب جديد', confirmed: '✅ تم تأكيد الطلب', received: '📦 تم استلام الطلب للتجهيز', shipped: '🚚 خرج الطلب للتوصيل', completed: '🎉 تم تسليم الطلب', cancelled: '❌ أُلغي الطلب', returned: '↩️ استرجاع الطلب' };
const PAY = { cod: 'الدفع عند الاستلام', cash: 'الدفع عند الاستلام', card: 'بطاقة', transfer: 'تحويل بنكي', credit: 'آجل' };
export function text(d, o, what) {
  const h = o.history.at(-1) || {}, r = what === 'return' && d.returns.filter(r => r.order === o.id).at(-1), k = o.ask, v = what === 'rate' && (d.reviews || []).filter(r => r.order === o.id).at(-1), head = v ? '⭐ تقييم جديد على الطلب' : what === 'ask' ? '🔔 العميل يطلب استرجاع' : what === 'askno' ? '🚫 رُفض طلب استرجاع' : r ? '↩️ استرجاع من الطلب' : what === 'pay' ? '💵 دفعة على الطلب' : what === 'new' && o.channel !== 'store' ? '🧾 بيع جديد من اللوحة' : HEAD[what === 'new' ? 'new' : o.status] || 'تحديث الطلب';
  return [`<b>${head} ${x(o.no)}</b>`, '', `👤 ${x(o.customer)}`, `📞 ${x(o.phone)}`, `📍 ${x([o.emirate, o.area, o.address].filter(Boolean).join('، ') || '—')}`, '', ...o.items.slice(0, 20).map(i => `• ${x(i.name)}${i.variant ? ' ' + x(i.variant) : ''} ×${i.qty}${i.ret ? ` (أُرجع ${i.ret})` : ''}`), ...(o.items.length > 20 ? [`و${o.items.length - 20} أصناف أخرى`] : []), '', `المنتجات: ${f(o.itemsTotal - o.discount + o.tax)} د.إ`, `التوصيل: ${f(o.delivery)} د.إ`, `<b>الإجمالي النهائي: ${f(o.total)} د.إ</b>`, `${PAY[o.method] || x(o.method)}، المدفوع ${f(o.paid)} د.إ`,
    ...(v ? ['', `${v.pid ? x(d.products.find(p => p.id === v.pid)?.name) : 'المتجر والخدمة'}: ${'★'.repeat(v.stars)}${'☆'.repeat(5 - v.stars)}`, ...(v.text ? [x(v.text)] : [])] : what === 'ask' ? ['', `المطلوب استرجاعه: ${x(k.items.map(i => i.name + ' ×' + i.qty).join('، '))}`, 'السبب: ' + x(k.reason), ...(k.note ? ['ملاحظة العميل: ' + x(k.note)] : []), 'الطلب بانتظار ردك في لوحة التحكم.'] : what === 'pay' && ['cancelled', 'returned'].includes(o.status) ? ['', '⚠️ وصل الدفع بعد إلغاء الطلب. رد المبلغ من لوحة التحكم.'] : what === 'askno' ? ['', 'الرد على العميل: ' + x(k.reply)] : r ? ['', `المسترجع: ${x(r.items.map(i => i.name + ' ×' + i.qty + (i.damaged ? ' تالف' : '')).join('، '))}`, `المبلغ المردود: ${f(r.refund)} د.إ`, ...(r.reason ? ['السبب: ' + x(r.reason)] : [])] : what === 'status' && h.note ? ['', 'السبب: ' + x(h.note)] : []), ...(what === 'status' && h.by ? ['بواسطة: ' + x(h.by)] : [])].join('\n').slice(0, 4000);
}
export async function tell(pool, d, o, what, only) {
  const chats = only || d.tg?.chats || []; if (!chats.length) return []; const T = await secret(pool, 'tg'); if (!T) return [];
  const n = phone(o.phone), kb = { inline_keyboard: [[{ text: 'فتح الطلبات', url: `https://admin.${d.settings.domain}/#orders` }, ...(n.length >= 9 ? [{ text: 'واتساب العميل', url: 'https://wa.me/' + n }] : [])]] };
  const out = await Promise.all(chats.map(c => call(T, 'sendMessage', { chat_id: c.id, text: text(d, o, what), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kb }))), bad = out.find(r => !r.ok);
  await pool.query("insert into ed_adlog (k,ev,ok,msg) values ('tg',$1,$2,$3)", [o.no, !bad, bad ? bad.msg : '']); return out;
}
