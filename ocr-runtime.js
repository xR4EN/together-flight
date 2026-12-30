(() => {
  'use strict';

  let assetsPromise;
  let nextRequestId = 1;

  const abortError = () => new DOMException('识别已取消', 'AbortError');
  const checkAbort = (signal) => { if (signal?.aborted) throw abortError(); };

  function base64Bytes(value, label) {
    if (typeof value !== 'string' || !value) throw Error(`缺少 PaddleOCR ${label} 本地资源。`);
    let binary;
    try { binary = atob(value); } catch { throw Error(`PaddleOCR ${label} 本地资源损坏。`); }
    if (!binary.length) throw Error(`PaddleOCR ${label} 本地资源为空。`);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  async function unpackAssets(assets) {
    if (!assets || assets.format !== 'gzip-json') return assets;
    if (!window.DecompressionStream) throw Error('此浏览器不能解压本地识别组件，请使用新版 Safari、Chrome 或 Edge。');
    try {
      const bytes = base64Bytes(assets.data, '压缩包');
      const stream = new Blob([bytes]).stream().pipeThrough(new window.DecompressionStream('gzip'));
      return await new Response(stream).json();
    } catch (error) {
      throw Error(`本地识别组件压缩包损坏：${error?.message || String(error)}`);
    }
  }

  function loadAssets() {
    if (!assetsPromise) assetsPromise = new Promise((resolve, reject) => {
      const packed = document.getElementById('flight-ocr-assets');
      if (packed) {
        try { resolve(JSON.parse(packed.textContent)); } catch { reject(Error('识别组件损坏，请重新生成游戏文件。')); }
        return;
      }
      if (window.FlightOCRAssets) { resolve(window.FlightOCRAssets); return; }
      const script = document.createElement('script');
      script.src = new URL('vendor/ocr-assets.js', document.baseURI).href;
      script.onload = () => window.FlightOCRAssets ? resolve(window.FlightOCRAssets) : reject(Error('识别组件没有正确载入。'));
      script.onerror = () => { script.remove(); reject(Error('无法载入本地识别组件，请使用完整的「一起飞行.html」文件，或保留 vendor 文件夹。')); };
      document.head.append(script);
    }).then(unpackAssets).catch((error) => { assetsPromise = null; throw error; });
    return assetsPromise;
  }

  function decodeAsset(value, name) {
    return base64Bytes(value, name);
  }

  function validateAssets(assets) {
    if (!assets || assets.engine !== 'PaddleOCR PP-OCRv6' || typeof assets.worker !== 'string' || !assets.worker ||
        typeof assets.detectionModelName !== 'string' || !assets.detectionModelName ||
        typeof assets.recognitionModelName !== 'string' || !assets.recognitionModelName) {
      throw Error('未找到本地 PaddleOCR PP-OCRv6 组件。请重新生成并打开完整的「一起飞行.html」文件。');
    }
    return {
      wasm: decodeAsset(assets.wasm, 'WebAssembly'),
      detection: decodeAsset(assets.detection, '文字检测模型'),
      recognition: decodeAsset(assets.recognition, '文字识别模型'),
      detectionModelName: assets.detectionModelName,
      recognitionModelName: assets.recognitionModelName,
    };
  }

  async function createLocalWorker(signal) {
    if (!window.Worker || !window.WebAssembly) throw Error('此浏览器不支持本机图片识别，请使用新版 Safari、Chrome 或 Edge。');

    const rawAssets = await loadAssets();
    checkAbort(signal);
    const assets = validateAssets(rawAssets);
    const workerURL = URL.createObjectURL(new Blob([rawAssets.worker], { type: 'application/javascript' }));
    let worker;
    try { worker = new window.Worker(workerURL); }
    catch (error) {
      URL.revokeObjectURL(workerURL);
      throw error;
    }

    let closed = false;
    const pending = new Map();
    const cleanup = (reason) => {
      if (closed) return;
      closed = true;
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      try { worker.terminate(); } catch {}
      URL.revokeObjectURL(workerURL);
      if (reason) {
        for (const request of pending.values()) request.reject(reason);
      }
      pending.clear();
    };
    const fail = (error) => cleanup(error);
    const onAbort = () => fail(abortError());
    const onMessage = (event) => {
      const message = event?.data;
      if (!message || !Number.isInteger(message.id) || !pending.has(message.id)) {
        fail(Error('本地识别工作线程返回了无法识别的响应。'));
        return;
      }
      const request = pending.get(message.id);
      if (message.error) {
        pending.delete(message.id);
        request.reject(Error(String(message.error)));
        return;
      }
      if (message.type !== request.expectedType) {
        fail(Error(`本地识别工作线程返回了无法识别的响应（${String(message.type || '无类型')}）。`));
        return;
      }
      pending.delete(message.id);
      request.resolve(message);
    };
    worker.onmessage = onMessage;
    worker.onerror = (event) => {
      event?.preventDefault?.();
      fail(Error(event?.message || '本地识别工作线程发生错误。'));
    };
    worker.onmessageerror = () => fail(Error('本地识别工作线程返回了无法读取的数据。'));
    signal?.addEventListener('abort', onAbort, { once: true });

    const request = (type, payload, transfer = []) => {
      if (closed) return Promise.reject(signal?.aborted ? abortError() : Error('本地识别工作线程已关闭。'));
      const id = nextRequestId++;
      const promise = new Promise((resolve, reject) => pending.set(id, { expectedType: type === 'init' ? 'ready' : 'recognize', resolve, reject }));
      try { worker.postMessage({ id, type, ...payload }, transfer); }
      catch (error) {
        pending.delete(id);
        return Promise.reject(error);
      }
      return promise;
    };

    try {
      checkAbort(signal);
      await request('init', {
        wasm: assets.wasm,
        detection: assets.detection,
        recognition: assets.recognition,
        detectionModelName: assets.detectionModelName,
        recognitionModelName: assets.recognitionModelName,
      }, [assets.wasm.buffer, assets.detection.buffer, assets.recognition.buffer]);
      checkAbort(signal);
      return {
        request,
        close: () => cleanup(),
      };
    } catch (error) {
      cleanup(error);
      throw error;
    }
  }

  function prepareCell(source, rect) {
    if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y) ||
        !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
      throw Error('图片切分结果无效，无法识别棋盘格。');
    }
    const scale = Math.max(1, Math.min(3, 320 / rect.width));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(rect.width * scale) + 24;
    canvas.height = Math.ceil(rect.height * scale) + 24;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 12, 12, canvas.width - 24, canvas.height - 24);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return { canvas, image };
  }

  function orderLines(items) {
    const lines = items.map((item) => {
      if (!item || typeof item.text !== 'string' || !Array.isArray(item.poly) || item.poly.length < 4) {
        throw Error('本地识别结果格式无效，缺少文字行或位置数据。');
      }
      let minX = Infinity;
      let maxY = -Infinity;
      let minY = Infinity;
      for (const point of item.poly) {
        if (!Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
          throw Error('本地识别结果格式无效，文字行位置数据不完整。');
        }
        minX = Math.min(minX, point[0]);
        minY = Math.min(minY, point[1]);
        maxY = Math.max(maxY, point[1]);
      }
      const score = Number.isFinite(item.score) ? Math.max(0, Math.min(1, item.score)) : 0;
      return { text: item.text, score, minX, minY, maxY, baseline: maxY, height: maxY - minY };
    }).filter((line) => line.text.trim());

    lines.sort((a, b) => a.baseline - b.baseline || a.minX - b.minX);
    const rows = [];
    for (const line of lines) {
      let row = rows[rows.length - 1];
      const tolerance = row ? Math.max(2, Math.min(row.height || 2, line.height || 2) * 0.5) : 0;
      if (!row || line.baseline - row.baseline > tolerance) {
        row = { baseline: line.baseline, height: line.height, lines: [] };
        rows.push(row);
      }
      row.lines.push(line);
    }
    return rows.flatMap((row) => row.lines.sort((a, b) => a.minX - b.minX));
  }

  function parseCellResult(message) {
    if (!message || !Array.isArray(message.results) || message.results.length !== 1 ||
        !message.results[0] || !Array.isArray(message.results[0].items)) {
      throw Error('本地识别结果格式无效，未返回棋盘格文字行。');
    }
    const lines = orderLines(message.results[0].items);
    const text = window.FlightImageImport.normalizeText(lines.map((line) => line.text).join('\n'));
    const confidence = lines.length ? Math.min(...lines.map((line) => line.score)) : 0;
    return { text, confidence };
  }

  async function recognize(source, regions, { signal, onProgress } = {}) {
    checkAbort(signal);
    if (!source || !Number.isFinite(source.width) || !Number.isFinite(source.height) || !Array.isArray(regions)) {
      throw Error('待识别图片或棋盘区域无效。');
    }
    let engine;
    let stage = 'loading';
    let completed = 0;
    const total = regions.length * 49;
    const results = [];
    try {
      onProgress?.({ stage: 'loading', completed, total });
      engine = await createLocalWorker(signal);
      checkAbort(signal);
      stage = 'recognizing';
      for (const region of regions) {
        const cells = window.FlightImageImport.cropCells(region, window.FlightGame.PATH, source.width, source.height);
        if (!Array.isArray(cells) || cells.length !== 49 || cells.some((cell, index) => !cell || cell.id !== index)) {
          throw Error('棋盘切分没有返回完整的 49 个格子，无法继续识别。');
        }
        const records = [];
        for (const rect of cells) {
          checkAbort(signal);
          onProgress?.({ stage: 'recognizing', completed, total, board: results.length, cell: rect.id });
          const { canvas, image } = prepareCell(source, rect);
          try {
            const rgba = image.data;
            const response = await engine.request('recognize', {
              images: [{ rgba: rgba.buffer, width: canvas.width, height: canvas.height }],
            }, [rgba.buffer]);
            checkAbort(signal);
            const parsed = parseCellResult(response);
            records.push({ id: rect.id, text: parsed.text, confidence: parsed.confidence });
            completed += 1;
            onProgress?.({ stage: 'recognizing', completed, total, board: results.length, cell: rect.id });
          } finally {
            canvas.width = canvas.height = 1;
          }
        }
        results.push(records);
      }
      return results;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw abortError();
      const message = error?.message || String(error);
      if (stage === 'loading') throw Error(`识别组件启动失败：${message}。请关闭并重新打开游戏文件后重试。`);
      throw Error(`图片识别未完成：${message}。可重试或换一张清晰的正面棋盘图。`);
    } finally {
      engine?.close();
    }
  }

  window.FlightOCR = Object.freeze({ recognize });
})();
