/* Emirates Discounts business engine. Pure logic, no DOM, no network: the same file runs in the browser preview and on a server.
   Every operation runs on a copy of the data and is kept only if it finishes, so nothing is ever half saved. */
const ED = (() => {
  let now = () => Date.now(); const setNow = f => { now = f || (() => Date.now()); };
  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const fail = c => { throw new Error(c); };
  const str = (v, m = 300) => String(v ?? '').trim().slice(0, m);
  const num = v => { if (v === '' || v == null) return 0; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 1e9 ? r2(n) : fail('BAD_INPUT'); };
  const int = v => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < 1e7 ? n : fail('BAD_INPUT'); };
  let seq = 0; const id = p => p + now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);
  const day = ts => new Date(ts + 4 * 3600e3).toISOString().slice(0, 10); // UAE date
  const phone = v => String(v ?? '').replace(/[^\d+]/g, '');
  const PERMS = {
    owner: '*',
    manager: 'products stock purchase sale price discount orders cancel returns expenses void parties reports cost store settings audit',
    staff: 'sale orders expenses parties',
    accountant: 'expenses void parties reports cost audit',
    inventory: 'products stock purchase parties cost store'
  };
  const ALL = 'products stock purchase sale price discount orders cancel returns expenses void parties reports cost store settings audit'.split(' ');
  const preset = r => PERMS[r] === '*' ? ALL : (PERMS[r] || '').split(' ').filter(Boolean);
  const can = (u, p) => !!u && (u.role === 'owner' || (u.perms || preset(u.role)).includes(p));
  const need = (u, p) => { if (!can(u, p)) fail('FORBIDDEN'); };
  // preparing and ready are kept for orders saved before the received step
  const FLOW = { new: ['confirmed', 'cancelled'], confirmed: ['received', 'cancelled'], received: ['shipped', 'cancelled'], preparing: ['shipped', 'cancelled'], ready: ['shipped', 'cancelled'], shipped: ['completed', 'returned', 'cancelled'], completed: ['cancelled'], cancelled: [], returned: [] };

  const empty = () => ({ v: 1, counters: {}, settings: { name: 'Emirates Discounts', phone: '', currency: 'AED', tax: false, taxRate: 5, credit: false, lowStock: 3, storeOpen: true, live: false, delivery: 25, whatsapp: '971581404496', headline: '', headlineEn: '', payCod: true, payCard: false, bank: '', addr: '', trn: '', invTpl: 'label', invColor: '#2f7d12', invLogo: true, invBar: true, invNote: '', invTerms: '', domain: 'emiratesdiscounts.store', seoTitle: '', seoTitleEn: '', seoDesc: '', seoDescEn: '', keywords: '', keywordsEn: '', announce: '', announceEn: '', policy: '', policyEn: '', smartOffers: true, smartBest: true, smartNew: true, smartUnder: true, underPrice: 99, theme: 'mega', dark2: true, email: '', instagram: '', facebook: '', tiktok: '', snapchat: '', youtube: '', x: '', telegram: '', linkedin: '', pinterest: '', about: '', aboutEn: '', footNote: '', footNoteEn: '',
      color: '#a8d80a', dark: '#141414', radius: 10, cols: 6, side: true, feeByEmirate: false, bot: true, botName: 'مساعد المتجر', botNameEn: 'Store assistant', botHi: '', botHiEn: '', watch: true },
    px: {}, wa: {}, tg: {}, fees: {}, users: [], pages: [], qa: [], banners: [],
    sections: [], products: [], stock: {}, moves: [], suppliers: [], customers: [], purchases: [], orders: [], payments: [], returns: [], expenses: [], audit: [], reviews: [] });
  const next = (d, k, pre) => pre + String(d.counters[k] = (d.counters[k] || 0) + 1).padStart(6, '0');
  const log = (d, u, act, ref, note) => d.audit.push({ ts: now(), by: u ? u.name : 'المتجر', act, ref, note });
  const prod = (d, i) => d.products.find(p => p.id === i) || fail('NOT_FOUND');
  const ord = (d, i) => d.orders.find(o => o.id === i) || fail('NOT_FOUND');
  const st = (d, i) => d.stock[i] || (d.stock[i] = { on: 0, res: 0 });
  const avail = (d, i) => { const s = d.stock[i]; return s ? s.on - s.res : 0; };
  const price = p => p.discount > 0 ? p.discount : p.sell;
  const cost = p => r2(p.buy + p.ship);
  // the only function that changes quantities
  function move(d, u, pid, kind, on, res, ref, note) {
    const s = st(d, pid), a = s.on + on, b = s.res + res;
    if (a < 0 || b < 0 || b > a) fail('NO_STOCK');
    s.on = a; s.res = b;
    d.moves.push({ ts: now(), pid, kind, on, res, after: a, ref, note: note || '', by: u ? u.name : 'المتجر' });
  }
  const sum = o => o.items.reduce((m, i) => (m[i.pid] = (m[i.pid] || 0) + i.qty, m), {});
  const each = (o, fn) => Object.entries(sum(o)).forEach(([k, q]) => fn(k, q));
  function customer(d, p) {
    const ph = phone(p.phone); let c = d.customers.find(x => x.phone === ph);
    if (!c) d.customers.push(c = { id: id('c'), name: str(p.customer, 100), phone: ph, email: str(p.email, 120), address: str([p.area, p.address].filter(Boolean).join('، ')), ts: now() });
    return c.id;
  }
  function lines(d, items, store, override) {
    if (!Array.isArray(items) || !items.length || items.length > 60) fail('EMPTY');
    return items.map(i => {
      const p = prod(d, i.pid), q = int(i.qty); if (q < 1) fail('BAD_INPUT');
      if (!p.active || (store && !isLive(d, p))) fail('INACTIVE');
      let pr = price(p);
      if (!store && i.price !== undefined && num(i.price) !== pr) { if (!override) fail('FORBIDDEN'); pr = num(i.price); }
      return { id: id('i'), pid: p.id, sku: p.sku, name: p.name, nameEn: p.nameEn, model: p.model, variant: p.variant, qty: q, price: pr, cost: cost(p), ret: 0 };
    });
  }
  const isLive = (d, p) => { const s = d.sections.find(x => x.id === p.section); const up = s && s.parent && d.sections.find(x => x.id === s.parent); return !!(p.active && p.show && s && s.show && (!up || up.show)); };
  function totals(d, items, discount, delivery) {
    const itemsTotal = r2(items.reduce((a, i) => a + i.qty * i.price, 0)); if (discount > itemsTotal) fail('BAD_INPUT');
    const tax = d.settings.tax ? r2((itemsTotal - discount) * d.settings.taxRate / 100) : 0;
    return { itemsTotal, discount, tax, delivery, total: r2(itemsTotal - discount + tax + delivery) };
  }
  const pay = (d, u, o, dir, amount, method, note) => amount > 0 && d.payments.push({ id: id('p'), ts: now(), dir, order: o.id, amount, method, note: note || '', by: u ? u.name : '' });
  const payState = o => o.paid >= o.total ? 'paid' : o.paid > 0 ? 'partial' : 'unpaid';
  const rnd = () => [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''); // secret part of the customer's invoice link
  const invoice = (d, o) => { if (!o.tok) o.tok = rnd(); if (!o.invoice) o.invoice = { no: next(d, 'invoice', 'INV-'), ts: now(), void: false }; };
  const noLink = d => d.orders.some(o => o.invoice && !o.tok), links = db => { const d = structuredClone(db); d.orders.forEach(o => { if (o.invoice && !o.tok) o.tok = rnd(); }); return d; }; // invoices issued before the link existed
  const hist = (o, u, to, note) => o.history.push({ ts: now(), from: o.status, to, by: u ? u.name : 'المتجر', note: note || '' });
  const base = (p, d) => ({ demo: !!p.demo, id: id('o'), no: next(d, 'order', 'ED-'), key: str(p.key, 60), ts: now(), customer: str(p.customer, 100), phone: phone(p.phone), email: str(p.email, 120), emirate: str(p.emirate, 40), area: str(p.area, 100), address: str(p.address), notes: str(p.notes, 500), history: [], paid: 0, reserved: false, deducted: false });

  const closeAsk = o => { if (o.ask?.status === 'open') { o.ask.status = 'done'; o.ask.end = now(); } };
  const LP = ['lpTitle', 'lpTitleEn', 'lpText', 'lpTextEn', 'video', 'faq', 'faqEn'];
  const BLOCKS = ['hero', 'marquee', 'wide', 'strip', 'reviews', 'showcase', 'cats', 'brands', 'service', 'trust', 'bags', 'rail', 'tiles', 'countdown', 'videos', 'split', 'text', 'faq'];
  const EMS = [['أبوظبي', 'ابوظبي|ابو ظبي|abu ?dhabi|العين|al ain|مصفح'], ['دبي', 'دبي|dubai'], ['الشارقة', 'شارقه|sharjah'], ['عجمان', 'عجمان|ajman'], ['أم القيوين', 'قيوين|quwain'], ['رأس الخيمة', 'خيمه|khaimah'], ['الفجيرة', 'فجيره|fujairah']].map(x => [x[0], new RegExp(x[1])]);
  // the customer types one line; the emirate is recognised from it (empty when not mentioned)
  const emirateOf = v => { const t = str(v, 200).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); return (EMS.find(x => x[1].test(t)) || [''])[0]; };
  const page = (d, i) => d.pages.find(p => p.id === i) || fail('NOT_FOUND');
  const swap = (a, i, by) => { const j = i + by; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; };
  const mail = v => { const e = str(v, 120).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : fail('EMAIL'); };
  const fee = (d, em) => d.settings.feeByEmirate && d.fees[em] !== undefined ? d.fees[em] : num(d.settings.delivery);
  // ad platform numbers. The owner may paste the number alone or the whole code from the platform
  const PX = { meta: /(?<!\d)(\d{14,17})(?!\d)/, tiktok: /(?<![A-Z0-9])([A-Z0-9]{18,24})(?![A-Z0-9])/, snap: /([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/i, ga4: /(?<!\w)(G-[A-Z0-9]{6,14})(?!\w)/, gads: /(?<!\w)(AW-\d{8,12})(?!\d)/, gadsLabel: /(?:^|AW-\d{8,12}\/)([\w-]{8,40})(?:$|['"])/, gtm: /(?<!\w)(GTM-[A-Z0-9]{5,10})(?!\w)/, pin: /(?<!\d)(\d{13})(?!\d)/, pinAcc: /^(\d{8,20})$/, x: /(?:^|config['"], ?['"])([a-z0-9]{4,8})(?:$|['"])/, xBuy: /(tw-[a-z0-9]{4,8}-[a-z0-9]{4,8})/, li: /(?:^|partner_id\W+)(\d{5,10})(?!\d)/, liBuy: /(?:^|conversion_id\W+)(\d{5,12})(?!\d)/, clarity: /(?:^|script['"], ?['"])([a-z0-9]{8,12})(?:$|['"])/, vMeta: /(?:^|content=['"]|verification=)([a-z0-9]{20,40})(?:$|['"])/, vGoogle: /(?:^|content=['"]|verification=)([\w-]{30,70})(?:$|['"])/, vPin: /(?:^|content=['"])([0-9a-f]{32})(?:$|['"])/ };
  const ops = {
    tgChat(d, u, p) { need(u, 'settings'); d.tg = d.tg || {}; d.tg.chats = d.tg.chats || []; if (p.remove) d.tg.chats = d.tg.chats.filter(c => c.id !== String(p.remove)); if (p.id) { const c = { id: String(p.id).slice(0, 30), name: str(p.name, 100) }; if (!/^-?\d+$/.test(c.id)) fail('BAD_INPUT'); d.tg.chats = [...d.tg.chats.filter(x => x.id !== c.id), c].slice(-10); } log(d, u, p.remove ? 'إيقاف إشعارات تيليجرام' : 'تفعيل إشعارات تيليجرام', str(p.name, 100)); },
    whats(d, u, p) { need(u, 'settings'); d.wa = d.wa || {}; for (const k of ['phoneId', 'waba']) if (k in p) { const v = str(p[k], 40); if (v && !/^\d{8,20}$/.test(v)) fail('PIXEL'); d.wa[k] = v; } log(d, u, 'ربط واتساب', ''); },
    pixels(d, u, p) { need(u, 'settings'); d.px = d.px || {}; for (const k in PX) if (k in p) { const v = str(p[k], 6000); if (!v) delete d.px[k]; else { const m = PX[k].exec(v); if (!m) fail('PIXEL'); d.px[k] = m[1]; } } if ('match' in p) d.px.match = !!p.match; log(d, u, 'ربط منصات الإعلان', Object.keys(p).filter(k => k in PX || k === 'match').join('، ')); },
    // first run only: creates the owner account
    setup(d, _u, p) { if (d.users.length) fail('FORBIDDEN'); const name = str(p.name, 80); if (!name) fail('NAME'); if (!p.hash || !p.salt) fail('PASS'); d.users.push({ id: id('u'), name, email: mail(p.email), role: 'owner', perms: null, hash: str(p.hash, 200), salt: str(p.salt, 80), active: true, ts: now() }); },
    saveUser(d, u, p) {
      if (u.role !== 'owner') fail('FORBIDDEN'); const email = mail(p.email), name = str(p.name, 80); if (!name) fail('NAME'); let x = d.users.find(y => y.id === p.id);
      if (d.users.some(y => y !== x && y.email === email)) fail('EMAIL_USED'); if (!x && !p.hash) fail('PASS');
      if (x && x.role === 'owner' && (p.role !== 'owner' || p.active === false) && d.users.filter(y => y.role === 'owner' && y.active).length < 2) fail('LAST_OWNER');
      if (!x) d.users.push(x = { id: id('u'), ts: now() });
      Object.assign(x, { name, email, role: Object.hasOwn(PERMS, p.role) ? p.role : 'staff', active: p.active !== false }); x.perms = x.role === 'owner' ? null : ALL.filter(k => (p.perms || []).includes(k));
      if (p.hash) { x.hash = str(p.hash, 200); x.salt = str(p.salt, 80); } log(d, u, 'حفظ مستخدم', email, x.role === 'owner' ? 'مالك' : x.perms.length + ' صلاحية'); return x.id;
    },
    deleteUser(d, u, p) { if (u.role !== 'owner') fail('FORBIDDEN'); if (u.id === p.id) fail('SELF'); const x = d.users.find(y => y.id === p.id) || fail('NOT_FOUND'); d.users = d.users.filter(y => y !== x); log(d, u, 'حذف مستخدم', x.email); },
    myPassword(d, u, p) { const x = d.users.find(y => y.id === u.id) || fail('NOT_FOUND'); if (!p.hash || !p.salt) fail('PASS'); x.hash = str(p.hash, 200); x.salt = str(p.salt, 80); log(d, u, 'تغيير كلمة المرور', x.email); },
    fees(d, u, p) { need(u, 'settings'); d.settings.feeByEmirate = !!p.on; for (const [k, v] of Object.entries(p.fees || {})) d.fees[str(k, 40)] = num(v); log(d, u, 'رسوم التوصيل حسب الإمارة', p.on ? 'مفعّلة' : 'متوقفة'); },
    // store pages made of blocks
    savePage(d, u, p) { need(u, 'store'); const title = str(p.title, 80); if (!title) fail('NAME'); let x = d.pages.find(y => y.id === p.id); if (!x) { if (d.pages.length >= 30) fail('BAD_INPUT'); d.pages.push(x = { id: id('g'), blocks: [] }); } Object.assign(x, { title, titleEn: str(p.titleEn, 80), menu: !!p.menu, show: x.id === 'home' || p.show !== false }); log(d, u, 'حفظ صفحة', title); return x.id; },
    deletePage(d, u, p) { need(u, 'store'); if (p.id === 'home') fail('FORBIDDEN'); const x = page(d, p.id); d.pages = d.pages.filter(y => y !== x); log(d, u, 'حذف صفحة', x.title); },
    saveBlock(d, u, p) {
      need(u, 'store'); const g = page(d, p.page), b0 = g.blocks.find(b => b.id === p.id), type = b0 ? b0.type : BLOCKS.includes(p.type) ? p.type : fail('BAD_INPUT'); if (!b0 && g.blocks.length >= 40) fail('BAD_INPUT');
      const b = b0 || { id: id('k'), type, show: true }; for (const [k, v] of Object.entries(p.data || {})) if (/^[a-zA-Z]\w{0,20}$/.test(k) && !['id', 'type'].includes(k)) b[k] = typeof v === 'boolean' ? v : Array.isArray(v) ? str(v[0], 3e6) : str(v, k.startsWith('v') ? 3e6 : 3000);
      if (!b0) g.blocks.splice(p.at ?? g.blocks.length, 0, b); log(d, u, 'تصميم صفحة', g.title, type); return b.id;
    },
    setBlocks(d, u, p) { need(u, 'store'); page(d, p.page).blocks = []; p.blocks.forEach(b => ops.saveBlock(d, u, { page: p.page, type: b.type, data: b.data })); },
    moveBlock(d, u, p) { need(u, 'store'); const a = page(d, p.page).blocks; swap(a, a.findIndex(b => b.id === p.id), p.by); },
    copyBlock(d, u, p) { need(u, 'store'); const a = page(d, p.page).blocks, i = a.findIndex(b => b.id === p.id); if (i < 0) fail('NOT_FOUND'); a.splice(i + 1, 0, { ...structuredClone(a[i]), id: id('k') }); },
    deleteBlock(d, u, p) { need(u, 'store'); const g = page(d, p.page); g.blocks = g.blocks.filter(b => b.id !== p.id); },
    theme(d, u, p) { need(u, 'store'); const s = d.settings, hex = v => /^#[0-9a-f]{6}$/i.test(v) ? v : fail('BAD_INPUT'); if (p.color) s.color = hex(p.color); if (p.dark) s.dark = hex(p.dark); if ('radius' in p) s.radius = Math.min(24, int(p.radius)); if ('cols' in p) s.cols = Math.min(6, Math.max(2, int(p.cols))); if ('side' in p) s.side = !!p.side; if (['mega', 'side'].includes(p.theme)) s.theme = p.theme; if ('dark2' in p) s.dark2 = !!p.dark2; log(d, u, 'ألوان المتجر وشكله', ''); },
    saveQA(d, u, p) { need(u, 'store'); const keys = str(p.keys, 300), a = str(p.a, 1000); if (!keys || !a) fail('BAD_INPUT'); let x = d.qa.find(y => y.id === p.id); if (!x) d.qa.push(x = { id: id('q') }); Object.assign(x, { keys, a, aEn: str(p.aEn, 1000) }); log(d, u, 'إجابة للروبوت', keys); return x.id; },
    deleteQA(d, u, p) { need(u, 'store'); d.qa = d.qa.filter(x => x.id !== p.id); },
    saveSection(d, u, p) {
      need(u, 'store'); const name = str(p.name, 80); if (!name) fail('NAME');
      if (d.sections.some(s => s.name === name && s.id !== p.id)) fail('EXISTS');
      let s = d.sections.find(x => x.id === p.id);
      if (!s) d.sections.push(s = { id: id('s'), sort: d.sections.length });
      Object.assign(s, { name, nameEn: str(p.nameEn, 80), color: str(p.color, 20) || 'blue', show: p.show !== false, parent: p.parent && p.parent !== s.id && d.sections.some(x => x.id === p.parent && !x.parent) && !d.sections.some(x => x.parent === s.id) ? p.parent : '' }); log(d, u, 'حفظ قسم', name); return s.id;
    },
    moveSection(d, u, p) { need(u, 'store'); const a = d.sections, i = a.findIndex(s => s.id === p.id), j = i + p.by; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; },
    deleteSection(d, u, p) { need(u, 'store'); if (d.products.some(x => x.section === p.id) || d.sections.some(x => x.parent === p.id)) fail('SECTION_USED'); d.sections = d.sections.filter(s => s.id !== p.id); log(d, u, 'حذف قسم', p.id); },
    publish(d, u, p) { need(u, 'store'); const x = prod(d, p.id); if ('show' in p) x.show = !!p.show; if ('featured' in p) x.featured = !!p.featured; log(d, u, x.show ? 'إظهار في المتجر' : 'إخفاء من المتجر', x.sku); },
    saveBanner(d, u, p) {
      need(u, 'store'); const title = str(p.title, 90); if (!title) fail('NAME'); let b = d.banners.find(x => x.id === p.id);
      if (!b) { if (d.banners.length >= 8) fail('BAD_INPUT'); d.banners.push(b = { id: id('n') }); }
      Object.assign(b, { layout: ['bag', 'full', 'float'].includes(p.layout) ? p.layout : 'bag' }); if (Array.isArray(p.bg)) b.bg = p.bg[0] || '';
      Object.assign(b, { title, titleEn: str(p.titleEn, 90), text: str(p.text, 160), textEn: str(p.textEn, 160), btn: str(p.btn, 40), btnEn: str(p.btnEn, 40), link: str(p.link, 40) || 'all', color: str(p.color, 20) || 'blue', show: p.show !== false }); if (Array.isArray(p.image)) b.image = p.image[0] || ''; log(d, u, 'حفظ بانر', title); return b.id;
    },
    moveBanner(d, u, p) { need(u, 'store'); const a = d.banners, i = a.findIndex(s => s.id === p.id), j = i + p.by; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; },
    deleteBanner(d, u, p) { need(u, 'store'); d.banners = d.banners.filter(b => b.id !== p.id); log(d, u, 'حذف بانر', p.id); },
    front(d, u, p) { need(u, 'store'); for (const k of ['announce', 'announceEn', 'policy', 'policyEn', 'smartOffers', 'smartBest', 'smartNew', 'smartUnder', 'underPrice', 'about', 'aboutEn', 'footNote', 'footNoteEn', 'instagram', 'facebook', 'tiktok', 'snapchat', 'youtube', 'x', 'telegram', 'linkedin', 'pinterest', 'email', 'bot', 'botName', 'botNameEn', 'botHi', 'botHiEn', 'domain', 'seoTitle', 'seoTitleEn', 'seoDesc', 'seoDescEn', 'keywords', 'keywordsEn']) if (k in p) d.settings[k] = typeof d.settings[k] === 'boolean' ? !!p[k] : typeof d.settings[k] === 'number' ? num(p[k]) : str(p[k], 1500); log(d, u, 'تعديل واجهة المتجر', ''); },
    // remove sample products, sample orders and sample quantities; anything really sold stays
    clearDemo(d, u) {
      if (u.role !== 'owner') fail('FORBIDDEN');
      const gone = d.orders.filter(o => o.demo), nos = new Set(gone.map(o => o.no)), ids = new Set(gone.map(o => o.id)); d.orders = d.orders.filter(o => !o.demo);
      const real = new Set([...d.orders.flatMap(o => o.items.map(i => i.pid)), ...d.purchases.flatMap(b => b.items.map(i => i.pid))]);
      d.payments = d.payments.filter(p => !ids.has(p.order)); d.customers = d.customers.filter(c => d.orders.some(o => o.customerId === c.id));
      d.products.filter(p => p.demo && real.has(p.id)).forEach(p => { p.show = false; p.active = false; });
      const drop = new Set(d.products.filter(p => p.demo && !real.has(p.id)).map(p => p.id)); d.products = d.products.filter(p => !drop.has(p.id));
      d.moves = d.moves.filter(m => !drop.has(m.pid) && !nos.has(m.ref) && !(m.kind === 'opening' && /تجريبي/.test(m.note) && !real.has(m.pid)));
      drop.forEach(k => delete d.stock[k]); d.products.forEach(p => { const s = st(d, p.id); s.on = d.moves.filter(m => m.pid === p.id).reduce((a, m) => a + m.on, 0); });
      log(d, u, 'مسح البيانات التجريبية', '');
    },
    saveProduct(d, u, p) {
      need(u, 'products'); const name = str(p.name, 200); if (!name) fail('NAME');
      let x = p.id ? prod(d, p.id) : null; const isNew = !x;
      const sku = str(p.sku, 40) || (x && x.sku) || 'ED-' + Math.random().toString(36).slice(2, 8).toUpperCase(), barcode = str(p.barcode, 60);
      if (d.products.some(y => y !== x && y.sku === sku)) fail('SKU');
      if (barcode && d.products.some(y => y !== x && y.barcode === barcode)) fail('BARCODE');
      if (p.section && !d.sections.some(s => s.id === p.section)) fail('NOT_FOUND');
      const sell = num(p.sell), discount = num(p.discount); if (discount > sell) fail('DISCOUNT');
      if (isNew) d.products.push(x = { demo: !!p.demo, id: id('x'), ts: now(), images: [], buy: 0, ship: 0, featured: false });
      Object.assign(x, { sku, barcode, name, nameEn: str(p.nameEn, 200), section: p.section || '', brand: str(p.brand, 80), model: str(p.model, 80), group: str(p.group, 80), variant: str(p.variant, 80), desc: str(p.desc, 2000), descEn: str(p.descEn, 2000), features: str(p.features, 3000), featuresEn: str(p.featuresEn, 3000), ...Object.fromEntries(LP.map(k => [k, k in p ? str(p[k], k.startsWith('faq') ? 3000 : 600) : x[k] || ''])), sell, discount, low: p.low === '' || p.low == null ? d.settings.lowStock : int(p.low), active: p.active !== false, show: !!p.show });
      if (can(u, 'cost')) { x.buy = num(p.buy); x.ship = num(p.ship); }
      if (Array.isArray(p.images)) x.images = p.images.slice(0, 6);
      st(d, x.id);
      if (isNew && p.qty) { const q = int(p.qty); if (q) move(d, u, x.id, 'opening', q, 0, x.sku, str(p.qtyNote, 100) || 'رصيد افتتاحي'); }
      log(d, u, isNew ? 'إضافة منتج' : 'تعديل منتج', x.sku, name); return x.id;
    },
    deleteProduct(d, u, p) { need(u, 'products'); const x = prod(d, p.id); if (d.moves.some(m => m.pid === x.id)) fail('HAS_HISTORY'); d.products = d.products.filter(y => y !== x); delete d.stock[x.id]; log(d, u, 'حذف منتج', x.sku); },
    adjust(d, u, p) { need(u, 'stock'); const x = prod(d, p.id), q = int(p.qty), note = str(p.note, 200); if (!note) fail('REASON'); const df = q - st(d, x.id).on; if (df) { move(d, u, x.id, 'adjust', df, 0, x.sku, note); log(d, u, 'تسوية مخزون', x.sku, (q - df) + ' ← ' + q + '، ' + note); } },
    saveSupplier(d, u, p) { need(u, 'parties'); const name = str(p.name, 100); if (!name) fail('NAME'); let s = d.suppliers.find(x => x.id === p.id); if (!s) d.suppliers.push(s = { id: id('v') }); Object.assign(s, { name, phone: phone(p.phone), email: str(p.email, 120), address: str(p.address) }); return s.id; },
    purchase(d, u, p) {
      need(u, 'purchase'); if (!Array.isArray(p.items) || !p.items.length) fail('EMPTY');
      const o = { id: id('b'), no: next(d, 'purchase', 'PUR-'), ts: now(), supplier: p.supplier || '', notes: str(p.notes), items: [], total: 0, paid: 0 };
      p.items.forEach(i => { const x = prod(d, i.pid), q = int(i.qty), c = num(i.cost); if (q < 1) fail('BAD_INPUT'); const have = st(d, x.id).on; x.buy = r2((have * x.buy + q * c) / (have + q)); move(d, u, x.id, 'purchase', q, 0, o.no); o.items.push({ pid: x.id, name: x.name, sku: x.sku, qty: q, cost: c }); o.total = r2(o.total + q * c); });
      o.paid = num(p.paid); if (o.paid > o.total) fail('BAD_INPUT'); d.purchases.push(o); log(d, u, 'فاتورة شراء', o.no, o.total); return o.id;
    },
    payPurchase(d, u, p) { need(u, 'purchase'); const o = d.purchases.find(x => x.id === p.id) || fail('NOT_FOUND'), a = num(p.amount); if (!a || o.paid + a > o.total) fail('BAD_INPUT'); o.paid = r2(o.paid + a); log(d, u, 'دفعة لمورد', o.no, a); },
    sale(d, u, p) {
      need(u, 'sale'); const key = str(p.key, 60), dup = key && d.orders.find(o => o.key === key); if (dup) return dup.id;
      if (!str(p.customer) || !phone(p.phone)) fail('CUSTOMER');
      const discount = num(p.discount); if (discount && !can(u, 'discount')) fail('FORBIDDEN');
      const items = lines(d, p.items, false, can(u, 'price')), t = totals(d, items, discount, num(p.delivery)), method = str(p.method, 20) || 'cod', later = !!p.later;
      if (method === 'credit' && !d.settings.credit) fail('CREDIT');
      const o = Object.assign(base(p, d), t, { channel: 'pos', items, method }); o.customerId = customer(d, p);
      if (later) { each(o, (k, q) => { if (avail(d, k) < q) fail('NO_STOCK'); }); hist(o, u, 'confirmed'); o.status = 'confirmed'; each(o, (k, q) => move(d, u, k, 'reserve', 0, q, o.no)); o.reserved = true; }
      else { hist(o, u, 'completed'); o.status = 'completed'; o.done = o.ts; each(o, (k, q) => move(d, u, k, 'sale', -q, 0, o.no)); o.deducted = true; }
      o.paid = method === 'credit' ? num(p.paid) : later && method === 'cod' ? 0 : t.total; if (o.paid > o.total) fail('BAD_INPUT'); pay(d, u, o, 'in', o.paid, method); invoice(d, o); d.orders.push(o); log(d, u, later ? 'بيع مع توصيل' : 'بيع مباشر', o.no, o.total); return o.id;
    },
    storeOrder(d, _u, p) {
      const s = d.settings, key = str(p.key, 60), dup = key && d.orders.find(o => o.key === key); if (dup) return { no: dup.no, total: dup.total, tok: dup.tok };
      if (!s.storeOpen) fail('CLOSED'); if (!str(p.customer) || phone(p.phone).length < 9 || !str(p.area)) fail('CUSTOMER');
      const method = p.method === 'card' && s.payCard ? 'card' : s.payCod && p.method !== 'card' ? 'cod' : fail('CLOSED'); p = { ...p, emirate: EMS.some(x => x[0] === p.emirate) ? p.emirate : emirateOf(p.area) }; if (!p.emirate) fail('CUSTOMER');
      const items = lines(d, p.items, true, false), o = Object.assign(base(p, d), totals(d, items, 0, fee(d, str(p.emirate, 40))), { channel: 'store', items, method });
      each(o, (k, q) => { if (avail(d, k) < q) fail('NO_STOCK'); }); o.customerId = customer(d, p); hist(o, null, 'new'); o.status = 'new'; invoice(d, o); d.orders.push(o); log(d, null, 'طلب من المتجر', o.no, o.total); return { no: o.no, total: o.total, tok: o.tok };
    },
    status(d, u, p) {
      need(u, 'orders'); if (p.to === 'cancelled') need(u, 'cancel'); if (p.to === 'returned') need(u, 'returns'); const o = ord(d, p.id), note = str(p.note, 200);
      if (!FLOW[o.status].includes(p.to)) fail('FLOW');
      if (['shipped', 'completed'].includes(p.to) && o.channel === 'store' && o.method === 'card' && o.paid < o.total) fail('PAYFIRST');
      if (p.to === 'confirmed' && !o.reserved) { each(o, (k, q) => move(d, u, k, 'reserve', 0, q, o.no)); o.reserved = true; }
      if (p.to === 'completed' && !o.deducted) {
        each(o, (k, q) => move(d, u, k, 'sale', -q, o.reserved ? -q : 0, o.no)); o.reserved = false; o.deducted = true; o.done = now(); invoice(d, o);
        if (o.method === 'cod' && o.paid < o.total) { pay(d, u, o, 'in', r2(o.total - o.paid), 'cod', 'تحصيل عند الاستلام'); o.paid = o.total; }
      }
      if (p.to === 'returned' && !note) fail('REASON');
      if (p.to === 'cancelled' || p.to === 'returned') { // returned here: the customer refused it at the door, so nothing was sold
        if (o.reserved) { each(o, (k, q) => move(d, u, k, 'release', 0, -q, o.no, note)); o.reserved = false; }
        else if (o.deducted) { o.items.forEach(i => i.qty > i.ret && move(d, u, i.pid, 'cancel', i.qty - i.ret, 0, o.no, note)); }
        if (o.invoice) o.invoice.void = true;
        const back = r2(o.paid - refunds(d, o)); if (back > 0) pay(d, u, o, 'out', back, o.method, p.to === 'returned' ? 'استرداد: رفض الاستلام' : 'استرداد بسبب الإلغاء');
      }
      if (['cancelled', 'returned'].includes(p.to)) closeAsk(o); hist(o, u, p.to, note); o.status = p.to; log(d, u, 'حالة الطلب: ' + p.to, o.no, note);
    },
    issue(d, u, p) { need(u, 'orders'); const o = ord(d, p.id); if (o.status === 'cancelled') fail('FLOW'); invoice(d, o); log(d, u, 'إصدار فاتورة', o.no, o.invoice.no); return o.id; },
    payOrder(d, u, p) { need(u, 'orders'); const o = ord(d, p.id), a = num(p.amount); if (['cancelled', 'returned'].includes(o.status) || !a || r2(o.paid + a) > o.total) fail('BAD_INPUT'); o.paid = r2(o.paid + a); pay(d, u, o, 'in', a, str(p.method, 20) || o.method); log(d, u, 'دفعة من عميل', o.no, a); },
    cardOn(d, u, p) { need(u, 'settings'); d.settings.payCard = !!p.on; log(d, u, p.on ? 'تفعيل الدفع بالبطاقة' : 'إيقاف الدفع بالبطاقة', ''); },
    toCod(d, u, p) { if (u) need(u, 'orders'); const o = ord(d, p.id); if (!d.settings.payCod && !u) fail('CLOSED'); if (!payInfo(d, o).due || o.paid) fail('FLOW'); o.method = 'cod'; log(d, u, 'تحويل إلى الدفع عند الاستلام', o.no); },
    // the z operations are for the server only, after Ziina answered
    zIntent(d, u, p) { if (u) fail('FORBIDDEN'); const o = ord(d, p.id); o.zi = o.zi || { ids: [], paid: [], back: [] }; if (!o.zi.ids.includes(p.zid)) o.zi.ids.push(str(p.zid, 100)); },
    zPaid(d, u, p) {
      if (u) fail('FORBIDDEN'); const o = ord(d, p.id), a = num(p.amount); if (!o.zi?.ids.includes(p.zid) || !a) fail('BAD_INPUT'); if (o.zi.paid.some(x => x.id === p.zid)) return false;
      o.zi.paid.push({ id: p.zid, amount: a, ts: now() }); o.paid = r2(o.paid + a); pay(d, null, o, 'in', a, 'card', 'زينة'); if (['cancelled', 'returned'].includes(o.status)) pay(d, null, o, 'out', a, 'card', 'دُفع بعد إلغاء الطلب'); log(d, null, 'دفع بالبطاقة عبر زينة', o.no, a); return true;
    },
    zBack(d, u, p) {
      if (u) fail('FORBIDDEN'); const o = ord(d, p.id), due = zDue(d, o), x = o.zi?.paid.find(x => zLeft(o, x) > 0); if (!due || !x) fail('FLOW'); const b = { rid: p.rid, zid: x.id, amount: Math.min(due, zLeft(o, x)), status: 'pending', ts: now(), by: str(p.by, 80) }; o.zi.back.push(b); log(d, null, 'رد مبلغ عبر زينة', o.no, b.amount); return { ...b, no: o.no };
    },
    zBackSet(d, u, p) { if (u) fail('FORBIDDEN'); const o = ord(d, p.id), b = o.zi?.back.find(x => x.rid === p.rid) || fail('NOT_FOUND'); if (b.status === 'pending' && ['completed', 'failed'].includes(p.status)) b.status = p.status; },
    giveBack(d, u, p) {
      need(u, 'returns'); const o = ord(d, p.id); if (o.status !== 'completed') fail('FLOW');
      const ratio = o.itemsTotal ? (o.itemsTotal - o.discount) / o.itemsTotal : 1, r = { id: id('r'), no: next(d, 'return', 'RET-'), ts: now(), order: o.id, orderNo: o.no, reason: str(p.reason, 200), items: [], value: 0, cost: 0 };
      (p.items || []).forEach(x => { const q = int(x.qty); if (!q) return; const i = o.items.find(y => y.id === x.id) || fail('NOT_FOUND'); if (q > i.qty - i.ret) fail('BAD_INPUT'); i.ret += q; r.value += q * i.price * ratio;
        move(d, u, i.pid, x.damaged ? 'damaged' : 'return', x.damaged ? 0 : q, 0, r.no, r.reason); if (!x.damaged) r.cost += q * i.cost; r.items.push({ name: i.name, qty: q, damaged: !!x.damaged }); });
      if (!r.items.length) fail('EMPTY'); r.value = r2(r.value); r.cost = r2(r.cost); r.refund = Math.max(0, Math.min(r.value, r2(o.paid - refunds(d, o)))); pay(d, u, o, 'out', r.refund, o.method, 'مرتجع ' + r.no); d.returns.push(r); closeAsk(o);
      if (o.items.every(i => i.ret === i.qty)) { hist(o, u, 'returned', r.no); o.status = 'returned'; } log(d, u, 'مرتجع', o.no, r.value); return r.id;
    },
    // the customer asks from the tracking or invoice page. Nothing moves until the shop accepts
    askReturn(d, u, p) {
      if (u) need(u, 'orders'); const o = p.tok ? d.orders.find(x => x.tok === p.tok) : found(d, p.no, p.phone); if (!o) fail('NOT_FOUND'); if (!back(o).can) fail('FLOW'); const reason = str(p.reason, 80), items = []; if (!reason) fail('REASON');
      (Array.isArray(p.items) ? p.items : []).slice(0, 60).forEach((v, n) => { const q = int(v), i = o.items[n]; if (!q) return; if (!i || q > i.qty - i.ret) fail('BAD_INPUT'); items.push({ id: i.id, name: i.name, qty: q }); }); if (!items.length) fail('EMPTY');
      o.ask = { ts: now(), reason, note: str(p.note, 500), items, status: 'open', reply: '' }; log(d, u, 'طلب استرجاع من العميل', o.no, reason); return back(o);
    },
    refuseReturn(d, u, p) { need(u, 'returns'); const o = ord(d, p.id), reply = str(p.reply, 300); if (o.ask?.status !== 'open') fail('FLOW'); if (!reply) fail('REASON'); Object.assign(o.ask, { status: 'no', reply, by: u.name, end: now() }); log(d, u, 'رفض طلب استرجاع', o.no, reply); },
    // only a buyer whose order was delivered can review, once for each product of that order
    review(d, u, p) {
      if (u) fail('FORBIDDEN'); const o = p.tok ? d.orders.find(x => x.tok === p.tok) : found(d, p.no, p.phone); if (!o) fail('NOT_FOUND'); const shop = p.n === 'shop', n = shop ? 0 : int(p.n), i = shop ? { pid: '' } : o.items[n], stars = int(p.stars); if (!i || stars < 1 || stars > 5) fail('BAD_INPUT'); if (shop ? !rateShop(d, o) : !rates(d, o)[n]) fail('FLOW');
      const w = o.customer.split(/\s+/).filter(Boolean); (d.reviews = d.reviews || []).push({ id: id('w'), ts: now(), order: o.id, orderNo: o.no, pid: i.pid, name: w[0] + (w.length > 1 ? ' ' + [...w.at(-1)][0] + '.' : ''), stars, text: str(p.text, 600), show: true, reply: '' }); log(d, null, 'تقييم منتج', o.no, stars + '/5'); return { rate: rates(d, o), rateShop: rateShop(d, o) };
    },
    setReview(d, u, p) { need(u, 'store'); const r = (d.reviews || []).find(x => x.id === p.id) || fail('NOT_FOUND'); if ('show' in p) r.show = !!p.show; if ('reply' in p) r.reply = str(p.reply, 500); log(d, u, 'show' in p ? (r.show ? 'إظهار تقييم' : 'إخفاء تقييم') : 'رد على تقييم', r.orderNo); },
    saveExpense(d, u, p) {
      need(u, 'expenses'); const title = str(p.title, 150), amount = num(p.amount); if (!title || !amount) fail('BAD_INPUT');
      let e = d.expenses.find(x => x.id === p.id); if (e && e.void) fail('FLOW'); if (e) (e.edits = e.edits || []).push({ ts: now(), by: u.name, title: e.title, amount: e.amount, date: e.date }); else d.expenses.push(e = { id: id('e'), ts: now(), by: u.name });
      Object.assign(e, { title, amount, cat: str(p.cat, 60) || 'عام', date: /^\d{4}-\d\d-\d\d$/.test(p.date) ? p.date : day(now()), method: str(p.method, 20), payee: str(p.payee, 100) }); if (p.receipt && p.receipt.length) e.receipt = p.receipt[0]; log(d, u, 'مصروف', title, amount); return e.id;
    },
    voidExpense(d, u, p) { need(u, 'void'); const e = d.expenses.find(x => x.id === p.id) || fail('NOT_FOUND'); if (!str(p.note)) fail('REASON'); e.void = str(p.note, 200); log(d, u, 'إلغاء مصروف', e.title, e.void); },
    settings(d, u, p) { need(u, 'settings'); for (const k of Object.keys(d.settings)) if (k in p && k !== 'payCard') d.settings[k] = typeof d.settings[k] === 'boolean' ? !!p[k] : typeof d.settings[k] === 'number' ? num(p[k]) : str(p[k], 500); log(d, u, 'تعديل الإعدادات', ''); },
    restore(d, u, p) { if (u.role !== 'owner') fail('FORBIDDEN'); const x = p.data; if (!x || !Array.isArray(x.products) || !Array.isArray(x.orders) || !x.stock || !x.settings) fail('FILE'); const keep = d.users, e = empty(); for (const k of Object.keys(d)) delete d[k]; Object.assign(d, e, x, { users: keep, settings: { ...e.settings, ...x.settings } }); log(d, u, 'استعادة نسخة احتياطية', ''); }
  };
  const refunds = (d, o) => d.payments.filter(p => p.order === o.id && p.dir === 'out').reduce((a, p) => a + p.amount, 0);
  function run(db, user, op, p = {}) { if (!Object.hasOwn(ops, op)) fail('NOT_FOUND'); const d = structuredClone(db), out = ops[op](d, user, p); return { db: d, out }; }

  // spreadsheet rows: all are saved together or none is
  function importRows(db, user, rows) {
    if (!Array.isArray(rows) || rows.length > 3000) fail('BAD_INPUT'); const d = structuredClone(db); let add = 0, upd = 0;
    rows.forEach((o, n) => { try { let s = d.sections.find(x => x.name === o.section); if (o.section && !s) { const i = ops.saveSection(d, user, { name: o.section }); s = d.sections.find(x => x.id === i); }
      const e = o.sku && d.products.find(p => p.sku === o.sku), val = (k, f) => k in o && o[k] !== '' ? o[k] : e ? e[f] : '';
      ops.saveProduct(d, user, { ...(e || { show: false }), name: o.name, nameEn: val('name_en', 'nameEn'), sku: o.sku, section: s ? s.id : e ? e.section : '', brand: val('brand', 'brand'), model: val('model', 'model'), barcode: val('barcode', 'barcode'), buy: val('buy', 'buy'), ship: val('ship', 'ship'), sell: val('sell', 'sell'), discount: 'discount' in o ? o.discount : e ? e.discount : '', qty: e ? undefined : o.qty }); e ? upd++ : add++;
    } catch (x) { fail('ROW:' + (n + 2) + ':' + x.message); } }); return { db: d, out: { add, upd } };
  }

  const sold = d => { const t = {}; d.orders.filter(o => o.status === 'completed').forEach(o => o.items.forEach(i => t[i.pid] = (t[i.pid] || 0) + i.qty - i.ret)); return t; };
  // public view for visitors: no cost, no supplier, no exact stock, no sales figures
  function catalog(d) {
    const t = sold(d), live = d.products.filter(p => isLive(d, p)), rank = live.filter(p => t[p.id] > 0).sort((a, b) => t[b.id] - t[a.id]).slice(0, 12).map(p => p.id);
    const products = live.map(p => ({ id: p.id, section: p.section, up: (d.sections.find(x => x.id === p.section) || {}).parent || '', fresh: 0, sku: p.sku, name: p.name, nameEn: p.nameEn, brand: p.brand, model: p.model, group: p.group, variant: p.variant, desc: p.desc, descEn: p.descEn, features: p.features, featuresEn: p.featuresEn, images: p.images, featured: p.featured, ...Object.fromEntries(LP.map(k => [k, p[k] || ''])), ts: p.ts, price: price(p), old: p.discount > 0 ? p.sell : 0, best: rank.indexOf(p.id) + 1, max: Math.min(10, Math.max(0, avail(d, p.id))) }));
    const S = d.settings, sections = d.sections.filter(s => s.show).map(s => ({ ...s, count: products.filter(p => p.section === s.id || p.up === s.id).length }));
    [...products].sort((a, b) => b.ts - a.ts).slice(0, 12).forEach((p, i) => { p.fresh = i + 1; }); products.forEach(p => { p.under = p.price <= S.underPrice; });
    if (S.smartOffers) sections.push({ id: 'offers', name: 'خصومات', nameEn: 'Offers', color: 'red', smart: true, count: products.filter(p => p.old).length });
    if (S.smartBest) sections.push({ id: 'best', name: 'الأكثر مبيعاً', nameEn: 'Best sellers', color: 'orange', smart: true, count: rank.length });
    if (S.smartNew) sections.push({ id: 'new', name: 'وصل حديثاً', nameEn: 'New arrivals', color: 'blue', smart: true, count: Math.min(12, products.length) });
    if (S.smartUnder) sections.push({ id: 'under', name: 'أقل من ' + S.underPrice + ' درهم', nameEn: 'Under ' + S.underPrice + ' AED', color: 'green', smart: true, count: products.filter(p => p.under).length });
    return { products, sections, banners: d.banners.filter(b => b.show), pages: d.pages.filter(p => p.show) };
  }
  const inSection = (p, k) => !k || k === 'all' || (k === 'offers' ? !!p.old : k === 'best' ? !!p.best : k === 'new' ? !!p.fresh : k === 'under' ? !!p.under : p.section === k || p.up === k);
  // store traffic, kept apart from business data. No names, phones or addresses are recorded.
  function hit(t, e) {
    t = t && t.days ? t : { days: {}, live: {} }; const ts = now(), k = day(ts), x = t.days[k] = t.days[k] || { views: 0, visits: 0, fresh: 0, cart: 0, checkout: 0, orders: 0, pages: {}, products: {}, src: {}, dev: {}, hours: {}, search: {}, ask: {}, camp: {} }, add = (o, n) => { if (n && (n in o || Object.keys(o).length < 200)) o[n] = (o[n] || 0) + 1; };
    for (const s in t.live) if (ts - t.live[s] > 3e5) delete t.live[s]; if (e.sid) t.live[e.sid] = ts;
    if (e.visit) { x.visits++; if (e.fresh) x.fresh++; add(x.src, str(e.src, 40)); if (e.camp) add(x.camp = x.camp || {}, str(e.camp, 60)); add(x.dev, str(e.dev, 20)); add(x.hours, new Date(ts + 4 * 3600e3).getUTCHours()); }
    if (e.type === 'view') { x.views++; add(x.pages, str(e.page, 80)); if (e.pid) add(x.products, e.pid); } else if (e.type === 'ask') add(x.ask = x.ask || {}, str(e.q, 90).replace(/\d{5,}/g, '…')); else if (e.type === 'search') add(x.search, str(e.q, 40).toLowerCase()); else if (['cart', 'checkout', 'orders'].includes(e.type)) x[e.type]++;
    return t;
  }
  function traffic(t, from, to) {
    const r = { views: 0, visits: 0, fresh: 0, cart: 0, checkout: 0, orders: 0, pages: {}, products: {}, src: {}, dev: {}, hours: {}, search: {}, ask: {}, camp: {}, days: {}, live: 0, rate: 0 }; if (!t || !t.days) return r;
    for (const [k, x] of Object.entries(t.days)) if (k >= from && k <= to) { r.days[k] = { a: x.visits, b: x.views }; for (const f in x) if (typeof x[f] === 'number') r[f] += x[f]; else for (const n in x[f]) r[f][n] = (r[f][n] || 0) + x[f][n]; }
    r.live = Object.values(t.live || {}).filter(v => now() - v < 3e5).length; r.rate = r.visits ? Math.round(r.orders / r.visits * 1000) / 10 : 0; return r;
  }
  const found = (d, no, ph) => { const o = d.orders.find(x => x.no === String(no).trim().toUpperCase()), a = phone(ph); return o && a.length >= 9 && a.slice(-9) === o.phone.slice(-9) ? o : null; };
  const payInfo = (d, o) => { const card = o.method === 'card' && o.channel === 'store', open = card && !['cancelled', 'returned'].includes(o.status); return { card, due: open ? Math.max(0, r2(o.total - o.paid)) : 0, paid: card && o.paid >= o.total, cod: open && !o.paid && !!d.settings.payCod }; };
  const zLeft = (o, x) => r2(x.amount - o.zi.back.filter(b => b.zid === x.id && b.status !== 'failed').reduce((a, b) => a + b.amount, 0));
  // money the books say went back to the customer but Ziina has not been told to return yet
  const zDue = (d, o) => !o.zi?.paid.length ? 0 : Math.max(0, r2(Math.min(o.zi.paid.reduce((a, x) => a + x.amount, 0), refunds(d, o) + Math.max(0, o.paid - o.total)) - o.zi.back.filter(b => b.status !== 'failed').reduce((a, b) => a + b.amount, 0)));
  const rates = (d, o) => o.items.map(i => !!o.done && o.status !== 'cancelled' && !(d.reviews || []).some(r => r.order === o.id && r.pid === i.pid));
  // the shop itself is reviewed once by each customer, whatever the number of orders
  const rateShop = (d, o) => !!o.done && o.status !== 'cancelled' && !(d.reviews || []).some(r => !r.pid && d.orders.some(x => x.id === r.order && x.customerId === o.customerId));
  // what the customer may know about a return: can one be asked for, and the answer to the last request
  const back = o => ({ can: ['shipped', 'completed'].includes(o.status) && o.items.some(i => i.qty > i.ret) && !['open', 'no'].includes(o.ask?.status), ask: o.ask ? { status: o.ask.status, ts: o.ask.ts, reply: o.ask.reply } : null });
  function track(d, no, ph) { const o = found(d, no, ph); return o ? { pay: payInfo(d, o), back: back(o), rate: rates(d, o), rateShop: rateShop(d, o), no: o.no, status: o.status, total: o.total, ts: o.ts, history: o.history.map(h => ({ to: h.to, ts: h.ts })), items: o.items.map(i => ({ name: i.name, nameEn: i.nameEn, qty: i.qty, ret: i.ret })) } : null; }
  function report(d, from, to) {
    const inR = x => x >= from && x <= to, sold = d.orders.filter(o => ['completed', 'returned'].includes(o.status) && o.done), S = sold.filter(o => inR(day(o.done))), live = new Set(sold.map(o => o.id));
    const R = d.returns.filter(r => live.has(r.order) && inR(day(r.ts))), E = d.expenses.filter(e => !e.void && inR(e.date)), add = (a, f) => r2(a.reduce((x, y) => x + f(y), 0));
    const gross = add(S, o => o.itemsTotal - o.discount), returned = add(R, r => r.value), cogs = r2(add(S, o => o.items.reduce((a, i) => a + i.qty * i.cost, 0)) - add(R, r => r.cost)), expenses = add(E, e => e.amount), sales = r2(gross - returned);
    const days = {}; const dd = k => days[k] = days[k] || { sales: 0, profit: 0 };
    S.forEach(o => { const x = dd(day(o.done)), v = o.itemsTotal - o.discount; x.sales += v; x.profit += v - o.items.reduce((a, i) => a + i.qty * i.cost, 0); }); R.forEach(r => { const x = dd(day(r.ts)); x.sales -= r.value; x.profit -= r.value - r.cost; }); E.forEach(e => { dd(e.date).profit -= e.amount; });
    const top = {}; S.forEach(o => o.items.forEach(i => { const t = top[i.pid] = top[i.pid] || { pid: i.pid, name: i.name, qty: 0, value: 0 }; t.qty += i.qty - i.ret; t.value += (i.qty - i.ret) * i.price; }));
    const cats = {}; E.forEach(e => cats[e.cat] = r2((cats[e.cat] || 0) + e.amount));
    const P = d.purchases.filter(p => inR(day(p.ts))), act = d.products.filter(p => p.active);
    return { gross, returned, sales, cogs, grossProfit: r2(sales - cogs), expenses, net: r2(sales - cogs - expenses), delivery: add(S, o => o.delivery), tax: add(S, o => o.tax), discounts: add(S, o => o.discount), count: S.length, days, cats,
      top: Object.values(top).filter(t => t.qty > 0).sort((a, b) => b.qty - a.qty), purchases: add(P, p => p.total), due: add(d.purchases, p => p.total - p.paid), owed: add(d.orders.filter(o => o.status === 'completed'), o => Math.max(0, o.total - o.paid)),
      status: d.orders.filter(o => inR(day(o.ts))).reduce((m, o) => (m[o.status] = (m[o.status] || 0) + 1, m), {}), stockValue: add(d.products, p => (d.stock[p.id]?.on || 0) * cost(p)), out: act.filter(p => avail(d, p.id) <= 0), low: act.filter(p => avail(d, p.id) > 0 && avail(d, p.id) <= p.low), idle: act.filter(p => (d.stock[p.id]?.on || 0) > 0 && !top[p.id]), noCost: act.filter(p => !cost(p)) };
  }
  return { emirateOf, ALL, preset, fee, BLOCKS, setNow, hit, traffic, inSection, empty, run, noLink, links, importRows, can, FLOW, catalog, track, back, rates, rateShop, payInfo, zDue, found, report, avail, price, cost, day, payState, r2, isLive };
})();
if (typeof module !== 'undefined') module.exports = ED;
