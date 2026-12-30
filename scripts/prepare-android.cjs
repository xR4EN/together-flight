const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const G = require('../engine.js');
const root = path.resolve(__dirname, '..');

function validateSeed(input) {
  if (!input || input.schema !== 'together-flight/1' || !Array.isArray(input.boards) || input.boards.length !== 2) {
    throw Error('需要此游戏导出的双棋盘 JSON 备份。');
  }
  return {
    schema: 'together-flight/1', activeIndex: input.activeIndex === 1 ? 1 : 0, sound: input.sound === true,
    boards: input.boards.map(board => {
      if (!board || typeof board !== 'object') throw Error('棋盘格式不正确。');
      const tiles = G.validateBoard(board.tiles);
      const names = G.createGame(board.names || ['小太阳', '小月亮']).players.map(p => p.name);
      return { tiles, names, game: board.game == null ? null : G.validateGame(board.game, tiles) };
    }),
  };
}

function prepare({ seedPath, output = path.join(root, 'android/app/src/main/assets/www') } = {}) {
  let seed = null, seedHash = null;
  if (seedPath) {
    const bytes = fs.readFileSync(seedPath);
    if (bytes.length > 512 * 1024) throw Error('棋盘备份不能超过 512 KB。');
    seed = validateSeed(JSON.parse(bytes.toString('utf8')));
    seedHash = crypto.createHash('sha256').update(bytes).digest('hex');
  }
  fs.mkdirSync(path.join(output, 'vendor'), { recursive: true });
  const files = ['styles.css', 'favicon.svg', 'engine.js', 'app.js', 'image-import-core.js', 'image-import-ui.js', 'ocr-runtime.js', 'vendor/ocr-assets.js'];
  for (const file of files) fs.copyFileSync(path.join(root, file), path.join(output, file));
  const escapedSeed = JSON.stringify(seed).replace(/[<>&\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(path.join(output, 'default-board.js'), `window.FlightInitialDocument = ${escapedSeed};\n`);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    .replace('<script src="app.js" defer></script>', '<script src="default-board.js" defer></script>\n  <script src="app.js" defer></script>')
    .replace('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"');
  fs.writeFileSync(path.join(output, 'index.html'), html);
  const manifest = {
    seeded: Boolean(seed), seedSha256: seedHash,
    boards: seed?.boards.map(board => ({ cells: board.tiles.length, filled: board.tiles.filter(t => t.title || t.text).length, hasGame: Boolean(board.game) })) || [],
    files: ['index.html', 'default-board.js', ...files].map(file => {
      const bytes = fs.readFileSync(path.join(output, file));
      return { path: file, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    }),
  };
  fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'artifacts/android-assets-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length && (args[0] !== '--seed' || !args[1] || args.length !== 2)) throw Error('用法：node scripts/prepare-android.cjs [--seed /绝对路径/棋盘备份.json]');
  const manifest = prepare({ seedPath: args[1] });
  console.log(JSON.stringify({ output: 'android/app/src/main/assets/www', seeded: manifest.seeded, boards: manifest.boards }));
}
module.exports = { prepare, validateSeed };
