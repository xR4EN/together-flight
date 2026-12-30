(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const C = window.FlightImageImport;
  const dialog = $('image-import-dialog');
  let session, source, regions = [], selectedRegion = 0, drawing = false, dragStart, currentDrag;
  let controller, results, mappings, selectedReview = 0, loadingImage = false;
  let sourceGeneration = 0;
  const element = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const error = (text = '') => { $('image-error').textContent = text; };
  const boardName = (index) => `棋盘${index === 0 ? '一' : '二'}`;
  const typeLabel = (kind) => ({ start: '起点', finish: '终点', challenge: '普通内容', forward: '前进', back: '后退', skip: '停一轮', reset: '返回起点' })[kind];
  function stage(name) {
    $('image-pick-area').hidden = name !== 'pick';
    $('image-configure').hidden = name !== 'configure';
    $('image-progress-wrap').hidden = name !== 'progress';
    $('image-review').hidden = name !== 'review';
  }
  function reset() {
    sourceGeneration += 1; controller?.abort(); controller = null;
    source = null; regions = []; results = null; mappings = null;
    selectedRegion = 0; drawing = false; loadingImage = false;
    $('board-image-file').value = ''; $('image-infer-effects').checked = true;
    $('image-review-list').replaceChildren(); $('image-calibration').open = false;
    error(); stage('pick');
  }
  function open(options) {
    reset(); session = options; $('image-target').value = String(options.activeIndex);
    dialog.showModal();
  }
  function close() { controller?.abort(); sourceGeneration += 1; dialog.close(); }
  $('image-import-close').addEventListener('click', close);
  dialog.addEventListener('cancel', () => { controller?.abort(); sourceGeneration += 1; });
  dialog.addEventListener('close', () => { controller?.abort(); sourceGeneration += 1; source = null; results = null; });
  const pick = () => $('board-image-file').click();
  $('image-choose').addEventListener('click', pick); $('image-rechoose').addEventListener('click', pick);

  function renderRegions() {
    const oldScope = $('image-scope').value;
    $('image-scope').replaceChildren();
    if (regions.length === 2) {
      const both = element('option', '', '上下两张棋盘'); both.value = 'both'; $('image-scope').append(both);
    }
    regions.forEach((region, index) => { const option = element('option', '', regions.length === 2 ? `${index === 0 ? '上方' : '下方'}棋盘` : '图片中的棋盘'); option.value = String(index); $('image-scope').append(option); });
    if ([...$('image-scope').options].some((option) => option.value === oldScope)) $('image-scope').value = oldScope;
    $('image-recognize').disabled = regions.length === 0;
    $('image-detection-status').textContent = regions.length ? `已定位 ${regions.length} 张棋盘，每张 49 格。请检查图片上的框线。` : '没有自动找到完整棋盘。请在图片上框出棋盘范围。';
    $('image-region-buttons').replaceChildren(...regions.map((region, index) => {
      const button = element('button', `button secondary small ${selectedRegion === index ? 'selected' : ''}`, `范围 ${index + 1}`);
      button.type = 'button'; button.addEventListener('click', () => { selectedRegion = index; drawing = false; renderRegions(); }); return button;
    }));
    $('image-add-region').hidden = regions.length >= 2;
    const region = regions[selectedRegion];
    ['x', 'y', 'width', 'height'].forEach((key) => { $(`image-${key}`).value = region ? Math.round(region[key]) : ''; });
    updateScope(); renderPreview();
  }
  function updateScope() {
    const both = $('image-scope').value === 'both';
    $('image-target-wrap').hidden = both;
    $('image-target-note').textContent = both ? '上方 → 棋盘一；下方 → 棋盘二。每张都保留 49 格顺序。' : `识别文字将导入到${boardName(Number($('image-target').value))}，另一张棋盘不变。`;
  }
  $('image-scope').addEventListener('change', () => { updateScope(); renderPreview(); });
  $('image-target').addEventListener('change', updateScope);
  async function loadFile(file) {
    if (!file || loadingImage) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { error('请选择 PNG、JPG 或 WebP 图片。'); return; }
    if (file.size > 20 * 1024 * 1024) { error('图片超过 20 MB，请压缩后再试。'); return; }
    loadingImage = true; error();
    const generation = ++sourceGeneration;
    const url = URL.createObjectURL(file);
    try {
      const image = new Image(); image.src = url; await image.decode();
      if (generation !== sourceGeneration || !dialog.open) return;
      if (image.naturalWidth * image.naturalHeight > 40e6) throw Error('图片尺寸过大，请缩小到 4000 × 4000 像素以内。');
      if (image.naturalWidth < 250 || image.naturalHeight < 150) throw Error('图片太小，请换一张清晰的棋盘图。');
      // Keep the recognition source detailed; only downsample the board locator.
      const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
      source = document.createElement('canvas'); source.width = Math.round(image.naturalWidth * scale); source.height = Math.round(image.naturalHeight * scale);
      const context = source.getContext('2d', { willReadFrequently: true });
      context.fillStyle = '#fff'; context.fillRect(0, 0, source.width, source.height); context.drawImage(image, 0, 0, source.width, source.height);
      const locator = document.createElement('canvas');
      const locatorScale = Math.min(1, 1800 / Math.max(source.width, source.height));
      locator.width = Math.round(source.width * locatorScale); locator.height = Math.round(source.height * locatorScale);
      const locatorContext = locator.getContext('2d', { willReadFrequently: true });
      locatorContext.drawImage(source, 0, 0, locator.width, locator.height);
      const scaleX = source.width / locator.width, scaleY = source.height / locator.height;
      regions = C.detectBoards(locatorContext.getImageData(0, 0, locator.width, locator.height)).map(rect => ({
        ...rect, x: rect.x * scaleX, y: rect.y * scaleY, width: rect.width * scaleX, height: rect.height * scaleY,
      }));
      locator.width = locator.height = 1;
      selectedRegion = 0; drawing = regions.length === 0; results = null;
      $('image-scope').replaceChildren(); $('image-calibration').open = drawing;
      $('image-draw-hint').textContent = drawing ? '在图片上拖动，框住一张完整棋盘。' : '';
      stage('configure'); renderRegions();
    } catch (err) { if (generation === sourceGeneration) error(err.message || '无法打开这张图片，请换成 PNG 或 JPG。'); }
    finally { URL.revokeObjectURL(url); if (generation === sourceGeneration) loadingImage = false; }
  }
  $('board-image-file').addEventListener('change', () => { const file = $('board-image-file').files[0]; $('board-image-file').value = ''; loadFile(file); });
  function renderPreview() {
    if (!source) return;
    const canvas = $('image-preview'); canvas.width = source.width; canvas.height = source.height;
    canvas.classList.toggle('drawing', drawing);
    const context = canvas.getContext('2d'); context.drawImage(source, 0, 0);
    regions.forEach((rect, index) => {
      const color = index === 0 ? '#d7553e' : '#278778';
      context.lineWidth = Math.max(2, source.width / 400); context.strokeStyle = color;
      context.strokeRect(rect.x, rect.y, rect.width, rect.height);
      context.fillStyle = color; context.font = `bold ${Math.max(18, source.width / 45)}px sans-serif`;
      context.fillText(`棋盘 ${index + 1}`, rect.x + 8, rect.y + 28);
      context.globalAlpha = .45;
      window.FlightGame.PATH.forEach(({ x, y }) => context.strokeRect(rect.x + x * rect.width / 9, rect.y + y * rect.height / 9, rect.width / 9, rect.height / 9));
      context.globalAlpha = 1;
    });
    if (currentDrag) { context.setLineDash([10, 5]); context.strokeStyle = '#d7553e'; context.lineWidth = 3; context.strokeRect(currentDrag.x, currentDrag.y, currentDrag.width, currentDrag.height); context.setLineDash([]); }
  }
  function beginDrawing(add = false) {
    drawing = true; selectedRegion = add ? regions.length : Math.min(selectedRegion, Math.max(0, regions.length - 1));
    $('image-calibration').open = true; $('image-draw-hint').textContent = '在图片上按住并拖动，框住完整的棋盘边框。'; renderPreview();
  }
  $('image-draw').addEventListener('click', () => beginDrawing(false));
  $('image-add-region').addEventListener('click', () => beginDrawing(true));
  const pointAt = (event) => {
    const bounds = $('image-preview').getBoundingClientRect();
    return { x: Math.max(0, Math.min(source.width, (event.clientX - bounds.left) * source.width / bounds.width)), y: Math.max(0, Math.min(source.height, (event.clientY - bounds.top) * source.height / bounds.height)) };
  };
  $('image-preview').addEventListener('pointerdown', (event) => { if (!drawing || !source) return; dragStart = pointAt(event); $('image-preview').setPointerCapture(event.pointerId); event.preventDefault(); });
  $('image-preview').addEventListener('pointermove', (event) => { if (!dragStart) return; const point = pointAt(event); currentDrag = { x: Math.min(point.x, dragStart.x), y: Math.min(point.y, dragStart.y), width: Math.abs(point.x - dragStart.x), height: Math.abs(point.y - dragStart.y) }; renderPreview(); });
  $('image-preview').addEventListener('pointerup', (event) => {
    if (!dragStart) return;
    const point = pointAt(event); const rect = { x: Math.min(point.x, dragStart.x), y: Math.min(point.y, dragStart.y), width: Math.abs(point.x - dragStart.x), height: Math.abs(point.y - dragStart.y), confidence: 1 };
    dragStart = currentDrag = null;
    if (rect.width < 72 || rect.height < 72) { error('选择范围太小，请框住一整张棋盘。'); renderPreview(); return; }
    regions[selectedRegion] = rect; regions.sort((a, b) => a.y - b.y); selectedRegion = regions.indexOf(rect); drawing = false; error(); $('image-draw-hint').textContent = '范围已更新。检查框线后可以开始识别。'; renderRegions();
  });
  $('image-preview').addEventListener('pointercancel', () => { dragStart = currentDrag = null; renderPreview(); });
  $('image-coordinates-apply').addEventListener('click', () => {
    if (!source) return;
    const rect = Object.fromEntries(['x', 'y', 'width', 'height'].map((key) => [key, Number($(`image-${key}`).value)]));
    if (Object.values(rect).some((value) => !Number.isFinite(value)) || rect.x < 0 || rect.y < 0 || rect.width < 72 || rect.height < 72 || rect.x + rect.width > source.width || rect.y + rect.height > source.height) { error('范围必须位于图片内，宽高至少 72 像素。'); return; }
    regions[selectedRegion] = { ...rect, confidence: 1 }; regions.sort((a, b) => a.y - b.y); selectedRegion = 0; drawing = false; error(); renderRegions();
  });

  $('image-recognize').addEventListener('click', async () => {
    if (!source || !regions.length || controller) return;
    error(); drawing = false;
    const both = $('image-scope').value === 'both';
    const indices = both ? [0, 1] : [Number($('image-scope').value)];
    mappings = indices.map((index, order) => ({ sourceIndex: index, targetIndex: both ? order : Number($('image-target').value), rect: { ...regions[index] } }));
    const generation = sourceGeneration;
    controller = new AbortController(); const activeController = controller;
    stage('progress'); $('image-progress').value = 0;
    const watchdog = setTimeout(() => activeController.abort(), 180000);
    try {
      results = await window.FlightOCR.recognize(source, mappings.map((mapping) => mapping.rect), { signal: activeController.signal,
        onProgress(progress) {
          if (generation !== sourceGeneration || activeController.signal.aborted) return;
          $('image-progress').value = progress.completed / progress.total * 100;
          $('image-progress-title').textContent = progress.stage === 'loading' ? '正在载入中文精细识别模型…' : `正在识别 ${progress.completed} / ${progress.total} 格`;
          $('image-progress-note').textContent = progress.stage === 'loading' ? '高精度模型已内置，首次启动需要稍等片刻。图片不上传。' : `正在整理${boardName(mappings[progress.board]?.targetIndex || 0)}，请保持页面打开。`;
        },
      });
      if (generation !== sourceGeneration || !dialog.open) return;
      selectedReview = 0; stage('review'); renderReviewTabs(); renderReview();
    } catch (err) {
      if (generation !== sourceGeneration || !dialog.open) return;
      stage('configure'); error(err.name === 'AbortError' ? '识别已停止，棋盘内容没有改变。可以调整范围后重试。' : err.message);
    } finally { clearTimeout(watchdog); if (controller === activeController) controller = null; }
  });
  $('image-cancel').addEventListener('click', () => controller?.abort());
  function renderReviewTabs() {
    $('image-review-board').replaceChildren(...mappings.map((mapping, index) => { const option = element('option', '', boardName(mapping.targetIndex)); option.value = String(index); return option; }));
    $('image-review-board').hidden = mappings.length === 1;
  }
  function renderSummary() {
    const flat = results.flat(); const recognized = flat.filter((record) => record.text.trim()).length;
    const uncertain = flat.filter((record) => record.confidence < .95 || !record.text.trim()).length;
    $('image-review-summary').textContent = `${flat.length} 格中识别到 ${recognized} 格文字，${uncertain} 格建议核对。`;
    $('image-apply').disabled = recognized === 0;
  }
  function previewEffect(record) {
    const tile = session.boards[mappings[selectedReview].targetIndex][record.id];
    if ([0, 48].includes(record.id)) return typeLabel(tile.kind);
    if (!$('image-infer-effects').checked || !record.text.trim()) return `${typeLabel(tile.kind)}（保留原设置）`;
    const effect = C.inferEffect(record.text); return `${typeLabel(effect.kind)}${['forward', 'back'].includes(effect.kind) ? ` ${effect.amount} 格` : ''}`;
  }
  function renderReview() {
    renderSummary();
    const mapping = mappings[selectedReview];
    const cells = C.cropCells(mapping.rect, window.FlightGame.PATH, source.width, source.height);
    $('image-review-list').replaceChildren(...results[selectedReview].map((record) => {
      const row = element('article', `image-review-row${record.confidence < .95 || !record.text ? ' uncertain' : ''}`);
      const thumb = element('canvas', 'image-cell-thumb'); thumb.width = 200; thumb.height = Math.max(60, Math.round(cells[record.id].height / cells[record.id].width * 200));
      thumb.setAttribute('aria-label', `第 ${record.id + 1} 格原图`);
      const rect = cells[record.id]; thumb.getContext('2d').drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, thumb.width, thumb.height);
      const body = element('div', 'image-review-body');
      const label = element('label', 'image-review-label', `第 ${String(record.id + 1).padStart(2, '0')} 格`); label.htmlFor = `image-review-text-${record.id}`;
      const badge = element('span', 'image-confidence', record.text ? `${Math.round(record.confidence * 100)}%` : '未识别'); label.append(badge);
      const input = element('textarea'); input.id = label.htmlFor; input.value = record.text; input.rows = 2; input.maxLength = 180; input.placeholder = '留空会保留原有内容';
      const effect = element('small', 'image-effect-label', previewEffect(record));
      input.addEventListener('input', () => { record.text = input.value; effect.textContent = previewEffect(record); renderSummary(); });
      body.append(label, input, effect); row.append(thumb, body); return row;
    }));
    $('image-review-list').scrollTop = 0;
  }
  $('image-review-board').addEventListener('change', () => { selectedReview = Number($('image-review-board').value); renderReview(); });
  $('image-infer-effects').addEventListener('change', () => renderReview());
  $('image-back').addEventListener('click', () => { results = null; stage('configure'); renderRegions(); });
  $('image-apply').addEventListener('click', () => {
    try {
      const updates = results.map((records, index) => {
        const existing = session.boards[mappings[index].targetIndex];
        const imported = C.buildTiles(records, existing);
        if (!$('image-infer-effects').checked) imported.tiles.forEach((tile, id) => { tile.kind = existing[id].kind; tile.amount = existing[id].amount; });
        return { index: mappings[index].targetIndex, tiles: imported.tiles };
      });
      session.onApply(updates); dialog.close();
    } catch (err) { error(`未能导入：${err.message}`); }
  });
  window.FlightImageUI = Object.freeze({ open });
})();
