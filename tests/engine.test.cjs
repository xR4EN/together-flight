const test = require('node:test');
const assert = require('node:assert/strict');
const FlightGame = require('../engine.js');

function boardWith(overrides = {}) {
  const board = FlightGame.makeBoard();
  for (const [index, patch] of Object.entries(overrides)) {
    board[Number(index)] = { ...board[Number(index)], ...patch };
  }
  return board;
}

function stateAt(position, phase = 'ready', extra = {}) {
  const state = FlightGame.createGame(['小飞', '小云']);
  state.players[0].position = position;
  state.phase = phase;
  if (phase === 'awaiting') state.pending = position;
  return { ...state, ...extra };
}

test('PATH is the exact 49-cell spiral on a 9 by 9 grid', () => {
  const { PATH } = FlightGame;
  assert.equal(PATH.length, 49);
  assert.deepEqual(PATH[0], { x: 8, y: 8 });
  assert.deepEqual(PATH[48], { x: 4, y: 4 });
  assert.equal(new Set(PATH.map(({ x, y }) => `${x},${y}`)).size, 49);
  for (const { x, y } of PATH) {
    assert.ok(Number.isInteger(x) && x >= 0 && x < 9);
    assert.ok(Number.isInteger(y) && y >= 0 && y < 9);
  }
  for (let i = 1; i < PATH.length; i += 1) {
    const distance = Math.abs(PATH[i].x - PATH[i - 1].x) + Math.abs(PATH[i].y - PATH[i - 1].y);
    assert.equal(distance, 1, `cells ${i - 1} and ${i} should be adjacent`);
  }
});

test('makeBoard starts blank challenges and reserves the final cell for the finish', () => {
  const board = FlightGame.makeBoard();
  assert.equal(board.length, 49);
  assert.equal(board[0].kind, 'start');
  assert.equal(board[48].kind, 'finish');
  assert.ok(board.slice(1, 48).every((tile) => tile.kind === 'challenge' && tile.title === '' && tile.text === ''));
  assert.ok(board.every((tile) => tile.amount === 2));
});

test('forward/back chain resolves and returns each traversed index without mutating inputs', () => {
  const board = boardWith({
    1: { kind: 'forward', title: '前进', text: '向前两格', amount: 2 },
    3: { kind: 'back', title: '后退', text: '退后一格', amount: 1 }
  });
  const state = FlightGame.createGame(['甲', '乙']);
  const stateBefore = structuredClone(state);
  const boardBefore = structuredClone(board);

  const result = FlightGame.roll(state, board, 1);
  assert.deepEqual(result.steps, [1, 2, 3, 2]);
  assert.equal(result.state.players[0].position, 2);
  assert.equal(result.state.phase, 'awaiting');
  assert.equal(result.state.pending, 2);
  assert.equal(state.players[0].position, 0);
  assert.deepEqual(state, stateBefore);
  assert.deepEqual(board, boardBefore);
  assert.equal(result.state.log.length, result.events.length);
});

test('back movement records every traversed cell', () => {
  const board = boardWith({ 4: { kind: 'back', title: '后退', text: '退后两格', amount: 2 } });
  const result = FlightGame.roll(stateAt(3), board, 1);
  assert.deepEqual(result.steps, [4, 3, 2]);
  assert.equal(result.state.players[0].position, 2);
  assert.equal(result.state.pending, 2);
});

test('reset teleports to zero and includes the target in steps', () => {
  const board = boardWith({ 5: { kind: 'reset', title: '重整', text: '回到起点', amount: 1 } });
  const result = FlightGame.roll(FlightGame.createGame(['甲', '乙']), board, 5);
  assert.deepEqual(result.steps, [1, 2, 3, 4, 5, 0]);
  assert.equal(result.state.players[0].position, 0);
  assert.equal(result.state.pending, 0);
  assert.equal(result.state.phase, 'awaiting');
});

test('skip effect is consumed on that player’s next turn and play returns to the other player', () => {
  const board = boardWith({ 1: { kind: 'skip', title: '休息', text: '下回合休息', amount: 1 } });
  const landed = FlightGame.roll(FlightGame.createGame(['甲', '乙']), board, 1).state;
  assert.equal(landed.players[0].skip, 1);
  assert.equal(landed.phase, 'awaiting');

  const opponentTurn = FlightGame.confirmTurn(landed);
  assert.equal(opponentTurn.current, 1);
  assert.equal(opponentTurn.turn, 2);
  const opponentFinished = { ...opponentTurn, phase: 'awaiting', pending: opponentTurn.players[1].position };
  const next = FlightGame.confirmTurn(opponentFinished);
  assert.equal(next.current, 1);
  assert.equal(next.turn, 4);
  assert.equal(next.players[0].skip, 0);
  assert.equal(next.phase, 'ready');
  assert.equal(next.pending, null);
  assert.ok(next.log.some((line) => line.includes('跳过本回合')));
});

test('reaching the final cell wins and clamps an oversized die movement', () => {
  const result = FlightGame.roll(stateAt(47), FlightGame.makeBoard(), 6);
  assert.deepEqual(result.steps, [48]);
  assert.equal(result.state.phase, 'won');
  assert.equal(result.state.winner, 0);
  assert.equal(result.state.players[0].position, 48);
  assert.equal(result.state.pending, null);
});

test('movement cycles stop at the repeated effect and leave an awaiting state', () => {
  const board = boardWith({
    1: { kind: 'forward', title: '前进', text: '循环一', amount: 2 },
    3: { kind: 'back', title: '后退', text: '循环二', amount: 2 }
  });
  const result = FlightGame.roll(FlightGame.createGame(['甲', '乙']), board, 1);
  assert.deepEqual(result.steps, [1, 2, 3, 2, 1]);
  assert.equal(result.state.phase, 'awaiting');
  assert.equal(result.state.pending, 1);
  assert.ok(result.events.some((event) => event.includes('连续触发已停止')));
});

test('board validation normalizes fields and rejects malformed or unsafe entries', () => {
  const board = FlightGame.makeBoard();
  board[4].extra = 'discard this';
  const normalized = FlightGame.validateBoard(board);
  assert.equal(Object.hasOwn(normalized[4], 'extra'), false);
  assert.throws(() => FlightGame.validateBoard(board.slice(1)), /49格/);

  const invalid = FlightGame.makeBoard();
  invalid[1].id = 0;
  assert.throws(() => FlightGame.validateBoard(invalid), /编号无效/);
  const polluted = FlightGame.makeBoard().map((tile) => ({ ...tile }));
  polluted[2] = JSON.parse('{"id":2,"kind":"challenge","title":"","text":"","amount":2,"__proto__":{"polluted":true}}');
  const safe = FlightGame.validateBoard(polluted);
  assert.equal(Object.hasOwn(safe[2], '__proto__'), false);
  assert.equal({}.polluted, undefined);
});

test('names are sanitized and saved states are bounded and reconstructed', () => {
  const state = FlightGame.createGame(['  长名称超过限制12345  ', '']);
  assert.equal(Array.from(state.players[0].name).length, 12);
  assert.equal(state.players[1].name, '玩家2');
  const save = {
    ...state,
    ignored: true,
    log: Array.from({ length: 35 }, (_, index) => `记录${index}`)
  };
  const recovered = FlightGame.validateGame(save, FlightGame.makeBoard());
  assert.equal(recovered.log.length, 30);
  assert.equal(Object.hasOwn(recovered, 'ignored'), false);
  assert.throws(() => FlightGame.validateGame({ ...state, players: [{ ...state.players[0], position: 49 }, state.players[1]] }, FlightGame.makeBoard()), /位置无效/);
  assert.throws(() => FlightGame.validateGame({ ...state, phase: 'awaiting', pending: 1 }, FlightGame.makeBoard()), /待确认状态/);
  assert.throws(() => FlightGame.roll(state, FlightGame.makeBoard(), 0), /1到6/);
  assert.throws(() => FlightGame.roll({ ...state, phase: 'awaiting', pending: 0 }, FlightGame.makeBoard(), 1), /不能掷骰/);
});

