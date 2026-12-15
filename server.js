const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function placeArmy(board, color, backRow, frontRow) {
  const pieces = shuffle(['Q','R','R','B','B','N','N','P','P','P','P','P','P','P','P']);
  board[backRow][4] = { type: 'K', color: color };

  let next = 0;
  for (const row of [backRow, frontRow]) {
    for (let col = 0; col < 8; col++) {
      if (row === backRow && col === 4) continue;
      board[row][col] = { type: pieces[next], color: color };
      next++;
    }
  }
}

function createBoard() {
  const board = [];
  for (let row = 0; row < 8; row++) {
    board.push(new Array(8).fill(null));
  }
  placeArmy(board, 'white', 7, 6);
  placeArmy(board, 'black', 0, 1);
  return board;
}

function printBoard(board) {
  console.table(board.map(row => row.map(sq => {
    if (!sq) return '·';
    return sq.color === 'white' ? sq.type : sq.type.toLowerCase();
  })));
}

const game = createBoard();
printBoard(game);

const players = { white: null, black: null };

io.on('connection', (socket) => {
  let color = null;
  if (!players.white) color = 'white';
  else if (!players.black) color = 'black';

  if (!color) {
    socket.emit('full');
    return;
  }

  players[color] = socket.id;
  console.log(color, 'joined');
  socket.emit('assigned', color);

  socket.on('disconnect', () => {
    players[color] = null;
    console.log(color, 'left');
  });
});

server.listen(3000, () => {
  console.log('Server running at http://localhost:3000');
});