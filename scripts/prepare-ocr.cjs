// Offline model bundle; npm ci pins the dependencies and the model manifest pins bytes.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p));
const manifest = JSON.parse(read('vendor/paddle-models/manifest.json'));
const model = name => {
  const item = manifest.models.find(m => m.name === name);
  if (!item) throw Error(`Missing model manifest entry: ${name}`);
  const bytes = read(`vendor/paddle-models/${name}.tar`);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw Error(`Model checksum mismatch: ${name}`);
  return bytes.toString('base64');
};
const result = esbuild.buildSync({
  absWorkingDir: root, entryPoints: ['ocr-worker.mjs'], write: false,
  bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true,
  // ORT's bundled entry includes its JS loader; wasmBinary supplies its binary.
  // No nested importScripts or remote model fetch is needed on a file origin.
  alias: { 'onnxruntime-web': path.join(root, 'node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs') },
  external: ['fs', 'path', 'crypto'], define: { 'import.meta.url': '""' },
  legalComments: 'inline', logLevel: 'warning',
});
const assets = {
  engine: 'PaddleOCR PP-OCRv6', version: 'paddleocr-js 0.4.2 / onnxruntime-web 1.31.1',
  detectionModelName: 'PP-OCRv6_small_det', recognitionModelName: 'PP-OCRv6_small_rec',
  worker: result.outputFiles[0].text,
  wasm: read('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm').toString('base64'),
  detection: model('PP-OCRv6_small_det'), recognition: model('PP-OCRv6_small_rec'),
};
const licenses = [
  ['PaddleOCR SDK and models', 'vendor/PADDLEOCR-LICENSE.txt'],
  ['ONNX Runtime', 'vendor/ONNXRUNTIME-LICENSE.txt'],
  ['ONNX Runtime third-party notices', 'vendor/ONNXRUNTIME-NOTICES.txt'],
  ['OpenCV.js', 'node_modules/@techstark/opencv-js/LICENSE'],
  ['js-yaml', 'node_modules/js-yaml/LICENSE'],
  ['clipper-lib', 'vendor/CLIPPER-LICENSE.txt'],
];
const notices = licenses.map(([name, file]) => `## ${name}\n${read(file).toString()}`).join('\n\n');
assets.notices = notices;
const wrapper = { format: 'gzip-json', data: zlib.gzipSync(JSON.stringify(assets), { level: 9 }).toString('base64') };
fs.writeFileSync(path.join(root, 'vendor/ocr-assets.json'), JSON.stringify(wrapper));
fs.writeFileSync(path.join(root, 'vendor/ocr-assets.js'), `window.FlightOCRAssets = ${JSON.stringify(wrapper)};\n`);
fs.writeFileSync(path.join(root, 'vendor/OCR-THIRD-PARTY-NOTICES.txt'), notices);
console.log(`Bundled ${assets.engine}: ${(Buffer.byteLength(JSON.stringify(wrapper)) / 1048576).toFixed(1)} MiB (compressed, offline)`);
