#!/usr/bin/env node
// Builds a stand-alone preview of the panel with a stand-in `space`, for looking at it in a browser.
//   node test/preview.mjs <report.json|none> <out.html> [bound|unbound] [zh|en] [light|dark]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [reportFile, out, bound = 'bound', lang = '', scheme = ''] = process.argv.slice(2);
const report = reportFile && reportFile !== 'none' ? fs.readFileSync(reportFile, 'utf8') : 'null';
const mock = `<script>
(function(){ ${lang ? `Object.defineProperty(navigator,'language',{get:function(){return '${lang}';}});` : ''} var store={report:${report.replace(/</g, '\\u003c')}}; var sent=[], watchers=[];
window.__sent=sent;
window.__pushReport=function(r){return window.space.storage.set('report',r);};
window.space={ storage:{ get:function(k){return Promise.resolve(store[k]==null?null:store[k]);}, set:function(k,v){store[k]=v;watchers.forEach(function(cb){cb();});return Promise.resolve();}, watch:function(cb){watchers.push(cb);} },
  session:{ bound:function(){return ${bound === 'bound'};}, send:function(id,sel){sent.push({id:id,sel:sel});return Promise.resolve({});} },
  ui:{ toast:function(t){var d=document.createElement('div');d.id='toast';d.textContent=t;d.style.cssText='position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#222;color:#fff;padding:6px 12px;border-radius:8px;font-size:12px;z-index:9';document.body.appendChild(d);setTimeout(function(){d.remove();},2500);}, status:function(a,b){window.__status=[a,b];}, fillComposer:function(t){window.__filled=t;return Promise.resolve();} } };
})();
</script>`;
const icon = fs.readFileSync(path.join(root, 'pro.mira/assets/icon.png')).toString('base64');
const html = fs.readFileSync(path.join(root, 'pro.mira/ui/panel.html'), 'utf8').replace('../assets/icon.png', 'data:image/png;base64,' + icon).replace('<script>', mock + '\n<script>').replace('</style>', (scheme ? `:root{color-scheme:${scheme}}` : '') + '</style>');
fs.writeFileSync(out, html);
console.log(out);
