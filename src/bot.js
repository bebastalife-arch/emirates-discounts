/* store assistant: answers from the shop's own data and the owner's saved answers. It never guesses: unknown questions go to the owner. */
const BOT=(()=>{
const NM=new Map();const norm=s=>{let r=NM.get(s);if(r===undefined){if(NM.size>9000)NM.clear();NM.set(s,r=norm0(s))}return r};const norm0=s=>String(s||'').toLowerCase().replace(/[\u064b-\u0652\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/[؟?!.,،:;()«»"']/g,' ').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\s+/g,' ').trim();
const words=s=>norm(s).split(' ').map(w=>w.replace(/^(وال|بال|لل|ال)(?=.{3})/,'')).filter(w=>w.length>1);
const STOP=new Set(words('عندكم عندك في من على عن هل ما كم سعر بكم ابي ابغى اريد عايز بدي لو سمحت فيه متوفر موجود يوجد هذا هذه شو ايش price of the a an is do you have any for how much i want need in stock available please show me جهاز اجهزه منتج منتجات شي شيء حاجه something product products device item gift هديه'));
const has=(t,...k)=>k.some(x=>(' '+t+' ').includes(norm(x)));
function reply(q,x){ // x: {C, s, qa, fees, en, money}
 const t=norm(q),L=(a,e)=>x.en?e:a,s=x.s,m=x.money,C=x.C;
 const own=x.qa.find(a=>a.keys.split(/[,،\n]/).some(k=>k.trim()&&has(t,k.trim())));if(own)return {text:x.en&&own.aEn||own.a};
 if(/ed ?-? ?\d{3,}/.test(t)||has(t,'تتبع','وين طلبي','اين طلبي','فين طلبي','حاله طلب','رقم طلب','track','my order','where is'))return {text:L('اكتب رقم الطلب ورقم هاتفك في صفحة التتبع وستظهر حالته.','Enter your order number and phone on the tracking page to see its status.'),go:'track',btn:L('تتبع الطلب','Track order')};
 if(has(t,'توصيل','شحن للامارات','يوصل','توصلون','deliver','shipping')&&!has(t,'شاحن'))return {text:s.feeByEmirate&&Object.keys(x.fees).length?L('نوصل لجميع الإمارات. الرسوم: ','We deliver to every emirate. Fees: ')+EM.map((e,i)=>L(e,EMEN[i])+' '+m(x.fees[e]??s.delivery)).join(L('، ',', ')):L('نوصل لجميع الإمارات، ورسوم التوصيل ','We deliver to every emirate. The fee is ')+m(s.delivery)+'.'};
 if(has(t,'دفع','كاش','تحويل','بطاق','تقسيط','pay','cash','card'))return {text:L('طرق الدفع المتاحة: ','You can pay by: ')+([s.payCod&&L('الدفع عند الاستلام','cash on delivery'),s.payCard&&L('البطاقة','card')].filter(Boolean).join(L(' أو ',' or '))||L('راسلنا على واتساب','message us on WhatsApp'))+'.'};
 if(has(t,'استرجاع','ارجاع','استبدال','رجع','return','refund','exchange'))return s.policy?{text:(x.en&&s.policyEn||s.policy).slice(0,400),go:'policy',btn:L('السياسة كاملة','Full policy')}:{ask:1,wa:1,text:L('سياسة الاسترجاع يوضحها لك فريقنا مباشرة.','Our team will explain the return policy to you directly.')};
 if(has(t,'واتساب','رقمكم','اتصل','تواصل','موظف','whatsapp','contact','call','human'))return {wa:1,text:L('تواصل معنا مباشرة على واتساب.','Talk to us directly on WhatsApp.')};
 if(has(t,'كيف اطلب','طريقه الطلب','كيف اشتري','how to order','how do i order'))return {text:L('افتح المنتج واضغط «اطلب الآن»، ثم اكتب اسمك ورقمك ومنطقتك. لا تحتاج حساباً.','Open a product, press “Order now”, then enter your name, phone and area. No account needed.')};
 const cap=t.match(/(?:اقل من|تحت|حدود|ارخص من|under|below|less than) ?(\d+)/),live=C.products.filter(p=>p.max);
 if(has(t,'خصم','خصومات','عروض','تخفيض','offer','discount','sale')&&!cap)return {text:L('هذه منتجات عليها خصم الآن:','These are discounted right now:'),products:live.filter(p=>p.old).slice(0,3),go:'c/offers',btn:L('كل الخصومات','All offers')};
 if(has(t,'الاكثر مبيع','افضل','تنصح','best','popular','recommend'))return {text:L('الأكثر طلباً عندنا:','Our most ordered:'),products:C.products.filter(p=>p.best).sort((a,b)=>a.best-b.best).slice(0,3)};
 const W=words(q).filter(w=>!STOP.has(w)&&!/^\d+$/.test(w)&&!['اقل','تحت','حدود','ارخص','درهم','under','below','less','than','aed'].includes(w));
 const score=p=>{const n=norm([p.name,p.nameEn,p.brand,p.model].join(' ')),f=norm([p.features,p.featuresEn,p.desc,p.descEn,(C.sections.find(z=>z.id===p.section)||{}).name].join(' '));return W.reduce((a,w)=>a+(n.includes(w)?3:f.includes(w)?1:0),0)};
 let P=C.products.map(p=>[score(p),p]);if(W.length&&(!cap||P.some(z=>z[0]>0)))P=P.filter(z=>z[0]>0);if(cap)P=P.filter(z=>z[1].price<=+cap[1]);P=P.sort((a,b)=>b[0]-a[0]||a[1].price-b[1].price).map(z=>z[1]);
 if((W.length||cap)&&P.length){const top=W.length&&!cap?P.filter(p=>score(p)>=score(P[0])*.6):P;return {text:top.length===1?(top[0].max?L('نعم، متوفر:','Yes, it is available:'):L('هذا المنتج نفد حالياً:','This one is out of stock right now:')):L('وجدت لك:','Here is what I found:'),products:top.slice(0,3)}}
 if(has(t,'السلام','مرحبا','هلا','اهلا','صباح','مساء','hello','hi ','hey'))return {text:L('أهلاً بك. اسألني عن منتج أو التوصيل أو الدفع أو طلبك.','Hello. Ask me about a product, delivery, payment or your order.')};
 if(has(t,'شكر','thank'))return {text:L('العفو، بالخدمة.','You are welcome.')};
 return {ask:1,wa:1,text:L('لا أملك إجابة مؤكدة على هذا. راسل فريقنا على واتساب، وسيصل سؤالك للمتجر أيضاً.','I do not have a confirmed answer to that. Message our team on WhatsApp; the shop will also see your question.')};
}
return {reply,norm}})();
if(typeof module!=='undefined')module.exports=BOT;
