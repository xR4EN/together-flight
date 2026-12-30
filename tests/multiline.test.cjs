const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../engine.js');
test('editor text keeps paragraph breaks through board validation', () => {
  const board = G.makeBoard();
  board[3].text = '第一行\r\n第二行\n第三行';
  assert.equal(G.validateBoard(board)[3].text, '第一行\n第二行\n第三行');
});
