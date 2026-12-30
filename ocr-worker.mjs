import { PaddleOCR } from '@paddleocr/paddleocr-js';
import * as ort from 'onnxruntime-web';

// Bundled with OpenCV and ORT's inlined loader. All model bytes arrive
// from the page; no image or inference request leaves the device.
let engine;
let busy = false;
self.fetch = () => Promise.reject(new Error('识别组件不允许访问外部网络。'));
self.onmessage = async ({ data: message }) => {
  if (!message || !Number.isInteger(message.id)) return;
  const { id } = message;
  if (busy) { self.postMessage({ id, error: '识别组件正在处理上一个请求。' }); return; }
  busy = true;
  try {
    if (message.type === 'init') {
      if (engine) throw Error('识别组件已经启动。');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmBinary = message.wasm;
      const modelBytes = new Map([['memory:det', message.detection], ['memory:rec', message.recognition]]);
      engine = await PaddleOCR.create({
        textDetectionModelName: message.detectionModelName,
        textRecognitionModelName: message.recognitionModelName,
        textDetectionModelAsset: { url: 'memory:det' },
        textRecognitionModelAsset: { url: 'memory:rec' },
        ortOptions: { backend: 'wasm', numThreads: 1, proxy: false },
        fetch: async (url) => {
          if (!modelBytes.has(url)) throw Error('未找到内置识别模型。');
          return new Response(modelBytes.get(url));
        },
      });
      // Adapt the pinned SDK's pipeline to ImageData, avoiding DOM canvas APIs
      // inside the standalone classic worker.
      engine.sourceToMat = async (cv, source) => {
        if (!Number.isInteger(source.width) || !Number.isInteger(source.height) ||
            source.width < 1 || source.height < 1 || source.width * source.height > 4e6 ||
            !(source.rgba instanceof ArrayBuffer) || source.rgba.byteLength !== source.width * source.height * 4) {
          throw Error('格子图片数据不完整。');
        }
        const mat = cv.matFromImageData(new ImageData(new Uint8ClampedArray(source.rgba), source.width, source.height));
        return { width: source.width, height: source.height, mat, dispose() { mat.delete(); } };
      };
      modelBytes.clear();
      self.postMessage({ id, type: 'ready' });
    } else if (message.type === 'recognize') {
      if (!engine || !Array.isArray(message.images) || message.images.length !== 1) throw Error('识别组件尚未就绪。');
      let results = await engine.predict(message.images, {
        textDetLimitSideLen: 960, textDetLimitType: 'max', textRecScoreThresh: 0.05,
      });
      if (!results[0]?.items?.length) {
        // A second, more sensitive detection pass helps faded text on colored
        // paper. Keep these readings marked for review even if REC is confident.
        results = await engine.predict(message.images, {
          textDetLimitSideLen: 960, textDetLimitType: 'max', textRecScoreThresh: 0.05,
          textDetThresh: 0.15, textDetBoxThresh: 0.3, textDetUnclipRatio: 1.8,
        });
        for (const result of results) {
          for (const item of result.items) item.score = Math.min(item.score, 0.94);
        }
      }
      self.postMessage({ id, type: 'recognize', results });
    } else {
      throw Error('无法识别此操作。');
    }
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  } finally {
    busy = false;
  }
};
