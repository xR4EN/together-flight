(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FlightImageImport = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const GRID_SIZE = 9;
  const CELL_COUNT = 49;
  const MAX_TEXT = 180;
  const LOW_CONFIDENCE = 0.65;
  const DARK_THRESHOLD = 178;

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function luminance(data, offset) {
    return data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114;
  }

  function readImage(imageData) {
    if (!imageData || !Number.isInteger(imageData.width) || !Number.isInteger(imageData.height) ||
        imageData.width < 2 || imageData.height < 2 || !imageData.data ||
        typeof imageData.data.length !== 'number' || imageData.data.length < imageData.width * imageData.height * 4) {
      throw new TypeError('imageData must contain width, height, and RGBA pixel data');
    }
    return { width: imageData.width, height: imageData.height, data: imageData.data };
  }

  function buildDarkMask(image) {
    const { width, height, data } = image;
    const mask = new Uint8Array(width * height);
    for (let y = 0, pixel = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1, pixel += 1) {
        const offset = pixel * 4;
        // Ignore transparent pixels; they are not reliable evidence of a board rule.
        if (data[offset + 3] >= 80 && luminance(data, offset) < DARK_THRESHOLD) mask[pixel] = 1;
      }
    }
    return mask;
  }

  function groupProjection(values, threshold, maxGap) {
    const groups = [];
    let start = -1;
    let last = -1;
    for (let i = 0; i < values.length; i += 1) {
      if (values[i] >= threshold) {
        if (start < 0) start = i;
        last = i;
      } else if (start >= 0 && i - last > maxGap) {
        groups.push({ start, end: last });
        start = -1;
        last = -1;
      }
    }
    if (start >= 0) groups.push({ start, end: last });
    return groups;
  }

  function getHorizontalGroups(mask, width, height) {
    const raw = new Uint32Array(height);
    for (let y = 0, base = 0; y < height; y += 1, base += width) {
      let count = 0;
      for (let x = 0; x < width; x += 1) count += mask[base + x];
      raw[y] = count;
    }
    const projection = new Uint32Array(height);
    for (let y = 0; y < height; y += 1) {
      projection[y] = Math.max(raw[y], raw[Math.max(0, y - 1)], raw[Math.min(height - 1, y + 1)]);
    }
    const groups = groupProjection(projection, Math.max(12, width * 0.16), 2).map(({ start, end }) => {
      let weightedY = 0;
      let weight = 0;
      let maxCount = 0;
      for (let y = start; y <= end; y += 1) {
        const rowWeight = Math.max(raw[y], 1);
        weightedY += y * rowWeight;
        weight += rowWeight;
        maxCount = Math.max(maxCount, raw[y]);
      }
      return { y: weightedY / weight, start, end, strength: maxCount / width };
    });

    for (const group of groups) {
      const columnHits = new Uint8Array(width);
      const fromY = Math.max(0, Math.floor(group.y) - 2);
      const toY = Math.min(height - 1, Math.ceil(group.y) + 2);
      for (let y = fromY; y <= toY; y += 1) {
        const base = y * width;
        for (let x = 0; x < width; x += 1) columnHits[x] |= mask[base + x];
      }
      const intervals = [];
      let intervalStart = -1;
      for (let x = 0; x <= width; x += 1) {
        const dark = x < width && columnHits[x] === 1;
        if (dark && intervalStart < 0) intervalStart = x;
        if (!dark && intervalStart >= 0) {
          const intervalEnd = x;
          if (intervalEnd - intervalStart >= Math.max(6, width * 0.035)) intervals.push([intervalStart, intervalEnd]);
          intervalStart = -1;
        }
      }
      group.intervals = intervals;
      group.left = intervals.length ? Math.min(...intervals.map((range) => range[0])) : null;
      group.right = intervals.length ? Math.max(...intervals.map((range) => range[1])) : null;
      group.span = group.left === null ? 0 : group.right - group.left;
    }
    return groups;
  }

  function percentile(values, fraction) {
    const sorted = values.slice().sort((a, b) => a - b);
    if (!sorted.length) return NaN;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(fraction * (sorted.length - 1))))];
  }

  function makeCandidate(groups, indices, imageWidth) {
    if (indices.length !== 10) return null;
    const selected = indices.map((index) => groups[index]);
    const first = selected[0].y;
    const last = selected[9].y;
    const step = (last - first) / 9;
    if (!(step >= 5)) return null;
    const residuals = selected.map((group, index) => group.y - (first + index * step));
    const rms = Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / residuals.length);
    const regularity = Math.max(0, 1 - rms / Math.max(2, step * 0.13));
    const spans = selected.map((group) => group.span).filter((span) => span > 0);
    if (spans.length < 8) return null;
    const medianSpan = percentile(spans, 0.5);
    const horizontalCoverage = Math.min(1, Math.max(0, (medianSpan / imageWidth - 0.14) / 0.55));
    const leftValues = selected.map((group) => group.left).filter(isFiniteNumber);
    const rightValues = selected.map((group) => group.right).filter(isFiniteNumber);
    if (leftValues.length < 8 || rightValues.length < 8) return null;
    const x = percentile(leftValues, 0.1);
    const right = percentile(rightValues, 0.9);
    const width = right - x;
    const height = last - first;
    const ratio = width / height;
    if (!(width >= imageWidth * 0.2 && height >= 45 && ratio >= 1.2 && ratio <= 4.5)) return null;
    const shape = Math.max(0, 1 - Math.abs(Math.log(ratio / 1.9)) / 1.35);
    const strength = percentile(selected.map((group) => group.strength), 0.5);
    const confidence = Math.max(0, Math.min(1,
      0.48 * regularity + 0.29 * horizontalCoverage + 0.18 * shape + 0.05 * Math.min(1, strength / 0.5)));
    if (confidence < 0.62) return null;
    return {
      rect: { x, y: first, width, height },
      confidence,
      step,
      lineYs: selected.map((group) => group.y),
      medianSpan
    };
  }

  function findGridCandidates(groups, imageWidth, imageHeight) {
    const candidates = [];
    for (let start = 0; start < groups.length; start += 1) {
      for (let end = start + 9; end < groups.length; end += 1) {
        const step = (groups[end].y - groups[start].y) / 9;
        if (step < 5 || step > imageHeight / 8) continue;
        const tolerance = Math.max(2.5, step * 0.16);
        const indices = [];
        let previous = start - 1;
        let valid = true;
        for (let line = 0; line <= 9; line += 1) {
          const expected = groups[start].y + line * step;
          let best = -1;
          let distance = Infinity;
          for (let index = previous + 1; index <= end; index += 1) {
            const currentDistance = Math.abs(groups[index].y - expected);
            if (currentDistance < distance) {
              best = index;
              distance = currentDistance;
            }
            if (groups[index].y > expected + tolerance) break;
          }
          if (best < 0 || distance > tolerance || (line === 9 && best !== end)) {
            valid = false;
            break;
          }
          indices.push(best);
          previous = best;
        }
        if (!valid || indices[0] !== start || indices[9] !== end) continue;
        const candidate = makeCandidate(groups, indices, imageWidth);
        if (candidate) candidates.push(candidate);
      }
    }
    return candidates;
  }

  function overlapRatio(a, b) {
    const top = Math.max(a.rect.y, b.rect.y);
    const bottom = Math.min(a.rect.y + a.rect.height, b.rect.y + b.rect.height);
    const overlap = Math.max(0, bottom - top);
    return overlap / Math.min(a.rect.height, b.rect.height);
  }

  function detectBoards(imageData) {
    const image = readImage(imageData);
    const mask = buildDarkMask(image);
    const groups = getHorizontalGroups(mask, image.width, image.height);
    const candidates = findGridCandidates(groups, image.width, image.height)
      .sort((a, b) => b.confidence - a.confidence);
    const chosen = [];
    for (const candidate of candidates) {
      if (chosen.some((item) => overlapRatio(candidate, item) > 0.6)) continue;
      chosen.push(candidate);
      if (chosen.length === 2) break;
    }
    return chosen.sort((a, b) => a.rect.y - b.rect.y).map((candidate) => ({
      x: candidate.rect.x,
      y: candidate.rect.y,
      width: candidate.rect.width,
      height: candidate.rect.height,
      confidence: candidate.confidence
    }));
  }

  function cropCells(rect, path, width, height) {
    if (!rect || !['x', 'y', 'width', 'height'].every((key) => isFiniteNumber(rect[key])) ||
        rect.width <= 0 || rect.height <= 0) throw new TypeError('rect must be a positive image rectangle');
    if (!Array.isArray(path) || path.length !== CELL_COUNT || path.some((point) => !point ||
        !Number.isInteger(point.x) || !Number.isInteger(point.y) || point.x < 0 || point.x >= GRID_SIZE || point.y < 0 || point.y >= GRID_SIZE)) {
      throw new TypeError('path must contain 49 coordinates on a 9 by 9 grid');
    }
    const maxWidth = width === undefined ? Infinity : width;
    const maxHeight = height === undefined ? Infinity : height;
    if (!(maxWidth > 0) || !(maxHeight > 0)) throw new TypeError('image dimensions must be positive');
    const cellWidth = rect.width / GRID_SIZE;
    const cellHeight = rect.height / GRID_SIZE;
    return path.map((point, id) => {
      const insetX = cellWidth * 0.04;
      const insetY = cellHeight * 0.04;
      const left = rect.x + point.x * cellWidth + insetX;
      const top = rect.y + point.y * cellHeight + insetY;
      const right = rect.x + (point.x + 1) * cellWidth - insetX;
      const bottom = rect.y + (point.y + 1) * cellHeight - insetY;
      const x = Math.max(0, Math.min(maxWidth, left));
      const y = Math.max(0, Math.min(maxHeight, top));
      const clippedRight = Math.max(x, Math.min(maxWidth, right));
      const clippedBottom = Math.max(y, Math.min(maxHeight, bottom));
      return { id, x, y, width: clippedRight - x, height: clippedBottom - y };
    });
  }

  function normalizeText(text) {
    if (typeof text !== 'string') throw new TypeError('recognized text must be a string');
    let cleaned = text
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200c\u200d\ufeff]/g, '')
      .split('\n')
      .map((line) => line.replace(/[\t\f\v ]+/g, ' ').trim())
      .join('\n');
    let previous;
    do {
      previous = cleaned;
      cleaned = cleaned.replace(/([\u3400-\u4dbf\u4e00-\u9fff]) +(?=[\u3400-\u4dbf\u4e00-\u9fff])/g, '$1');
    } while (cleaned !== previous);
    return Array.from(cleaned.trim()).slice(0, MAX_TEXT).join('');
  }

  function parseAmount(value) {
    if (/^[1-5]$/.test(value)) return Number(value);
    const amounts = { '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5 };
    return amounts[value] || 0;
  }

  function inferEffect(text) {
    if (typeof text !== 'string') return { kind: 'challenge', amount: 1 };
    const value = normalizeText(text).replace(/\s+/g, '');
    let match = value.match(/^前进([1-5一二两三四五])格(?:并执行)?[。！!]?$/);
    if (match) return { kind: 'forward', amount: parseAmount(match[1]) };
    match = value.match(/^后退([1-5一二两三四五])格(?:并执行)?[。！!]?$/);
    if (match) return { kind: 'back', amount: parseAmount(match[1]) };
    if (/^(?:停一轮|暂停一轮|停止一轮|停止1轮|跳过一轮|跳过1轮|跳过一回合|休息一轮)[。！]?$/u.test(value)) {
      return { kind: 'skip', amount: 1 };
    }
    if (/^(?:回到原点|回到起点|返回起点|返回原点)[。！]?$/u.test(value)) return { kind: 'reset', amount: 1 };
    return { kind: 'challenge', amount: 1 };
  }

  function buildTiles(recognitions, existingBoard) {
    if (!Array.isArray(recognitions)) throw new TypeError('recognitions must be an array');
    if (!Array.isArray(existingBoard) || existingBoard.length !== CELL_COUNT) {
      throw new TypeError('existingBoard must contain 49 tiles');
    }
    const seen = new Set();
    const normalizedRecords = [];
    for (const record of recognitions) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('recognition record must be an object');
      if (!Number.isInteger(record.id) || record.id < 0 || record.id >= CELL_COUNT) throw new TypeError('recognition id must be from 0 to 48');
      if (seen.has(record.id)) throw new TypeError(`duplicate recognition id ${record.id}`);
      seen.add(record.id);
      if (typeof record.text !== 'string') throw new TypeError(`recognition text for id ${record.id} must be a string`);
      if (Array.from(record.text).length > 1000) throw new RangeError(`recognition text for id ${record.id} is too long`);
      if (!isFiniteNumber(record.confidence) || record.confidence < 0 || record.confidence > 1) {
        throw new TypeError(`recognition confidence for id ${record.id} must be between 0 and 1`);
      }
      normalizedRecords.push({ id: record.id, text: normalizeText(record.text), confidence: record.confidence });
    }

    const tiles = existingBoard.map((tile, id) => {
      if (!tile || typeof tile !== 'object' || Array.isArray(tile)) throw new TypeError(`existing tile ${id} is invalid`);
      return { ...tile, id };
    });
    let recognizedCount = 0;
    let emptyCount = 0;
    let lowConfidenceCount = 0;
    for (const record of normalizedRecords) {
      if (record.confidence < LOW_CONFIDENCE) lowConfidenceCount += 1;
      if (!record.text) {
        emptyCount += 1;
        continue;
      }
      recognizedCount += 1;
      const tile = tiles[record.id];
      tile.text = record.text;
      if (record.id === 0 || record.id === CELL_COUNT - 1) continue;
      const effect = inferEffect(record.text);
      tile.kind = effect.kind;
      tile.amount = effect.amount;
      const firstLine = record.text.split('\n')[0].trim();
      tile.title = Array.from(firstLine).slice(0, 20).join('');
    }
    return { tiles, recognizedCount, emptyCount, lowConfidenceCount };
  }

  return Object.freeze({ detectBoards, cropCells, normalizeText, inferEffect, buildTiles });
});
