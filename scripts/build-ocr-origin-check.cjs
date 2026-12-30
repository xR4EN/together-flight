// Browser regression fixture: an isolated opaque origin creates blob:null.
// Denying nested script imports models the reported file-worker restriction.
// Uses only bundled code and a synthetic, neutral board; no user images/data.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const label = process.argv[2] === 'before' ? 'before' : 'after';
const runtime = label === 'before' ? 'artifacts/ocr-runtime-before-fix.js' : 'ocr-runtime.js';
const escapeScript = text => text.replace(/<\/script/gi, '<\\/script');
const fixture = `
window.addEventListener('message', event => {
if(event.source !== parent || event.data?.type !== 'flight-test-assets') return;
window.FlightOCRAssets = event.data.assets;
const send = value => parent.postMessage({type:'flight-ocr-origin-check', ...value}, '*');
const blobURLs = [];
const makeURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = blob => {
  if (blob.type === 'application/javascript') blob = new Blob([
    "self.importScripts = () => { throw new Error('Regression guard: nested worker script imports are unavailable'); };\\n",
    blob
  ], {type:blob.type});
  const url = makeURL(blob); blobURLs.push(url.split('/')[0]); return url;
};
const canvas = document.getElementById('fixture');
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 900, 900);
const special = {0:'开始游戏',5:'前进3格并执行',12:'停止一轮',24:'回到原点',48:'终点'};
FlightGame.PATH.forEach(({x,y},i) => {
  ctx.strokeStyle = '#444'; ctx.lineWidth = 2; ctx.strokeRect(x*100, y*100, 100, 100);
  ctx.fillStyle = '#111'; ctx.font = '18px "PingFang SC", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(special[i] || '一起散步', x*100+50, y*100+50, 92);
});
send({stage:'starting', origin:window.origin});
const started = performance.now();
FlightOCR.recognize(canvas,[{x:0,y:0,width:900,height:900}], {
  onProgress: p => { if(p.completed % 7 === 0) send({stage:p.stage,completed:p.completed,total:p.total}); }
}).then(result => {
  const records=result[0];
  send({stage:'passed', origin:window.origin, blobOrigins:blobURLs, count:records.length,
    populated:records.filter(x=>x.text).length, first:records[0].text, last:records[48].text,
    elapsedMs:Math.round(performance.now()-started)});
}).catch(error=>send({stage:'failed',origin:window.origin,blobOrigins:blobURLs,error:error.message}));
}, {once:true});
`;
const child = `<!doctype html><meta charset="utf-8"><canvas id="fixture" width="900" height="900"></canvas>
${['engine.js','image-import-core.js',runtime].map(file=>`<script>${escapeScript(read(file))}</script>`).join('\n')}
<script>${escapeScript(fixture)}</script>`;
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>OCR 本地来源兼容回归 · ${label}</title>
<body><h1>OCR 本地来源兼容回归 · ${label}</h1><p>使用合成的 49 格棋盘，检查空来源 Worker，并模拟禁止二次脚本加载。不会读取已有游戏数据。</p>
<button id="run">运行空来源识别测试</button><pre id="status">尚未开始</pre>
<iframe id="isolated" sandbox="allow-scripts" title="隔离测试画布" width="500" height="220"></iframe>
<script src="${label === 'before' ? 'tesseract-comparison/assets.js' : '../vendor/ocr-assets.js'}"></script>
<script type="application/json" id="fixture-html">${escapeScript(JSON.stringify(child))}</script>
<script>
const frame=document.getElementById('isolated'), status=document.getElementById('status');
frame.onload=()=>frame.contentWindow.postMessage({type:'flight-test-assets',assets:window.FlightOCRAssets}, '*');
document.getElementById('run').onclick=()=>{status.textContent='启动中';frame.srcdoc=JSON.parse(document.getElementById('fixture-html').textContent);};
window.addEventListener('message',event=>{if(event.source===frame.contentWindow && event.data?.type==='flight-ocr-origin-check') status.textContent=JSON.stringify(event.data,null,2);});
</script></body></html>`;
fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
const out = path.join(root,'artifacts',`ocr-null-origin-${label}.html`);
fs.writeFileSync(out,page);
console.log(`Built ${out}`);
