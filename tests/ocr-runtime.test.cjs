const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { gzipSync } = require('node:zlib');

const runtimeSource = fs.readFileSync(require.resolve('../ocr-runtime.js'), 'utf8');
const defaultAssets = {
  engine: 'PaddleOCR PP-OCRv6',
  worker: '/* self-contained PaddleOCR worker fixture */',
  wasm: Buffer.from('wasm-fixture').toString('base64'),
  detection: Buffer.from('detection-model-fixture').toString('base64'),
  recognition: Buffer.from('recognition-model-fixture').toString('base64'),
  detectionModelName: 'PP-OCRv6_small_det',
  recognitionModelName: 'PP-OCRv6_small_rec',
};

function makeCells() {
  return Array.from({ length: 49 }, (_, id) => ({ id, x: id, y: 0, width: 10, height: 10 }));
}

function makeHarness({ assets = defaultAssets, cropCells = makeCells, onPostMessage, pixel = [24, 77, 153, 255] } = {}) {
  const createdURLs = [];
  const revokedURLs = [];
  const blobs = new Map();
  const postedMessages = [];
  const transfers = [];
  const canvases = [];
  let worker;
  let terminated = 0;

  class FakeURL {
    static createObjectURL(blob) {
      const url = `blob:null/ocr-${createdURLs.length}`;
      createdURLs.push(url);
      blobs.set(url, blob);
      return url;
    }
    static revokeObjectURL(url) { revokedURLs.push(url); }
  }

  class FakeWorker {
    constructor(url) { this.url = url; worker = this; }
    postMessage(message, transfer = []) {
      postedMessages.push(message);
      transfers.push(transfer);
      onPostMessage?.(this, message, transfer);
    }
    terminate() { terminated += 1; }
  }

  const window = {
    FlightOCRAssets: assets,
    FlightImageImport: {
      cropCells,
      normalizeText: (text) => text,
    },
    FlightGame: { PATH: [] },
    Worker: FakeWorker,
    WebAssembly,
    DecompressionStream,
  };
  const document = {
    baseURI: 'file:///local/game.html',
    getElementById: () => null,
    createElement(tag) {
      if (tag === 'script') return { textContent: '', remove() {} };
      let canvas;
      const context = {
        set fillStyle(value) { canvas.fillStyle = value; },
        get fillStyle() { return canvas.fillStyle; },
        fillRect(...args) { canvas.fillRectArgs = args; },
        drawImage(...args) { canvas.drawImageArgs = args; },
        getImageData(_x, _y, width, height) {
          const data = new Uint8ClampedArray(width * height * 4);
          for (let index = 0; index < data.length; index += 4) data.set(pixel, index);
          return { data };
        },
        putImageData() { canvas.putImageDataCalled = true; },
      };
      canvas = { width: 0, height: 0, getContext: () => context };
      canvases.push(canvas);
      return canvas;
    },
    head: { append() {} },
  };
  const sandbox = {
    window, document, URL: FakeURL, Blob, Response, Uint8Array, DOMException, WebAssembly, atob,
  };
  vm.runInNewContext(runtimeSource, sandbox, { filename: 'ocr-runtime.js' });
  return {
    api: window.FlightOCR,
    window,
    createdURLs,
    revokedURLs,
    blobs,
    postedMessages,
    transfers,
    canvases,
    get worker() { return worker; },
    get terminated() { return terminated; },
  };
}

function send(worker, message) { worker.onmessage({ data: message }); }
function line(text, x, top, score) {
  return { text, score, poly: [[x, top], [x + 8, top], [x + 8, top + 10], [x, top + 10]] };
}
function oneLineResult(text = '字', score = 0.8) {
  return { items: [line(text, 0, 0, score)] };
}

test('Paddle worker message flow initializes packed models and maps 49 original-color cells', async () => {
  let recognitionCount = 0;
  let firstRGBA;
  let firstDimensions;
  const harness = makeHarness({
    onPostMessage(worker, message, transfer) {
      if (message.type === 'init') {
        assert.ok(message.wasm instanceof Uint8Array);
        assert.ok(message.detection instanceof Uint8Array);
        assert.ok(message.recognition instanceof Uint8Array);
        assert.equal(transfer.length, 3);
        assert.strictEqual(transfer[0], message.wasm.buffer);
        assert.strictEqual(transfer[1], message.detection.buffer);
        assert.strictEqual(transfer[2], message.recognition.buffer);
        assert.equal(message.detectionModelName, 'PP-OCRv6_small_det');
        assert.equal(message.recognitionModelName, 'PP-OCRv6_small_rec');
        send(worker, { id: message.id, type: 'ready' });
      } else {
        assert.equal(message.type, 'recognize');
        assert.equal(message.images.length, 1);
        const image = message.images[0];
        assert.ok(image.rgba instanceof ArrayBuffer);
        if (!firstRGBA) {
          firstRGBA = new Uint8Array(image.rgba);
          firstDimensions = { width: image.width, height: image.height };
        }
        recognitionCount += 1;
        send(worker, { id: message.id, type: 'recognize', results: [oneLineResult(`格${recognitionCount}`, 0.8)] });
      }
    },
  });

  const progress = [];
  const result = await harness.api.recognize({ width: 1000, height: 1000 }, [{ x: 0, y: 0, width: 900, height: 900 }], {
    onProgress: (event) => progress.push(event),
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].length, 49);
  assert.deepEqual(Array.from(result[0], ({ id }) => id), Array.from({ length: 49 }, (_, id) => id));
  assert.equal(result[0][0].text, '格1');
  assert.equal(result[0][0].confidence, 0.8);
  assert.equal(recognitionCount, 49, 'cell inference remains sequential and covers every cell');
  assert.deepEqual(Array.from(firstRGBA.slice((12 * firstDimensions.width + 12) * 4, (12 * firstDimensions.width + 12) * 4 + 4)), [24, 77, 153, 255]);
  assert.equal(harness.canvases[0].putImageDataCalled, undefined, 'the source colors are not grayscale or contrast filtered');
  assert.deepEqual(harness.canvases[0].fillRectArgs, [0, 0, firstDimensions.width, firstDimensions.height]);
  assert.equal(harness.canvases[0].fillStyle, 'white');
  assert.deepEqual(harness.canvases[0].drawImageArgs.slice(-4), [12, 12, firstDimensions.width - 24, firstDimensions.height - 24]);
  assert.equal(progress.at(-1).completed, 49);
  assert.equal(harness.terminated, 1, 'the worker is promptly terminated on success');
  assert.deepEqual(harness.revokedURLs, harness.createdURLs);
  assert.equal(harness.createdURLs.length, 1, 'only the bundled classic worker is loaded');
  assert.equal(harness.window.Tesseract, undefined);
});

test('compressed standalone assets are inflated before validating the Paddle contract', async () => {
  const packed = gzipSync(Buffer.from(JSON.stringify(defaultAssets))).toString('base64');
  const harness = makeHarness({
    assets: { format: 'gzip-json', data: packed },
    onPostMessage(worker, message) {
      if (message.type === 'init') send(worker, { id: message.id, type: 'ready' });
      else send(worker, { id: message.id, type: 'recognize', results: [oneLineResult()] });
    },
  });
  const result = await harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }]);
  assert.equal(result[0].length, 49);
  assert.equal(harness.terminated, 1);
});

test('line order follows rows, nearly aligned lines go left to right, and confidence uses the minimum including zero', async () => {
  const harness = makeHarness({
    onPostMessage(worker, message) {
      if (message.type === 'init') send(worker, { id: message.id, type: 'ready' });
      else {
        const items = [
          line('右上', 30, 10, 0.99),
          line('底行', 2, 70, 0),
          line('左上', 2, 11, 0.8),
        ];
        send(worker, { id: message.id, type: 'recognize', results: [{ items }] });
      }
    },
  });
  const result = await harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }]);
  assert.equal(result[0][0].text, '左上\n右上\n底行');
  assert.equal(result[0][0].confidence, 0);
});

test('abort while initialization is pending terminates the worker and releases its URL', async () => {
  const harness = makeHarness({ onPostMessage() {} });
  const controller = new AbortController();
  const pending = harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }], { signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.postedMessages[0].type, 'init');
  controller.abort();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  assert.equal(harness.terminated, 1);
  assert.deepEqual(harness.revokedURLs, harness.createdURLs);
});

test('abort while a cell is being recognized rejects promptly and cleans up the worker', async () => {
  const harness = makeHarness({
    onPostMessage(worker, message) {
      if (message.type === 'init') send(worker, { id: message.id, type: 'ready' });
    },
  });
  const controller = new AbortController();
  const pending = harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }], { signal: controller.signal });
  while (!harness.postedMessages.some((message) => message.type === 'recognize')) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  controller.abort();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  assert.equal(harness.postedMessages.filter((message) => message.type === 'recognize').length, 1);
  assert.equal(harness.terminated, 1);
  assert.deepEqual(harness.revokedURLs, harness.createdURLs);
});

test('worker errors reject recognition and clean up promptly', async () => {
  const harness = makeHarness({
    onPostMessage(worker, message) {
      if (message.type === 'init') send(worker, { id: message.id, type: 'ready' });
      else worker.onerror({ message: 'simulated worker crash', preventDefault() {} });
    },
  });
  await assert.rejects(
    harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }]),
    (error) => error.message.includes('图片识别未完成') && error.message.includes('simulated worker crash'),
  );
  assert.equal(harness.terminated, 1);
  assert.deepEqual(harness.revokedURLs, harness.createdURLs);
});

test('malformed worker results produce a visible error instead of an empty reading', async () => {
  const harness = makeHarness({
    onPostMessage(worker, message) {
      if (message.type === 'init') send(worker, { id: message.id, type: 'ready' });
      else send(worker, { id: message.id, type: 'recognize', results: [] });
    },
  });
  await assert.rejects(
    harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }]),
    (error) => error.message.includes('本地识别结果格式无效'),
  );
  assert.equal(harness.terminated, 1);
  assert.deepEqual(harness.revokedURLs, harness.createdURLs);
});

test('legacy assets fail with a local Paddle model message and never invoke Tesseract', async () => {
  const harness = makeHarness({ assets: { version: 'old bundled OCR' } });
  await assert.rejects(
    harness.api.recognize({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 90, height: 90 }]),
    (error) => error.message.includes('本地 PaddleOCR PP-OCRv6 组件'),
  );
  assert.equal(harness.window.Tesseract, undefined);
  assert.equal(harness.createdURLs.length, 0);
});
