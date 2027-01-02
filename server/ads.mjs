/* sends orders straight from the server to the ad platforms. Access tokens stay in ed_secrets and never reach a browser */
import { createHash } from 'node:crypto';
const sha = s => createHash('sha256').update(s).digest('hex');
export const phone = v => { let n = String(v || '').replace(/\D/g, '').replace(/^00/, ''); if (/^0\d{8,9}$/.test(n)) n = '971' + n.slice(1); else if (/^5\d{8}$/.test(n)) n = '971' + n; return n; };
export async function post(url, body, headers = {}) {
  try {
    const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }), t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
    const bad = !r.ok || j.error || (typeof j.code === 'number' && j.code !== 0) || String(j.status || '').toUpperCase() === 'INVALID', m = j.error?.error_user_msg || j.error?.message || j.message || j.reason || '';
    return { ok: !bad, msg: String(bad ? m || 'HTTP ' + r.status : '').slice(0, 300) };
  } catch (e) { return { ok: false, msg: e.name === 'TimeoutError' ? 'no answer in 8 seconds' : 'connection failed' }; }
}
/* e: {test, code, id, value, items:[{sku,name,qty,price}], phone, ip, ua, c:{click ids}, url} */
export const SEND = {
  meta(px, tok, e) {
    const user_data = { client_ip_address: e.ip, client_user_agent: e.ua, ...(e.c.fbp && { fbp: e.c.fbp }), ...(e.c.fbc && { fbc: e.c.fbc }), ...(px.match && e.phone && { ph: [sha(e.phone)] }) };
    return post(`https://graph.facebook.com/v26.0/${px.meta}/events?access_token=${encodeURIComponent(tok)}`, { data: [{ event_name: e.test ? 'ViewContent' : 'Purchase', event_time: e.time, event_id: e.id, action_source: 'website', event_source_url: e.url, user_data, custom_data: { currency: 'AED', value: e.value, content_type: 'product', content_ids: e.items.map(i => i.sku), contents: e.items.map(i => ({ id: i.sku, quantity: i.qty, item_price: i.price })), ...(!e.test && { order_id: e.id }) } }], ...(e.code && { test_event_code: e.code }) });
  },
  tiktok(px, tok, e) {
    return post('https://business-api.tiktok.com/open_api/v1.3/event/track/', { event_source: 'web', event_source_id: px.tiktok, ...(e.code && { test_event_code: e.code }), data: [{ event: e.test ? 'ViewContent' : 'Purchase', event_time: e.time, event_id: e.id, user: { ip: e.ip, user_agent: e.ua, ...(e.c.ttp && { ttp: e.c.ttp }), ...(e.c.ttclid && { ttclid: e.c.ttclid }), ...(px.match && e.phone && { phone: sha('+' + e.phone) }) }, page: { url: e.url }, properties: { currency: 'AED', value: e.value, content_type: 'product', contents: e.items.map(i => ({ content_id: i.sku, content_type: 'product', content_name: i.name, quantity: i.qty, price: i.price })), ...(!e.test && { order_id: e.id }) } }] }, { 'Access-Token': tok });
  },
  snap(px, tok, e) {
    return post(`https://tr.snapchat.com/v3/${px.snap}/events?access_token=${encodeURIComponent(tok)}`, { data: [{ event_name: e.test ? 'VIEW_CONTENT' : 'PURCHASE', event_time: e.time, event_id: e.id, action_source: 'WEB', event_source_url: e.url, user_data: { client_ip_address: e.ip, client_user_agent: e.ua, ...(e.c.sccid && { sc_click_id: e.c.sccid }), ...(e.c.scid && { sc_cookie1: e.c.scid }), ...(px.match && e.phone && { ph: [sha(e.phone)] }) }, custom_data: { currency: 'AED', value: String(e.value), content_ids: e.items.map(i => i.sku), contents: e.items.map(i => ({ id: i.sku, quantity: String(i.qty), item_price: String(i.price) })), ...(!e.test && { order_id: e.id }) } }], ...(e.test && { test_event_code: e.code || 'ed-test' }) });
  },
  pin(px, tok, e) {
    if (!px.pinAcc) return { ok: false, msg: 'ad account number missing' };
    return post(`https://api.pinterest.com/v5/ad_accounts/${px.pinAcc}/events${e.test ? '?test=true' : ''}`, { data: [{ event_name: e.test ? 'page_visit' : 'checkout', action_source: 'web', event_time: e.time, event_id: e.id, event_source_url: e.url, user_data: { client_ip_address: e.ip, client_user_agent: e.ua, ...(px.match && e.phone && { ph: [sha(e.phone)] }) }, custom_data: { currency: 'AED', value: String(e.value), num_items: e.items.reduce((a, i) => a + i.qty, 0), content_ids: e.items.map(i => i.sku), ...(!e.test && { order_id: e.id }) } }] }, { Authorization: 'Bearer ' + tok });
  }
};
export async function deliver(pool, px, e, only) {
  const T = Object.fromEntries((await pool.query('select k,v from ed_secrets')).rows.map(r => [r.k, r.v])), K = Object.keys(SEND).filter(k => px[k] && T[k] && (!only || only === k));
  const out = await Promise.all(K.map(async k => { const r = await SEND[k](px, T[k], e); r.msg = r.msg.split(T[k]).join('…'); await pool.query('insert into ed_adlog (k,ev,ok,msg) values ($1,$2,$3,$4)', [k, e.test ? 'اختبار' : e.id, r.ok, r.msg]); return [k, r]; }));
  await pool.query('delete from ed_adlog where id < (select max(id)-300 from ed_adlog)'); return Object.fromEntries(out);
}
const x = s => String(s ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const abs = (dom, u) => /^https:/.test(u) ? u : u.startsWith('/') ? 'https://' + dom + u : '';
const gtin = c => /^(\d{8}|\d{12,14})$/.test(c) && [...c].reverse().reduce((a, n, i) => a + n * (i % 2 ? 3 : 1), 0) % 10 === 0;
/* product list in the shared Google format: Meta, TikTok, Snapchat, Pinterest and Google all read it */
export function feed(d, C, en) {
  const dom = d.settings.domain, bar = new Map(d.products.map(p => [p.id, p.barcode]));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>Emirates Discounts</title><link>https://' + x(dom) + '/</link><description>Emirates Discounts</description>\n' + C.products.filter(p => p.images[0] && abs(dom, p.images[0])).map(p => {
    const n = en && p.nameEn || p.name, b = bar.get(p.id) || '', s = C.sections.find(z => z.id === p.section), t = (k, v) => v ? `<g:${k}>${x(v)}</g:${k}>` : '';
    return '<item>' + t('id', p.sku) + `<title>${x(n.slice(0, 150))}</title><description>${x(((en && p.descEn || p.desc) || n).slice(0, 4900))}</description><link>https://${x(dom)}/p/${encodeURIComponent(p.sku)}</link>` + t('image_link', abs(dom, p.images[0])) + p.images.slice(1, 6).map(i => t('additional_image_link', abs(dom, i))).join('') + t('availability', p.max ? 'in_stock' : 'out_of_stock') + t('price', (p.old || p.price).toFixed(2) + ' AED') + (p.old ? t('sale_price', p.price.toFixed(2) + ' AED') : '') + t('condition', /مجدد|refurbished|renewed/i.test(p.name + p.nameEn) ? 'refurbished' : 'new') + t('brand', p.brand) + (gtin(b) ? t('gtin', b) : t('identifier_exists', 'no')) + t('item_group_id', p.group) + t('product_type', s && (en && s.nameEn || s.name)) + '</item>';
  }).join('\n') + '\n</channel></rss>\n';
}
/* page read by link previews (WhatsApp, Facebook, ...) and by ownership checks, which do not run scripts */
export function card(d, C, path) {
  const dom = d.settings.domain, px = d.px || {}, [a, b] = path.split('/'); let k = b || ''; try { k = decodeURIComponent(k); } catch {} const p = a === 'p' && C.products.find(z => z.sku === k || z.id === k), s = a === 'c' && C.sections.find(z => z.id === k);
  const t = (p ? p.lpTitle || p.name : s ? s.name : d.settings.seoTitle || 'أجهزة وإلكترونيات بخصومات في الإمارات') + ' | Emirates Discounts', de = (p ? `${p.price} درهم. ${p.lpText || p.desc || ''}` : d.settings.seoDesc || 'أجهزة وإلكترونيات مع توصيل لجميع الإمارات والدفع عند الاستلام').slice(0, 200), im = p && abs(dom, p.images[0] || '') || `https://${dom}/media/logo.jpg`, u = `https://${dom}/${p ? 'p/' + encodeURIComponent(p.sku) : s ? 'c/' + s.id : ''}`, m = (k, v, n = 'property') => v ? `<meta ${n}="${k}" content="${x(v)}">` : '';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${x(t)}</title>${m('description', de, 'name')}${m('og:title', t)}${m('og:description', de)}${m('og:image', im)}${m('og:url', u)}${m('og:site_name', 'Emirates Discounts')}${m('og:type', p ? 'product' : 'website')}${p ? m('product:price:amount', String(p.price)) + m('product:price:currency', 'AED') + m('product:availability', p.max ? 'in stock' : 'out of stock') + m('product:retailer_item_id', p.sku) + m('product:brand', p.brand) : ''}${m('twitter:card', 'summary_large_image', 'name')}${m('facebook-domain-verification', px.vMeta, 'name')}${m('google-site-verification', px.vGoogle, 'name')}${m('p:domain_verify', px.vPin, 'name')}<link rel="canonical" href="${x(u)}"></head><body><h1>${x(t)}</h1><p>${x(de)}</p><img src="${x(im)}" alt=""><a href="${x(u)}">${x(u)}</a></body></html>`;
}
