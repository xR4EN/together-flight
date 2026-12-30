const test = require('node:test');
const assert = require('node:assert/strict');
const FlightGame = require('../engine.js');
const ImageImport = require('../image-import-core.js');

function makeImage(width, height, background = [248, 246, 240, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) data.set(background, pixel * 4);
  return { width, height, data };
}

function paintRect(image, x, y, width, height, color, thickness = 2) {
  const { data, width: imageWidth, height: imageHeight } = image;
  const paint = (px, py) => {
    if (px < 0 || py < 0 || px >= imageWidth || py >= imageHeight) return;
    const offset = (py * imageWidth + px) * 4;
    data.set(color, offset);
  };
  for (let t = 0; t < thickness; t += 1) {
    for (let px = x; px <= x + width; px += 1) {
      paint(px, y + t);
      paint(px, y + height - t);
    }
    for (let py = y; py <= y + height; py += 1) {
      paint(x + t, py);
      paint(x + width - t, py);
    }
  }
}

function drawGrid(image, rect, { partialRows = [] } = {}) {
  const { x, y, width, height } = rect;
  const ink = [62, 67, 70, 255];
  // Soft, neutral fills keep the fixture representative without containing user content.
  for (let row = 0; row < 9; row += 1) {
    for (let col = 0; col < 9; col += 1) {
      const color = row % 2 ? [234, 239, 232, 255] : [242, 235, 222, 255];
      const x0 = Math.round(x + col * width / 9) + 2;
      const x1 = Math.round(x + (col + 1) * width / 9) - 2;
      const y0 = Math.round(y + row * height / 9) + 2;
      const y1 = Math.round(y + (row + 1) * height / 9) - 2;
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const offset = (py * image.width + px) * 4;
          image.data.set(color, offset);
        }
      }
    }
  }
  for (let line = 0; line <= 9; line += 1) {
    const py = Math.round(y + line * height / 9);
    const partial = partialRows.includes(line);
    const fromX = partial && line % 2 ? x : x;
    const toX = partial ? Math.round(x + width * 0.52) : x + width;
    for (let t = -1; t <= 1; t += 1) {
      for (let px = fromX; px <= toX; px += 1) {
        const offset = ((py + t) * image.width + px) * 4;
        image.data.set(ink, offset);
      }
    }
  }
  for (let line = 0; line <= 9; line += 1) {
    const px = Math.round(x + line * width / 9);
    for (let t = -1; t <= 1; t += 1) {
      for (let py = y; py <= y + height; py += 1) {
        const offset = (py * image.width + px + t) * 4;
        image.data.set(ink, offset);
      }
    }
  }
  paintRect(image, x, y, width, height, ink, 2);
}

function fixture({ twoBoards = false } = {}) {
  const image = makeImage(1000, twoBoards ? 1450 : 950);
  drawGrid(image, { x: 48, y: 24, width: 900, height: 450 }, { partialRows: [2, 5] });
  if (twoBoards) drawGrid(image, { x: 30, y: 760, width: 930, height: 465 }, { partialRows: [3, 7] });
  // Boxed text-like separators are deliberately present below each board.
  const ink = [68, 70, 72, 255];
  const ruleStart = twoBoards ? 1275 : 560;
  for (let line = 0; line < 4; line += 1) {
    const py = ruleStart + line * 28;
    for (let px = 80; px < 910; px += 1) image.data.set(ink, (py * image.width + px) * 4);
  }
  return image;
}

test('detects one 9 by 9 board and ignores wide boxed rules below it', () => {
  const boards = ImageImport.detectBoards(fixture());
  assert.equal(boards.length, 1);
  assert.ok(Math.abs(boards[0].x - 48) <= 3);
  assert.ok(Math.abs(boards[0].y - 24) <= 2);
  assert.ok(Math.abs(boards[0].width - 900) <= 5);
  assert.ok(Math.abs(boards[0].height - 450) <= 2);
  assert.ok(boards[0].confidence >= 0.62 && boards[0].confidence <= 1);
});

test('detects at most two boards in top to bottom order', () => {
  const boards = ImageImport.detectBoards(fixture({ twoBoards: true }));
  assert.equal(boards.length, 2);
  assert.ok(boards[0].y < boards[1].y);
  assert.ok(Math.abs(boards[0].x - 48) <= 3);
  assert.ok(Math.abs(boards[1].x - 30) <= 3);
  assert.ok(Math.abs(boards[1].y - 760) <= 2);
});

test('returns no board for empty or isolated horizontal noise', () => {
  const blank = makeImage(640, 480);
  assert.deepEqual(ImageImport.detectBoards(blank), []);
  for (let line = 0; line < 7; line += 1) {
    const y = 50 + line * 45;
    for (let x = 24; x < 590; x += 1) blank.data.set([55, 58, 62, 255], (y * blank.width + x) * 4);
  }
  assert.deepEqual(ImageImport.detectBoards(blank), []);
});

test('crops exactly the 49 route cells with border insets and spiral orientation', () => {
  const rect = { x: 10, y: 20, width: 900, height: 450 };
  const cells = ImageImport.cropCells(rect, FlightGame.PATH, 920, 500);
  assert.equal(cells.length, 49);
  assert.equal(cells[0].id, 0);
  assert.equal(cells[0].x, 10 + 8 * 100 + 4);
  assert.equal(cells[0].y, 20 + 8 * 50 + 2);
  assert.equal(cells[48].id, 48);
  assert.equal(cells[48].x, 10 + 4 * 100 + 4);
  assert.equal(cells[48].y, 20 + 4 * 50 + 2);
  assert.equal(cells[0].width, 92);
  assert.equal(cells[0].height, 46);
  const clipped = ImageImport.cropCells({ x: -10, y: -5, width: 900, height: 450 }, FlightGame.PATH, 500, 300);
  assert.ok(clipped.every((cell) => cell.x >= 0 && cell.y >= 0 && cell.x + cell.width <= 500 && cell.y + cell.height <= 300));
});

test('normalizes OCR spacing and bounds text while preserving line breaks', () => {
  assert.equal(ImageImport.normalizeText('  小  飞  前 进 3 格\r\n下一行  '), '小飞前进 3 格\n下一行');
  assert.equal(Array.from(ImageImport.normalizeText('甲'.repeat(250))).length, 180);
});

test('maps only exact whole-cell effects and leaves prose as a challenge', () => {
  assert.deepEqual(ImageImport.inferEffect('前进3格并执行'), { kind: 'forward', amount: 3 });
  assert.deepEqual(ImageImport.inferEffect('后退两格'), { kind: 'back', amount: 2 });
  assert.deepEqual(ImageImport.inferEffect('停止一轮'), { kind: 'skip', amount: 1 });
  assert.deepEqual(ImageImport.inferEffect('回到原点'), { kind: 'reset', amount: 1 });
  assert.deepEqual(ImageImport.inferEffect('回答问题后前进3格并执行'), { kind: 'challenge', amount: 1 });
  assert.deepEqual(ImageImport.inferEffect('先前进3格并执行，再说出理由'), { kind: 'challenge', amount: 1 });
});

test('buildTiles preserves blank text and endpoint identity, validates ids, and bounds records', () => {
  const existing = FlightGame.makeBoard();
  existing[2].text = '已有挑战';
  const result = ImageImport.buildTiles([
    { id: 0, text: '新的起点内容', confidence: 0.99 },
    { id: 1, text: '前进3格并执行', confidence: 0.92 },
    { id: 2, text: '   ', confidence: 0.4 },
    { id: 3, text: '普通挑战\n第二行', confidence: 0.5 },
    { id: 48, text: '终点说明', confidence: 0.99 }
  ], existing);
  assert.equal(result.tiles.length, 49);
  assert.equal(result.tiles[0].kind, 'start');
  assert.equal(result.tiles[0].id, 0);
  assert.equal(result.tiles[48].kind, 'finish');
  assert.equal(result.tiles[48].id, 48);
  assert.equal(result.tiles[1].kind, 'forward');
  assert.equal(result.tiles[1].amount, 3);
  assert.equal(result.tiles[2].text, '已有挑战');
  assert.equal(result.tiles[3].text, '普通挑战\n第二行');
  assert.equal(result.recognizedCount, 4);
  assert.equal(result.emptyCount, 1);
  assert.equal(result.lowConfidenceCount, 2);
  assert.throws(() => ImageImport.buildTiles([
    { id: 1, text: '甲', confidence: 0.9 }, { id: 1, text: '乙', confidence: 0.9 }
  ], existing), /duplicate recognition id/);
  assert.throws(() => ImageImport.buildTiles([{ id: 1, text: 5, confidence: 0.9 }], existing), /must be a string/);
  assert.throws(() => ImageImport.buildTiles([{ id: 1, text: '甲'.repeat(1001), confidence: 0.9 }], existing), /too long/);
});

test('recognizes complete movement commands with OCR spaces or line breaks', () => {
  assert.deepEqual(ImageImport.inferEffect('后退 3 格\n并执行'), { kind: 'back', amount: 3 });
  assert.deepEqual(ImageImport.inferEffect('前 进 两 格 并 执 行'), { kind: 'forward', amount: 2 });
  assert.equal(ImageImport.inferEffect('说一句包含前进3格的句子').kind, 'challenge');
});
