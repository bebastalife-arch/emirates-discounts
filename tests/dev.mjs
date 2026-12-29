/* local server with the same routing as vercel.json: DATABASE_URL=... SETUP_CODE=... node tests/dev.mjs */
import http from 'node:http';import fs from 'node:fs';import handler from '../api/index.mjs';
const T = { html: 'text/html; charset=utf-8', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', woff2: 'font/woff2' };
export const serve = port => new Promise(ok => { const s = http.createServer((q, r) => { const p = q.url.split('?')[0]; if (p.startsWith('/api')) return handler(q, r); if (['/sitemap.xml', '/robots.txt', '/feed.xml'].includes(p)) { q.url = '/api/index?__p=' + p.slice(1).split('.')[0] + '&' + (q.url.split('?')[1] || ''); return handler(q, r); }
  if (/facebookexternalhit|^WhatsApp\//.test(q.headers['user-agent'] || '')) { q.url = '/api/index?__p=card&path=' + encodeURIComponent(p.slice(1)); return handler(q, r); }
  let f = 'public' + p; if (p.includes('..') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { if (/^\/(img|thumb|media|fonts)\//.test(p)) { r.statusCode = 404; return r.end(); } f = q.headers.host.startsWith('admin.') ? 'public/panel.html' : 'public/shop.html'; } r.setHeader('Content-Type', T[f.split('.').pop()] || 'application/octet-stream'); fs.createReadStream(f).pipe(r); }).listen(port, () => ok(s)); });
if (process.argv[1].endsWith('dev.mjs')) { await serve(3100); console.log('http://localhost:3100 and http://admin.localhost:3100'); }
