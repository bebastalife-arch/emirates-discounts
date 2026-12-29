const ED=require('../src/engine.js');let D=ED.empty();const U={name:'المالك',role:'owner'},S={name:'موظف',role:'staff'};let n=0,bad=0;
const ok=(c,m)=>{n++;if(!c){bad++;console.log('FAIL',m)}};const go=(op,p,u=U)=>{const r=ED.run(D,u,op,p);D=r.db;return r.out};
const err=(op,p,u=U)=>{const b=JSON.stringify(D);try{go(op,p,u);return 'none'}catch(e){return JSON.stringify(D)===b?e.message:'CHANGED'}};
const T=ED.day(Date.now()),rep=()=>ED.report(D,T,T),q=i=>D.stock[i].on;
const s=go('saveSection',{name:'قسم'}),a=go('saveProduct',{name:'أ',section:s,sell:100,buy:50,ship:10,qty:10,show:true}),b=go('saveProduct',{name:'ب',section:s,sell:250,discount:200,buy:120,show:false});
ok(ED.catalog(D).products.length===1,'only published'); go('publish',{id:b,show:true}); ok(ED.catalog(D).products.length===2,'publish');
ok(!JSON.stringify(ED.catalog(D)).match(/"buy"|"cost"|"ship"/),'no cost leak');
go('purchase',{items:[{pid:b,qty:5,cost:120}],paid:100}); ok(q(b)===5&&rep().due===500,'purchase');
const o=go('sale',{key:'k',customer:'ع',phone:'0500000001',items:[{pid:a,qty:3},{pid:b,qty:2}],delivery:25}); ok(q(a)===7&&q(b)===3,'deduct');
go('sale',{key:'k',customer:'ع',phone:'0500000001',items:[{pid:a,qty:3}]}); ok(D.orders.length===1&&q(a)===7,'idempotent');
let r=rep(); ok(r.sales===700&&r.cogs===420&&r.net===280&&r.delivery===25,'profit excl delivery');
ok(err('sale',{customer:'x',phone:'1',items:[{pid:b,qty:1},{pid:a,qty:8}]})==='NO_STOCK','oversell atomic');
const so={customer:'ز',phone:'0501111111',emirate:'دبي',area:'البرشاء',items:[{pid:a,qty:2,price:1}]};
let w=go('storeOrder',so,null); let O=D.orders.at(-1); ok(O.itemsTotal===200,'server price'); go('status',{id:O.id,to:'confirmed'}); ok(D.stock[a].res===2&&q(a)===7,'reserve');
ok(err('sale',{customer:'x',phone:'1',items:[{pid:a,qty:6}]})==='NO_STOCK','reserved protected'); go('status',{id:O.id,to:'cancelled'}); ok(D.stock[a].res===0&&q(a)===7,'release');
w=go('storeOrder',so,null); O=D.orders.at(-1); for(const t of ['confirmed','preparing','ready','shipped'])go('status',{id:O.id,to:t}); ok(rep().sales===700,'not sale before complete'); go('status',{id:O.id,to:'completed'}); ok(q(a)===5&&D.stock[a].res===0&&err('status',{id:O.id,to:'completed'})==='FLOW','deduct once'); ok(D.orders.at(-1).invoice.no==='INV-000002','invoice seq');
ok(ED.track(D,w.no,'0501111111').status==='completed'&&!ED.track(D,w.no,'0502222222'),'track');
const x=()=>D.orders.find(z=>z.id===o); go('giveBack',{id:o,items:[{id:x().items[1].id,qty:1}]}); ok(q(b)===4&&rep().sales===700,'return'); go('giveBack',{id:o,items:[{id:x().items[1].id,qty:1,damaged:true}]}); ok(q(b)===4,'damaged not restocked'); ok(err('giveBack',{id:o,items:[{id:x().items[1].id,qty:1}]})==='BAD_INPUT','over return');
go('status',{id:o,to:'cancelled'}); r=rep(); ok(q(a)===8&&q(b)===4&&r.sales===200&&r.cogs===120&&x().invoice.void,'cancel reversal '+[q(a),q(b),r.sales,r.cogs]);
go('saveExpense',{title:'إعلان',amount:30}); ok(rep().net===50,'expense'); const e=D.expenses[0].id; go('saveExpense',{id:e,title:'إعلان',amount:40}); ok(D.expenses[0].edits.length===1,'edit log'); go('voidExpense',{id:e,note:'خطأ'}); ok(rep().net===80&&D.expenses.length===1,'void');
for(const [op,p] of [['saveProduct',{name:'x'}],['adjust',{id:a,qty:1,note:'x'}],['status',{id:O.id,to:'cancelled'}],['voidExpense',{id:e,note:'x'}],['settings',{}],['publish',{id:a}],['sale',{customer:'x',phone:'1',items:[{pid:a,qty:1,price:1}]}],['sale',{customer:'x',phone:'1',discount:5,items:[{pid:a,qty:1}]}]])ok(err(op,p,S)==='FORBIDDEN','staff '+op);
ok(err('deleteProduct',{id:a})==='HAS_HISTORY','history');ok(err('adjust',{id:a,qty:1,note:''})==='REASON','reason');
go('settings',{tax:true});const t=go('sale',{customer:'x',phone:'1',items:[{pid:a,qty:1}]});ok(D.orders.at(-1).total===105,'tax');
for(const p of D.products){const m=D.moves.filter(m=>m.pid===p.id);ok(m.reduce((s,m)=>s+m.on,0)===q(p.id),'ledger '+p.name)}
{const keep=go('saveProduct',{name:'حقيقي',section:s,sell:10,qty:5,show:true,qtyNote:'كمية تجريبية'}),dm=go('saveProduct',{name:'عينة',section:s,sell:10,qty:5,show:true,demo:true}),dm2=go('saveProduct',{name:'عينة بيعت',section:s,sell:10,qty:5,show:true,demo:true});
go('settings',{tax:false});go('sale',{demo:true,customer:'x',phone:'1',items:[{pid:keep,qty:2},{pid:dm,qty:1}]});go('sale',{customer:'x',phone:'1',items:[{pid:dm2,qty:1}]});
const C=ED.catalog(D);ok(C.sections.some(x=>x.id==='best'&&x.count)&&C.sections.some(x=>x.id==='offers'),'smart sections');ok(C.products.filter(p=>ED.inSection(p,'offers')).every(p=>p.old>p.price),'offers only discounted');ok(err('clearDemo',{},S)==='FORBIDDEN','demo perm');
const before=D.orders.filter(o=>!o.demo).length;go('clearDemo',{});ok(!D.products.some(p=>p.id===dm)&&D.products.find(p=>p.id===dm2).active===false&&D.orders.length===before&&q(keep)===0&&q(dm2)===4,'clear demo');
let t=ED.hit(null,{type:'view',visit:1,fresh:1,sid:'a',src:'مباشر',dev:'هاتف',page:'الرئيسية'});t=ED.hit(t,{type:'view',sid:'a',page:'x',pid:dm2});t=ED.hit(t,{type:'orders',sid:'a'});const r=ED.traffic(t,T,T);ok(r.visits===1&&r.views===2&&r.rate===100&&r.live===1,'traffic');
go('saveBanner',{title:'ب',link:'offers'});ok(ED.catalog(D).banners.length===1&&err('saveBanner',{title:'x'},S)==='FORBIDDEN','banner')}
{ok(err('setup',{name:'x',email:'bad',hash:'h',salt:'s'},null)==='EMAIL','email check');go('setup',{name:'المالك',email:'Own@x.com',hash:'h',salt:'s'},null);ok(err('setup',{name:'x',email:'a@b.co',hash:'h',salt:'s'},null)==='FORBIDDEN','setup once');
const uid=go('saveUser',{name:'س',email:'s@x.com',role:'staff',perms:['orders','hack'],hash:'h',salt:'s'}),su=D.users.find(x=>x.id===uid);ok(su.perms.join()==='orders'&&ED.can(su,'orders')&&!ED.can(su,'sale'),'custom perms');ok(err('saveUser',{name:'z',email:'s@x.com',hash:'h',salt:'s'})==='EMAIL_USED','unique');ok(err('saveUser',{name:'z',email:'q@x.com',hash:'h',salt:'s'},su)==='FORBIDDEN'&&err('sale',{},su)==='FORBIDDEN','limited user');
const ow=D.users[0];ok(err('saveUser',{...ow,role:'staff',perms:[]})==='LAST_OWNER','last owner');ok(!JSON.stringify(ED.catalog(D)).includes('"hash"'),'no user leak');
const pg=go('savePage',{title:'صفحة'}),bk=go('saveBlock',{page:pg,type:'text',data:{title:'أ',id:'zz'}});ok(D.pages[0].blocks[0].id===bk,'block');go('copyBlock',{page:pg,id:bk});go('moveBlock',{page:pg,id:bk,by:1});ok(D.pages[0].blocks[1].id===bk&&err('saveBlock',{page:pg,type:'evil',data:{}})==='BAD_INPUT','blocks');ok(err('theme',{color:'red;x'})==='BAD_INPUT','theme safe');
go('fees',{on:true,fees:{'دبي':15}});ok(ED.fee(D,'دبي')===15&&ED.fee(D,'عجمان')===25,'fees')}
ok(ED.emirateOf('الشارقه المجاز')==='الشارقة'&&ED.emirateOf('Dubai Marina')==='دبي'&&ED.emirateOf('أبو ظبي')==='أبوظبي'&&ED.emirateOf('الكرامة')==='','emirate from area');ok(err('storeOrder',{customer:'x',phone:'0501234567',items:[{pid:a,qty:1}]},null)==='CUSTOMER','area required');
console.log(n-bad+'/'+n+' passed');
