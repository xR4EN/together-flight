(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FlightGame = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const COLS = 9;
  const FINISH = 48;
  const KINDS = new Set(['start', 'challenge', 'forward', 'back', 'skip', 'reset', 'finish']);

  function buildPath() {
    const path = [];
    const pushLine = (x1, y1, x2, y2) => {
      const dx = Math.sign(x2 - x1);
      const dy = Math.sign(y2 - y1);
      let x = x1;
      let y = y1;
      while (true) {
        path.push({ x, y });
        if (x === x2 && y === y2) break;
        x += dx;
        y += dy;
      }
    };

    pushLine(8, 8, 0, 8);
    pushLine(0, 7, 0, 0);
    pushLine(1, 0, 8, 0);
    pushLine(8, 1, 8, 6);
    pushLine(7, 6, 2, 6);
    pushLine(2, 5, 2, 2);
    pushLine(3, 2, 6, 2);
    pushLine(6, 3, 6, 4);
    pushLine(5, 4, 4, 4);
    return path;
  }

  const PATH = buildPath().map((cell) => Object.freeze(cell));
  Object.freeze(PATH);

  function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  function cleanText(value, maxLength, multiline = false) {
    const pattern = multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g;
    return Array.from(value.replace(/\r\n?/g, "\n").replace(pattern, "").trim()).slice(0, maxLength).join("");
  }

  function cleanName(value, fallback) {
    if (typeof value !== 'string') throw new TypeError('玩家名称必须是字符串');
    return cleanText(value, 12) || fallback;
  }

  function validateBoard(input) {
    if (!Array.isArray(input) || input.length !== FINISH + 1) {
      throw new TypeError(`棋盘必须恰好包含${FINISH + 1}格`);
    }
    const board = input.map((entry, index) => {
      if (!isPlainObject(entry)) throw new TypeError(`第${index + 1}格格式无效`);
      if (entry.id !== index) throw new TypeError(`第${index + 1}格编号无效`);
      if (typeof entry.kind !== 'string' || !KINDS.has(entry.kind)) {
        throw new TypeError(`第${index + 1}格类型无效`);
      }
      if (typeof entry.title !== 'string' || typeof entry.text !== 'string') {
        throw new TypeError(`第${index + 1}格文字无效`);
      }
      const title = cleanText(entry.title, 20);
      const text = cleanText(entry.text, 180, true);
      if (!Number.isInteger(entry.amount) || entry.amount < 1 || entry.amount > 5) {
        throw new TypeError(`第${index + 1}格效果数值必须为1到5的整数`);
      }
      return { id: index, kind: entry.kind, title, text, amount: entry.amount };
    });

    if (board[0].kind !== 'start' || board[FINISH].kind !== 'finish') {
      throw new TypeError('起点必须在第1格，终点必须在第49格');
    }
    for (let i = 1; i < FINISH; i += 1) {
      if (board[i].kind === 'start' || board[i].kind === 'finish') {
        throw new TypeError('棋盘只能有一个起点和一个终点');
      }
    }
    return board;
  }

  function makeBoard() {
    const board = PATH.map((_, index) => {
      if (index === 0) return { id: index, kind: 'start', title: '起点', text: '', amount: 2 };
      if (index === FINISH) return { id: index, kind: 'finish', title: '终点', text: '', amount: 2 };
      return { id: index, kind: 'challenge', title: '', text: '', amount: 2 };
    });
    return validateBoard(board);
  }

  function createGame(names) {
    if (!Array.isArray(names) || names.length !== 2) {
      throw new TypeError('游戏需要恰好两名玩家');
    }
    return {
      players: names.map((name, index) => ({
        name: cleanName(name, `玩家${index + 1}`),
        position: 0,
        skip: 0
      })),
      current: 0,
      turn: 1,
      phase: 'ready',
      winner: null,
      lastRoll: null,
      pending: null,
      log: []
    };
  }

  function validateGameShape(input) {
    if (!isPlainObject(input) || !Array.isArray(input.players) || input.players.length !== 2) {
      throw new TypeError('游戏存档格式无效');
    }
    const players = input.players.map((player, index) => {
      if (!isPlainObject(player)) throw new TypeError(`玩家${index + 1}存档无效`);
      if (!Number.isInteger(player.position) || player.position < 0 || player.position > FINISH) {
        throw new TypeError(`玩家${index + 1}位置无效`);
      }
      if (!Number.isInteger(player.skip) || player.skip < 0 || player.skip > 30) {
        throw new TypeError(`玩家${index + 1}跳过回合数无效`);
      }
      return {
        name: cleanName(player.name, `玩家${index + 1}`),
        position: player.position,
        skip: player.skip
      };
    });

    if (!Number.isInteger(input.current) || input.current < 0 || input.current > 1) {
      throw new TypeError('当前玩家编号无效');
    }
    if (!Number.isInteger(input.turn) || input.turn < 1 || input.turn > 1000000) {
      throw new TypeError('回合数无效');
    }
    if (!['ready', 'awaiting', 'won'].includes(input.phase)) throw new TypeError('游戏阶段无效');
    const winner = input.winner;
    if (winner !== null && (!Number.isInteger(winner) || winner < 0 || winner > 1)) {
      throw new TypeError('获胜玩家编号无效');
    }
    const lastRoll = input.lastRoll;
    if (lastRoll !== null && (!Number.isInteger(lastRoll) || lastRoll < 1 || lastRoll > 6)) {
      throw new TypeError('上次掷骰结果无效');
    }
    const pending = input.pending;
    if (pending !== null && (!Number.isInteger(pending) || pending < 0 || pending > FINISH)) {
      throw new TypeError('待确认格子无效');
    }

    if (!Array.isArray(input.log)) throw new TypeError('游戏记录格式无效');
    const log = input.log.map((line) => {
      if (typeof line !== 'string') throw new TypeError('游戏记录内容无效');
      return cleanText(line, 180);
    }).filter(Boolean).slice(-30);

    if (input.phase === 'ready' && (winner !== null || pending !== null)) {
      throw new TypeError('准备阶段不能有获胜者或待确认格');
    }
    if (input.phase === 'awaiting' && (winner !== null || pending !== players[input.current].position || pending === FINISH)) {
      throw new TypeError('待确认状态与当前玩家位置不符');
    }
    if (input.phase === 'won' && (winner !== input.current || pending !== null || players[winner].position !== FINISH)) {
      throw new TypeError('获胜状态无效');
    }
    if (input.phase !== 'won' && players.some((player) => player.position === FINISH)) {
      throw new TypeError('只有获胜玩家可以位于终点');
    }

    return {
      players,
      current: input.current,
      turn: input.turn,
      phase: input.phase,
      winner,
      lastRoll,
      pending,
      log
    };
  }

  function validateGame(input, board) {
    validateBoard(board);
    return validateGameShape(input);
  }

  function appendEvents(state, events) {
    state.log = state.log.concat(events.map((event) => cleanText(event, 180))).filter(Boolean).slice(-30);
  }

  function roll(inputState, inputBoard, value) {
    if (!Number.isInteger(value) || value < 1 || value > 6) throw new RangeError('骰子点数必须是1到6的整数');
    const board = validateBoard(inputBoard);
    const state = validateGameShape(inputState);
    if (state.phase !== 'ready') throw new TypeError('当前阶段不能掷骰');

    const events = [];
    const steps = [];
    const player = state.players[state.current];
    state.lastRoll = value;
    const firstDestination = Math.min(FINISH, player.position + value);
    for (let next = player.position + 1; next <= firstDestination; next += 1) {
      player.position = next;
      steps.push(next);
      events.length === 0 && events.push(`${player.name}掷出${value}点。`);
      events.push(`前进到第${next + 1}格。`);
    }

    let effectCount = 0;
    const visited = new Set();
    while (true) {
      const tile = board[player.position];
      if (tile.kind === 'finish') {
        state.phase = 'won';
        state.winner = state.current;
        state.pending = null;
        events.push(`${player.name}抵达终点，赢得游戏！`);
        break;
      }

      if (tile.kind === 'forward' || tile.kind === 'back') {
        if (visited.has(player.position) || effectCount >= 12) {
          state.phase = 'awaiting';
          state.pending = player.position;
          events.push('特殊格连续触发已停止，请确认回合。');
          break;
        }
        visited.add(player.position);
        effectCount += 1;
        const direction = tile.kind === 'forward' ? 1 : -1;
        const destination = Math.max(0, Math.min(FINISH, player.position + direction * tile.amount));
        events.push(tile.kind === 'forward' ? `顺风前进${tile.amount}格。` : `稍作调整，后退${tile.amount}格。`);
        if (direction > 0) {
          for (let next = player.position + 1; next <= destination; next += 1) {
            player.position = next;
            steps.push(next);
            events.push(`前进到第${next + 1}格。`);
          }
        } else {
          for (let next = player.position - 1; next >= destination; next -= 1) {
            player.position = next;
            steps.push(next);
            events.push(`退回到第${next + 1}格。`);
          }
        }
        continue;
      }

      if (tile.kind === 'reset') {
        player.position = 0;
        steps.push(0);
        events.push('重新出发，回到起点。');
        events.push('停在起点，请确认回合。');
      } else if (tile.kind === 'skip') {
        player.skip = Math.min(30, player.skip + 1);
        events.push(`${player.name}下次轮到时休息一回合。`);
      } else if (tile.kind === 'challenge') {
        events.push(tile.title || tile.text ? `停在「${tile.title || `第${tile.id + 1}格`}」${tile.text ? `：${tile.text}` : "。"}` : `${player.name}停在第${tile.id + 1}格。`);
      } else {
        events.push('停在起点，请确认回合。');
      }
      state.phase = 'awaiting';
      state.pending = player.position;
      break;
    }

    appendEvents(state, events);
    return { state, steps, events };
  }

  function confirmTurn(inputState) {
    const state = validateGameShape(inputState);
    if (state.phase !== 'awaiting') throw new TypeError('当前阶段没有待确认回合');

    const events = [];
    let attempts = 0;
    do {
      state.current = 1 - state.current;
      state.turn += 1;
      const player = state.players[state.current];
      if (player.skip > 0) {
        player.skip -= 1;
        events.push(`${player.name}跳过本回合休息。`);
        attempts += 1;
        continue;
      }
      break;
    } while (attempts < 60);

    state.phase = 'ready';
    state.winner = null;
    state.pending = null;
    appendEvents(state, events);
    return state;
  }

  return { PATH, makeBoard, createGame, roll, confirmTurn, validateBoard, validateGame };
});
