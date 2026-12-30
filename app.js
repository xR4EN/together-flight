(() => {
  'use strict';
  const G = window.FlightGame;
  const $ = (id) => document.getElementById(id);
  const STORAGE_KEY = 'together-flight-v1';
  const SCHEMA = 'together-flight/1';
  const END = G.PATH.length - 1;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const icons = {
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 16 5-5 5 5 3-3 5 5"/>',
    plane: '<path d="m22 2-7 20-4-9-9-4L22 2ZM11 13 22 2"/>',
    book: '<path d="M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v15"/>',
    pencil: '<path d="m16 3 5 5M3 21l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L4 16l-1 5Z"/>',
    muted: '<path d="M11 4 6 8H2v8h4l5 4V4Zm6 5 5 6m0-6-5 6"/>',
    sound: '<path d="M11 4 6 8H2v8h4l5 4V4Zm5 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M3 16v5h18v-5"/>',
    restart: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>',
    history: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6m3-4v6l4 2"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    flag: '<path d="M5 22V3m0 1c5-5 9 5 15 0v10c-6 5-10-5-15 0"/>',
    star: '<path d="m12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1 3-7Z"/>',
  };
  const svg = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.star}</svg>`;
  document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = svg(node.dataset.icon); });
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const blankDocument = () => ({
    schema: SCHEMA, activeIndex: 0, sound: false,
    boards: [0, 1].map(() => ({ tiles: G.makeBoard(), names: ['小太阳', '小月亮'], game: null })),
  });
  let data = blankDocument();
  let editing = false;
  let busy = false;
  let editingIndex = null;
  let setupMode = 'start';
  let toastTimeout;
  let timerInterval;
  let timerRemaining = 30;
  let timerDeadline = 0;
  let audioContext;
  let confirmCallback;
  let storageAvailable = true;
  const currentBoard = () => data.boards[data.activeIndex];
  const game = () => currentBoard().game;
  const tiles = () => currentBoard().tiles;
  const names = () => game()?.players.map((p) => p.name) || currentBoard().names;
  const number = (index) => String(index + 1).padStart(2, '0');
  const kindName = (kind) => ({ start: '出发格', challenge: '互动挑战', forward: '向前移动', back: '向后移动', skip: '停一轮', reset: '返回起点', finish: '终点' })[kind];
  const tileName = (tile) => tile.title || (tile.kind === 'challenge' ? `第 ${number(tile.id)} 格` : kindName(tile.kind));
  const direction = (index) => {
    const a = G.PATH[index], b = G.PATH[index + 1];
    return !b ? '✦' : b.x > a.x ? '→' : b.x < a.x ? '←' : b.y > a.y ? '↓' : '↑';
  };

  function normalizeDocument(input) {
    if (!input || input.schema !== SCHEMA || !Array.isArray(input.boards) || input.boards.length !== 2) throw Error('请选择此游戏导出的双棋盘 JSON 文件。');
    return {
      schema: SCHEMA,
      activeIndex: input.activeIndex === 1 ? 1 : 0,
      sound: input.sound === true,
      boards: input.boards.map((board) => {
        if (!board || typeof board !== 'object') throw Error('棋盘格式不正确。');
        const boardTiles = G.validateBoard(board.tiles);
        const boardNames = G.createGame(board.names || ['小太阳', '小月亮']).players.map((p) => p.name);
        return { tiles: boardTiles, names: boardNames, game: board.game == null ? null : G.validateGame(board.game, boardTiles) };
      }),
    };
  }
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) data = normalizeDocument(JSON.parse(stored));
    else if (window.FlightInitialDocument) {
      data = normalizeDocument(window.FlightInitialDocument);
      save();
    }
  } catch (error) {
    storageAvailable = false;
    $('storage-warning').textContent = '未能读取本地记录。当前可以正常游玩，建议编辑后导出备份；旧记录未被覆盖。';
    $('storage-warning').hidden = false;
  }
  function save() {
    if (!storageAvailable) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
    catch (error) {
      storageAvailable = false;
      $('storage-warning').textContent = '浏览器无法保存记录。当前进度仍在，关闭前请用「编辑棋盘 → 导出」备份。';
      $('storage-warning').hidden = false;
    }
  }
  function toast(message) {
    clearTimeout(toastTimeout);
    $('toast').textContent = message;
    $('toast').hidden = false;
    toastTimeout = setTimeout(() => { $('toast').hidden = true; }, 3500);
  }
  function announce(message) { $('announcement').textContent = message; }
  function randomInt(max) {
    const values = new Uint32Array(1);
    const ceiling = Math.floor(0x100000000 / max) * max;
    do { crypto.getRandomValues(values); } while (values[0] >= ceiling);
    return values[0] % max;
  }
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function beep(frequency = 500, duration = 0.06, volume = 0.04) {
    if (!data.sound) return;
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioContext.state === 'suspended') audioContext.resume();
      const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
      oscillator.type = 'sine'; oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
      oscillator.connect(gain); gain.connect(audioContext.destination);
      oscillator.start(); oscillator.stop(audioContext.currentTime + duration);
    } catch { /* Audio is optional; game state is independent. */ }
  }
  function setDice(value) {
    const positions = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
    $('dice-face').replaceChildren(...positions[value].map((point) => {
      const dot = make('span', 'pip');
      dot.style.gridColumn = (point - 1) % 3 + 1;
      dot.style.gridRow = Math.floor((point - 1) / 3) + 1;
      return dot;
    }));
    $('dice').setAttribute('aria-label', `骰子：${value} 点`);
  }
  function cellCenter(position) {
    const tile = $(`tile-${position}`);
    return { x: tile.offsetLeft + tile.offsetWidth / 2, y: tile.offsetTop + tile.offsetHeight / 2 };
  }
  function renderTokens(positions) {
    const state = game();
    const locations = positions || state?.players.map((p) => p.position) || [0, 0];
    const shared = locations[0] === locations[1];
    if ($('token-layer').children.length !== 2) {
      $('token-layer').replaceChildren(make('div', 'token player-one', '1'), make('div', 'token player-two', '2'));
    }
    [...$('token-layer').children].forEach((token, i) => {
      const center = cellCenter(locations[i]);
      token.style.left = `${center.x + (shared ? (i === 0 ? -12 : 12) : 0)}px`;
      token.style.top = `${center.y + 8}px`;
      token.classList.toggle('current', Boolean(state && state.current === i));
    });
    document.querySelectorAll('.tile').forEach((node) => node.classList.toggle('occupied', locations.includes(Number(node.dataset.index))));
  }
  function drawRoute() {
    const points = G.PATH.map((_, i) => { const point = cellCenter(i); return `${point.x},${point.y}`; }).join(' ');
    $('route-line').setAttribute('viewBox', `0 0 ${$('board').clientWidth} ${$('board').clientHeight}`);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('points', points); line.setAttribute('fill', 'none'); line.setAttribute('stroke', '#ccd4bc'); line.setAttribute('stroke-width', '2'); line.setAttribute('stroke-dasharray', '3 5');
    $('route-line').replaceChildren(line);
    renderTokens();
  }
  function renderBoard() {
    const fragment = document.createDocumentFragment();
    tiles().forEach((tile, i) => {
      const node = make('button', `tile ${tile.kind}${!tile.title && !tile.text ? ' empty' : ''}`);
      node.type = 'button'; node.id = `tile-${i}`; node.dataset.index = i;
      node.dataset.tone = String(([5, 0, 2, 4, 1, 3, 5, 0, 3, 1, 4, 5][i % 12] + data.activeIndex) % 6);
      node.style.gridColumn = G.PATH[i].x + 1;
      node.style.gridRow = G.PATH[i].y + 1;
      node.setAttribute('aria-label', `第 ${i + 1} 格，${tile.title || (i === 0 ? '起点' : i === END ? '终点' : '空白格')}，${editing ? '编辑' : '查看'}`);
      node.append(make('span', 'tile-number', number(i)), make('span', 'tile-direction', direction(i)));
      if (['start', 'finish'].includes(tile.kind)) {
        const art = make('span', 'tile-art'); art.innerHTML = svg(tile.kind === 'start' ? 'plane' : 'flag'); node.append(art);
      } else if (tile.kind !== 'challenge') {
        node.append(make('span', 'tile-art', ({ forward: `+${tile.amount}`, back: `−${tile.amount}`, skip: 'Ⅱ', reset: '↺' })[tile.kind]));
      } else if (!tile.title && !tile.text) node.append(make('span', 'empty-mark'));
      if (tile.title || tile.text || tile.kind !== 'challenge') node.append(make('span', 'tile-title', tile.title || (tile.kind === 'challenge' ? tile.text : kindName(tile.kind))));
      node.addEventListener('click', () => { if (!busy) editing ? openEditor(i) : showTile(i, false); });
      fragment.append(node);
    });
    $('tile-layer').replaceChildren(fragment);
    $('board').classList.toggle('is-editing', editing);
    requestAnimationFrame(drawRoute);
  }
  function renderPlayers() {
    const state = game();
    $('players-list').replaceChildren(...names().map((name, i) => {
      const position = state?.players[i].position || 0;
      const row = make('div', `player-row ${i === 0 ? 'one' : 'two'}`);
      row.append(make('div', 'player-avatar', String(i + 1)));
      const info = make('div', 'player-info'); info.append(make('div', 'player-name', name));
      const detail = make('div', 'player-detail');
      detail.append(make('span', '', position === 0 ? '等你起飞' : position === END ? '抵达终点' : `第 ${number(position)} 格`));
      if (state?.phase === 'won' && state.winner === i) detail.append(make('span', 'current-tag', '获胜'));
      else if (state && state.current === i) detail.append(make('span', 'current-tag', '当前回合'));
      else if (state?.players[i].skip) detail.append(make('span', '', '下轮休息'));
      info.append(detail);
      const track = make('div', 'progress-track'), fill = make('div', 'progress-fill'); fill.style.width = `${position / END * 100}%`; track.append(fill); info.append(track); row.append(info);
      const fraction = make('div', 'player-position'); fraction.append(make('strong', '', String(position)), make('span', '', ' / 48 步')); row.append(fraction);
      return row;
    }));
  }
  function renderControls() {
    const state = game();
    $('round-label').textContent = state ? `第 ${state.turn} 回合 · 棋盘${data.activeIndex === 0 ? '一' : '二'}` : '准备好出发了吗';
    $('turn-title').textContent = !state ? '两个人，刚刚好。' : state.phase === 'won' ? `${state.players[state.winner].name}赢啦` : `轮到 ${state.players[state.current].name}`;
    $('turn-description').textContent = !state ? '选好昵称，让骰子决定下一站。' : state.phase === 'won' ? '这段旅程，留下了新的小回忆。' : state.phase === 'awaiting' ? '确认当前格子后，轮到下一位。' : '准备好了吗？下一格见。';
    $('roll-label').textContent = editing ? '编辑完成后继续' : busy ? '正在飞往下一站…' : !state ? '开始我们的游戏' : state.phase === 'won' ? '再玩一局' : state.phase === 'awaiting' ? '查看当前格子' : '掷骰子';
    $('roll-button').disabled = busy || editing;
    $('keyboard-hint').textContent = editing ? '点击棋盘上的格子填写内容' : !state ? '同一台设备，轮流操作' : state.phase === 'ready' ? '也可以按空格键掷骰子' : state.phase === 'won' ? '棋盘内容会保留，随时再出发' : '完成或跳过，都可以继续';
    $('edit-toggle').disabled = busy;
    $('board-one').disabled = busy;
    $('board-two').disabled = busy;
    $('names-button').disabled = busy;
    $('restart-button').disabled = busy || !state;
    document.body.classList.toggle('win-panel', state?.phase === 'won');
    $('board-one').classList.toggle('active', data.activeIndex === 0);
    $('board-two').classList.toggle('active', data.activeIndex === 1);
    $('board-one').setAttribute('aria-pressed', String(data.activeIndex === 0));
    $('board-two').setAttribute('aria-pressed', String(data.activeIndex === 1));
    const visibleLog = (state?.log || []).filter((line) => !/^(前进到第|退回到第)\d+格。$/.test(line)).slice(-8).reverse();
    $('journal').replaceChildren(...(visibleLog.length ? visibleLog.map((line) => make('li', '', line)) : [make('li', 'journal-empty', '每一步小惊喜，都会记在这里。')]));
    if (!busy) setDice(state?.lastRoll || 5);
    $('sound-button').innerHTML = svg(data.sound ? 'sound' : 'muted');
    $('sound-button').setAttribute('aria-label', data.sound ? '关闭音效' : '开启音效');
    $('sound-button').setAttribute('aria-pressed', String(data.sound));
    renderPlayers();
  }
  function render() { renderBoard(); renderControls(); }
  function openDialog(id) {
    document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
    $(id).showModal();
  }
  function confirmation(title, text, label, action) {
    $('confirm-title').textContent = title; $('confirm-text').textContent = text; $('confirm-accept').textContent = label;
    confirmCallback = action; openDialog('confirm-dialog');
  }
  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
  $('confirm-accept').addEventListener('click', () => { const action = confirmCallback; confirmCallback = null; $('confirm-dialog').close(); action?.(); });
  $('confirm-dialog').addEventListener('close', () => { confirmCallback = null; });
  function openSetup(mode) {
    setupMode = mode;
    $('player-one').value = names()[0]; $('player-two').value = names()[1]; $('setup-error').textContent = '';
    $('setup-title').textContent = mode === 'names' ? '今天，怎么称呼你？' : '搭档，请登机。';
    $('setup-description').textContent = mode === 'names' ? '修改昵称后，游戏进度继续保留。' : '写下昵称，就可以开始这段小冒险。';
    $('setup-submit').textContent = mode === 'names' ? '保存昵称' : '一起出发 ↗';
    $('setup-note').textContent = mode === 'names' ? '最多 12 个字，取一个喜欢的名字。' : '随机选出先手，每人轮流掷一次骰子。';
    openDialog('setup-dialog');
  }
  $('setup-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const newNames = [$('player-one').value.trim(), $('player-two').value.trim()];
    if (newNames.some((name) => !name)) { $('setup-error').textContent = '请为两位玩家都填写昵称。'; return; }
    if (newNames[0] === newNames[1]) { $('setup-error').textContent = '用不同的昵称，更容易分清轮到谁。'; return; }
    currentBoard().names = newNames;
    if (setupMode === 'names' && game()) game().players.forEach((player, i) => { player.name = newNames[i]; });
    else if (setupMode !== 'names') {
      currentBoard().game = G.createGame(newNames);
      game().current = randomInt(2);
      game().log.push(`${newNames[game().current]}先手，旅程开始。`);
    }
    save(); $('setup-dialog').close(); render();
    announce(`${names()[game()?.current || 0]}，准备掷骰子。`);
  });
  $('names-button').addEventListener('click', () => openSetup('names'));
  function restart() { confirmation('重新出发？', '当前棋盘的两枚棋子会回到起点，填写的格子内容会保留。另一张棋盘不受影响。', '重新开始', () => { currentBoard().game = null; save(); render(); openSetup('start'); }); }
  $('restart-button').addEventListener('click', restart);
  function ensureVisible(position) {
    const scroller = $('board-scroll'), tile = $(`tile-${position}`);
    const target = tile.offsetLeft - scroller.clientWidth / 2 + tile.offsetWidth / 2;
    scroller.scrollTo({ left: Math.max(0, target), behavior: reducedMotion ? 'instant' : 'smooth' });
  }
  async function takeTurn() {
    if (busy || editing || document.querySelector('dialog[open]')) return;
    if (!game()) { openSetup('start'); return; }
    if (game().phase === 'won') { restart(); return; }
    if (game().phase === 'awaiting') { showTile(game().pending, true); return; }
    const stateBefore = game();
    const value = randomInt(6) + 1;
    let result;
    try { result = G.roll(stateBefore, tiles(), value); }
    catch (error) { toast(`未能掷骰子：${error.message}`); return; }
    busy = true;
    // Persist the complete outcome before animation, so reloading cannot lose a roll.
    currentBoard().game = result.state; save(); renderControls();
    $('dice').classList.add('rolling');
    const locations = stateBefore.players.map((player) => player.position);
    try {
      for (let i = 0; i < (reducedMotion ? 1 : 8); i += 1) { setDice(randomInt(6) + 1); beep(360 + i * 40); await delay(reducedMotion ? 0 : 85); }
      setDice(value); $('dice').classList.remove('rolling');
      announce(`${stateBefore.players[stateBefore.current].name}掷出 ${value} 点。`);
      for (const position of result.steps) {
        locations[stateBefore.current] = position; renderTokens(locations); ensureVisible(position); beep(450 + position * 9, 0.035, 0.025); await delay(reducedMotion ? 0 : 150);
      }
    } finally { busy = false; $('dice').classList.remove('rolling'); renderControls(); renderTokens(); }
    if (game().phase === 'won') showWinner();
    else showTile(game().pending, true);
  }
  $('roll-button').addEventListener('click', takeTurn);
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(event.target.tagName) || event.target.isContentEditable) return;
    event.preventDefault(); takeTurn();
  });
  function stopTimer() { clearInterval(timerInterval); timerInterval = null; }
  function renderTimer() { $('timer-display').textContent = `00:${String(timerRemaining).padStart(2, '0')}`; $('timer-start').textContent = timerInterval ? '暂停' : timerRemaining <= 0 ? '重新计时' : '开始计时'; }
  function resetTimer() { stopTimer(); timerRemaining = 30; renderTimer(); }
  $('timer-start').addEventListener('click', () => {
    if (timerInterval) { stopTimer(); renderTimer(); return; }
    if (!timerRemaining) timerRemaining = 30;
    timerDeadline = Date.now() + timerRemaining * 1000;
    timerInterval = setInterval(() => {
      timerRemaining = Math.max(0, Math.ceil((timerDeadline - Date.now()) / 1000));
      if (!timerRemaining) { stopTimer(); beep(784, .4, .06); announce('计时结束。'); }
      renderTimer();
    }, 200);
    renderTimer();
  });
  $('timer-reset').addEventListener('click', resetTimer);
  $('tile-dialog').addEventListener('close', stopTimer);
  function actionButton(text, primary, handler) { const button = make('button', `button ${primary ? 'primary' : 'secondary'}`, text); button.addEventListener('click', handler); return button; }
  function showTile(index, landing) {
    const tile = tiles()[index];
    resetTimer();
    $('tile-modal-number').textContent = `STOP ${number(index)} / 49 · ${kindName(tile.kind)}`;
    $('tile-modal-title').textContent = tileName(tile);
    const descriptions = { start: '起点也是新的开始。准备好，继续出发。', forward: `向前移动 ${tile.amount} 格，目的格的效果会继续生效。`, back: `向后移动 ${tile.amount} 格，目的格的效果会继续生效。`, skip: '下次轮到你时，休息一回合。', reset: '回到起点，再次出发。', finish: '先到这里的玩家获胜。' };
    $('tile-modal-text').textContent = tile.text || descriptions[tile.kind] || '这一格还留着空白，等你写下自己的小惊喜。';
    $('tile-modal-symbol').className = `modal-symbol ${tile.kind === 'start' || tile.kind === 'finish' ? 'mint' : tile.kind === 'challenge' ? 'coral' : 'butter'}`;
    $('tile-modal-symbol').innerHTML = svg(tile.kind === 'finish' ? 'flag' : tile.kind === 'start' ? 'plane' : tile.kind === 'challenge' ? 'star' : 'restart');
    $('timer-block').hidden = !landing || tile.kind !== 'challenge' || !tile.text;
    $('tile-modal-note').textContent = landing ? `当前玩家：${names()[game().current]} · ${tile.text ? '可以完成，也可以跳过' : '空白格可以直接继续'}` : '点击「编辑棋盘」可以填写内容或设置特殊效果。';
    const actions = [];
    if (landing) {
      if (tile.text) actions.push(actionButton('跳过这格', false, () => finishTurn(true)));
      actions.push(actionButton(tile.text ? '完成，下一位' : '继续，下一位', true, () => finishTurn(false)));
    } else actions.push(actionButton('知道了', true, () => $('tile-dialog').close()));
    $('tile-modal-actions').replaceChildren(...actions);
    openDialog('tile-dialog');
  }
  function finishTurn(skipped) {
    if (!game() || game().phase !== 'awaiting') return;
    const playerName = names()[game().current];
    const previousLogLength = game().log.length;
    const next = G.confirmTurn(game());
    next.log.push(`${playerName}${skipped ? '跳过了这一格' : '完成了本次停靠'}。`);
    next.log = next.log.slice(-30); currentBoard().game = next;
    save(); $('tile-dialog').close(); renderControls(); renderTokens();
    const skippedTurns = next.log.slice(Math.max(0, previousLogLength - 2)).filter((line) => line.includes('跳过本回合'));
    if (skippedTurns.length) toast(skippedTurns.join(''));
    announce(`轮到 ${names()[next.current]} 掷骰子。`);
  }
  function showWinner() {
    const winner = names()[game().winner];
    $('tile-modal-number').textContent = 'WE MADE IT';
    $('tile-modal-title').textContent = `${winner}，到站啦。`;
    $('tile-modal-text').textContent = '先抵达终点，赢下这场小冒险。给彼此一个击掌，再约下一趟旅程。';
    $('tile-modal-symbol').className = 'modal-symbol butter'; $('tile-modal-symbol').innerHTML = svg('flag');
    $('timer-block').hidden = true; $('tile-modal-note').textContent = '你的棋盘内容已保留。';
    $('tile-modal-actions').replaceChildren(actionButton('看看棋盘', false, () => $('tile-dialog').close()), actionButton('再玩一局', true, () => { $('tile-dialog').close(); restart(); }));
    openDialog('tile-dialog'); announce(`${winner}抵达终点，赢得游戏。`);
    beep(660, .16); setTimeout(() => beep(880, .3), 180);
    if (!reducedMotion) {
      const confetti = make('div', 'winner-confetti'); confetti.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 38; i++) { const piece = make('i'); piece.style.left = `${Math.random() * 100}%`; piece.style.background = ['#cc5c47', '#95ab82', '#b9a1cb', '#e1c584'][i % 4]; piece.style.animationDelay = `${Math.random() * .6}s`; confetti.append(piece); }
      document.body.append(confetti); setTimeout(() => confetti.remove(), 3600);
    }
  }
  function setEditing(value) {
    if (busy) return;
    editing = value; $('edit-banner').hidden = !value;
    $('edit-toggle').setAttribute('aria-pressed', String(value));
    $('edit-toggle').lastElementChild.textContent = value ? '退出编辑' : '编辑棋盘';
    render();
  }
  $('edit-toggle').addEventListener('click', () => setEditing(!editing));
  $('edit-done').addEventListener('click', () => { setEditing(false); toast('棋盘已保存，继续旅程吧。'); });
  function updateEditorKind() {
    const kind = $('tile-kind').value;
    $('amount-field').hidden = !['forward', 'back'].includes(kind);
    $('tile-amount').required = ['forward', 'back'].includes(kind);
  }
  function openEditor(index) {
    editingIndex = index; const tile = tiles()[index];
    $('editor-number').textContent = `棋盘${data.activeIndex === 0 ? '一' : '二'} · 第 ${number(index)} 格 / 49`;
    $('tile-kind').value = tile.kind;
    const endpoint = index === 0 || index === END;
    $('tile-kind').disabled = endpoint;
    [...$('tile-kind').options].forEach((option) => { option.hidden = !endpoint && ['start', 'finish'].includes(option.value); });
    $('tile-title').value = tile.title; $('tile-text').value = tile.text; $('tile-amount').value = tile.amount;
    $('text-count').textContent = `${tile.text.length} / 180`; $('editor-error').textContent = '';
    updateEditorKind(); openDialog('editor-dialog');
  }
  $('tile-kind').addEventListener('change', updateEditorKind);
  $('tile-text').addEventListener('input', () => { $('text-count').textContent = `${$('tile-text').value.length} / 180`; });
  $('editor-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const updated = tiles().map((tile) => ({ ...tile }));
    updated[editingIndex] = { ...updated[editingIndex], kind: $('tile-kind').value, title: $('tile-title').value, text: $('tile-text').value, amount: Number($('tile-amount').value) || 2 };
    try { currentBoard().tiles = G.validateBoard(updated); }
    catch (error) { $('editor-error').textContent = error.message; return; }
    save(); $('editor-dialog').close(); renderBoard(); toast(`第 ${number(editingIndex)} 格已保存`);
  });
  [0, 1].forEach((index) => $(index ? 'board-two' : 'board-one').addEventListener('click', () => {
    if (busy || data.activeIndex === index) return;
    data.activeIndex = index; save(); render();
    requestAnimationFrame(() => ensureVisible(game()?.players[game().current].position || 0));
    announce(`已切换到棋盘${index ? '二' : '一'}，共 49 格。`);
  }));
  $('restore-button').addEventListener('click', () => confirmation('恢复为空白棋盘？', '仅清空当前棋盘填写的文字和设置的效果，49 格路线与当前游戏进度保留。建议先导出一份备份。', '恢复空白', () => { currentBoard().tiles = G.makeBoard(); save(); render(); toast('当前棋盘已恢复为空白。'); }));
  $('export-button').addEventListener('click', () => {
    const json = JSON.stringify({ ...data, exportedAt: new Date().toISOString() }, null, 2);
    const filename = `一起飞行_双棋盘备份_${new Date().toLocaleDateString('sv-SE')}.json`;
    if (window.FlightAndroid?.exportBackup) {
      try { window.FlightAndroid.exportBackup(filename, json); }
      catch { toast('未能打开备份保存位置，请重试。'); }
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('已导出两张棋盘和各自进度。');
  });
  window.addEventListener('flight-backup-result', (event) => {
    if (event.detail?.ok) toast('两张棋盘和进度已保存到所选位置。');
    else if (!event.detail?.cancelled) toast('备份保存失败，请选择其他位置重试。');
  });
  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0]; $('import-file').value = '';
    if (!file) return;
    if (file.size > 512 * 1024) { toast('文件过大，请选择小于 512 KB 的棋盘 JSON。'); return; }
    try {
      const imported = normalizeDocument(JSON.parse(await file.text()));
      confirmation('载入这份棋盘备份？', '这会替换当前两张棋盘的文字、效果和游戏进度。需要保留当前内容时，请先取消并导出。', '载入备份', () => { data = imported; save(); render(); toast('两张棋盘已载入。'); });
    } catch (error) { toast(`导入失败：${error.message}`); }
  });
  $('image-import-button').addEventListener('click', () => {
    if (busy) return;
    window.FlightImageUI.open({
      boards: data.boards.map((board) => board.tiles.map((tile) => ({ ...tile }))),
      activeIndex: data.activeIndex,
      onApply(updates) {
        const checked = updates.map((update) => ({ index: update.index, tiles: G.validateBoard(update.tiles) }));
        checked.forEach((update) => { data.boards[update.index].tiles = update.tiles; });
        save(); render(); toast(`已导入 ${checked.length} 张棋盘的图片文字。`);
      },
    });
  });
  $('rules-button').addEventListener('click', () => openDialog('rules-dialog'));
  $('sound-button').addEventListener('click', () => { data.sound = !data.sound; save(); renderControls(); beep(600, .12); });
  new ResizeObserver(() => { if ($('tile-0')) drawRoute(); }).observe($('board'));
  render();
  requestAnimationFrame(() => ensureVisible(game()?.players[game().current].position || 0));
})();
