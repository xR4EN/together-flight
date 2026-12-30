const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const scripts = ['engine.js', 'image-import-core.js', 'ocr-runtime.js', 'image-import-ui.js', 'app.js'];
const safeScript = (text) => text.replace(/<\/script/gi, '<\\/script');
let html = read('index.html')
  .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${read('styles.css')}\n</style>`)
  .replace('href="favicon.svg"', `href="data:image/svg+xml;base64,${Buffer.from(read('favicon.svg')).toString('base64')}"`);
for (const file of scripts) html = html.replace(`<script src="${file}" defer></script>`, '');
const assets = read('vendor/ocr-assets.js').trim().replace(/^window\.FlightOCRAssets = /, '').replace(/;$/, '');
html = html.replace('</body>', () => `<script type="application/json" id="flight-ocr-assets">${safeScript(assets)}</script>\n${scripts.map((file) => `<script>\n${safeScript(read(file))}\n</script>`).join('\n')}\n</body>`);
const output = path.join(root, '一起飞行.html');
fs.writeFileSync(output, html);
console.log(`Built ${output} (${(Buffer.byteLength(html) / 1048576).toFixed(1)} MiB, OCR included)`);
