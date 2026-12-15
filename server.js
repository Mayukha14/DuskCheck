// ===== Shadow Chess server: the referee =====
// It is the only place that knows where every real piece is.

const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// The list of meme pictures in public/memes, for the sticker wall.
// Just drop pictures into that folder: no code changes needed.
const MEME_DIR = path.join(__dirname, 'public', 'memes');
const IMAGE_TYPES = ['.jpg', '.jpeg', '.jfif', '.png', '.gif', '.webp', '.avif', '.bmp', '.svg'];

// The pictures in public/memes, or null if the folder doesn't exist
function listMemes() {
  try {
    return fs.readdirSync(MEME_DIR).filter(f => IMAGE_TYPES.includes(path.extname(f).toLowerCase()));
  } catch {
    return null;
  }
}

app.get('/api/memes', (req, res) => {
  res.json(listMemes() || []);
});

// Printed when the server starts, so you can see what the sticker wall found
function reportMemes() {
  const found = listMemes();
  if (found === null) {
    console.log(`Sticker wall: there's no folder at ${MEME_DIR}`);
    return;
  }
  console.log(`Sticker wall: ${found.length} picture(s) found in ${MEME_DIR}`);
  const skipped = fs.readdirSync(MEME_DIR).filter(f => !found.includes(f) && f !== 'wall.json');
  if (skipped.length) console.log(`  Skipped (not a picture type): ${skipped.join(', ')}`);
  if (!fs.existsSync(path.join(MEME_DIR, 'wall.json'))) console.log('  No wall.json, so stickers will be placed randomly.');
}

// The sticker wall layout (wall.json), if there is one
const WALL_FILE = path.join(MEME_DIR, 'wall.json');

app.get('/api/wall', (req, res) => {
  fs.readFile(WALL_FILE, 'utf8', (err, text) => {
    if (err) return res.json(null);
    try {
      res.json(JSON.parse(text));
    } catch {
      res.json(null);
    }
  });
});

const NAMES = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };
const GUESSABLE = ['Q', 'R', 'B', 'N', 'P'];

// ---------- Setting up the board ----------

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function placeArmy(board, color, backRow, frontRow) {
  board[backRow][4] = { type: 'K', color: color, revealed: true, moved: false, wrong: [] };

  // The 15 squares behind the king that get shuffled pieces
  const squares = [];
  for (const row of [backRow, frontRow]) {
    for (let col = 0; col < 8; col++) {
      if (row === backRow && col === 4) continue;
      squares.push([row, col]);
    }
  }

  // Shuffle again until the two bishops stand on opposite-coloured squares
  let pieces;
  do {
    pieces = shuffle(['Q', 'R', 'R', 'B', 'B', 'N', 'N', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P']);
  } while (!bishopsOnOppositeColours(pieces, squares));

  squares.forEach(([row, col], i) => {
    board[row][col] = { type: pieces[i], color: color, revealed: false, moved: false, wrong: [] };
  });
}

// A square's colour: (row + col) even = light, odd = dark
function bishopsOnOppositeColours(pieces, squares) {
  const colours = [];
  pieces.forEach((type, i) => {
    if (type === 'B') colours.push((squares[i][0] + squares[i][1]) % 2);
  });
  return colours[0] !== colours[1];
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

// ---------- Small helpers ----------

function other(color) {
  return color === 'white' ? 'black' : 'white';
}

function capital(color) {
  return color === 'white' ? 'White' : 'Black';
}

function inside(row, col) {
  return row >= 0 && row < 8 && col >= 0 && col < 8;
}

function squareName(row, col) {
  return 'abcdefgh'[col] + (8 - row);
}

// Checks that a position sent by a browser is a real square (never trust the browser!)
function onBoard(pos) {
  return pos && Number.isInteger(pos.row) && Number.isInteger(pos.col) && inside(pos.row, pos.col);
}

// ---------- Movement rules ----------

const KNIGHT_JUMPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK_LINES = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP_LINES = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

// Every square a piece could move to, ignoring whether it leaves its own king in check
function pieceMoves(board, row, col) {
  const piece = board[row][col];
  const moves = [];

  function canLand(r, c) {
    return inside(r, c) && (!board[r][c] || board[r][c].color !== piece.color);
  }

  function slide(lines) {
    for (const [dr, dc] of lines) {
      let r = row + dr;
      let c = col + dc;
      while (inside(r, c)) {
        if (!board[r][c]) {
          moves.push([r, c]);
        } else {
          if (board[r][c].color !== piece.color) moves.push([r, c]);
          break;
        }
        r += dr;
        c += dc;
      }
    }
  }

  if (piece.type === 'P') {
    const dir = piece.color === 'white' ? -1 : 1;
    const frontRow = piece.color === 'white' ? 6 : 1;
    const r1 = row + dir;

    if (inside(r1, col) && !board[r1][col]) {
      moves.push([r1, col]);
      // Double step: only on its first move, and only from the front row (not the back row)
      const r2 = row + 2 * dir;
      if (!piece.moved && row === frontRow && inside(r2, col) && !board[r2][col]) {
        moves.push([r2, col]);
      }
    }
    for (const dc of [-1, 1]) {
      const c = col + dc;
      if (inside(r1, c) && board[r1][c] && board[r1][c].color !== piece.color) {
        moves.push([r1, c]);
      }
    }
  } else if (piece.type === 'N') {
    for (const [dr, dc] of KNIGHT_JUMPS) {
      if (canLand(row + dr, col + dc)) moves.push([row + dr, col + dc]);
    }
  } else if (piece.type === 'K') {
    for (const [dr, dc] of KING_STEPS) {
      if (canLand(row + dr, col + dc)) moves.push([row + dr, col + dc]);
    }
  } else if (piece.type === 'R') {
    slide(ROOK_LINES);
  } else if (piece.type === 'B') {
    slide(BISHOP_LINES);
  } else if (piece.type === 'Q') {
    slide(ROOK_LINES);
    slide(BISHOP_LINES);
  }
  return moves;
}

function findKing(board, color) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type === 'K' && p.color === color) return [r, c];
    }
  }
  return null;
}

function inCheck(board, color) {
  const king = findKing(board, color);
  if (!king) return false;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color !== color) {
        if (pieceMoves(board, r, c).some(([r2, c2]) => r2 === king[0] && c2 === king[1])) return true;
      }
    }
  }
  return false;
}

// A copy of the board with one move played (used to test "would this leave my king in check?")
function boardAfterMove(board, fromRow, fromCol, toRow, toCol) {
  const copy = board.map(row => row.slice());
  copy[toRow][toCol] = copy[fromRow][fromCol];
  copy[fromRow][fromCol] = null;
  return copy;
}

function legalMoves(board, row, col) {
  const piece = board[row][col];
  return pieceMoves(board, row, col).filter(([r, c]) =>
    !inCheck(boardAfterMove(board, row, col, r, c), piece.color)
  );
}

function allLegalMoves(board, color) {
  const result = {};
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color) {
        const moves = legalMoves(board, r, c);
        if (moves.length > 0) result[`${r},${c}`] = moves;
      }
    }
  }
  return result;
}

// Pieces that can be taken away as a wrong-guess penalty:
// not the king, and not a piece whose removal would leave its own king in check
function removablePieces(board, color) {
  const list = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type !== 'K') {
        const copy = board.map(row => row.slice());
        copy[r][c] = null;
        if (!inCheck(copy, color)) list.push([r, c]);
      }
    }
  }
  return list;
}

// ---------- Game state ----------

// Each seat is null (free) or { token, socketId, ... }. The token is the player's seat ticket:
// a browser tab that reconnects with the same token gets its seat back.
const seats = { white: null, black: null };
const SEAT_HOLD_MS = Number(process.env.SEAT_HOLD_MS) || 2 * 60 * 1000; // how long a seat is kept for a player whose connection dropped
const QUICK_FREE_MS = 4000; // a seat whose player closed the tab is freed this quickly
const connected = c => Boolean(seats[c] && seats[c].socketId);

// Free a seat after ms, unless its player has come back by then
function scheduleFree(color, seat, ms) {
  clearTimeout(seat.leaveTimer);
  seat.leaveTimer = setTimeout(() => {
    if (seats[color] !== seat || seat.socketId) return;
    seats[color] = null;
    console.log(color, 'left');
    if (!seats.white && !seats.black) {
      newGame();
    } else {
      addLog(`${capital(color)} left the game.`);
      sendState();
    }
  }, ms);
}

// A tab that is closing sends its seat ticket here, so its seat can be freed quickly
app.post('/api/leave', express.text({ limit: '1kb' }), (req, res) => {
  const token = typeof req.body === 'string' ? req.body.trim() : '';
  const color = ['white', 'black'].find(c => seats[c] && seats[c].token === token);
  if (color) {
    const seat = seats[color];
    seat.released = true;
    if (!seat.socketId) scheduleFree(color, seat, QUICK_FREE_MS);
  }
  res.status(204).end();
});
let game, turn, phase, penaltyPicker, result, log;
// phase is 'play', 'penalty' (someone is choosing a piece to remove) or 'over'

let takenBy;         // pieces each colour has captured or removed: { white: [...], black: [...] }
let lastMove;        // the most recent move: { from, to }, or null
let settingsLocked;  // settings can only change before the first move or guess

// Setting: show what captured pieces were? (kept between games)
let revealCaptures = true;

// Setting: a 10-minute chess clock for each player (kept between games)
let useClock = true;
const CLOCK_MS = Number(process.env.CLOCK_MS) || 10 * 60 * 1000;
let clocks;              // time left in ms: { white, black }
let runningColor = null; // whose clock is ticking right now
let runningSince = 0;    // when it started ticking
let flagTimer = null;    // fires when the ticking clock reaches zero

function newGame() {
  game = createBoard();
  turn = 'white';
  phase = 'play';
  penaltyPicker = null;
  result = null;
  takenBy = { white: [], black: [] };
  lastMove = null;
  settingsLocked = false;
  clocks = { white: CLOCK_MS, black: CLOCK_MS };
  runningColor = null;
  clearTimeout(flagTimer);
  log = ['New game started. White moves first.'];
  printBoard(game);
}

// How a captured or removed piece is described in the log
function describeTaken(piece) {
  if (revealCaptures || piece.revealed) return `${capital(piece.color)}'s ${NAMES[piece.type]}`;
  return `a hidden ${capital(piece.color)} piece`;
}

function addLog(text) {
  log.push(text);
  if (log.length > 60) log.shift();
}

// The censored copy of the board for one player
function makeView(board, color) {
  return board.map(row => row.map(piece => {
    if (!piece) return null;
    if (piece.color === color || piece.revealed) return { type: piece.type, color: piece.color };
    return { type: '?', color: piece.color, ruledOut: piece.wrong.slice() };
  }));
}

function stateFor(color) {
  return {
    board: makeView(game, color),
    turn,
    phase,
    penaltyPicker,
    result,
    log,
    ready: connected('white') && connected('black'),
    opponent: connected(other(color)) ? 'here' : seats[other(color)] ? 'away' : 'none',
    lastMove,
    revealCaptures,
    settingsLocked,
    clock: { on: useClock, white: clocks.white, black: clocks.black, running: runningColor },
    taken: {
      // Pieces I took: hidden ones stay '?' unless the reveal setting is on
      byMe: takenBy[color].map(p => ({
        type: revealCaptures || p.revealed ? p.type : '?',
        color: p.color,
      })),
      // Pieces I lost: they're mine, so I always know what they were
      fromMe: takenBy[other(color)].map(p => ({ type: p.type, color: p.color })),
    },
    check: phase !== 'over' && inCheck(game, turn) ? turn : null,
    legal: phase === 'play' && turn === color ? allLegalMoves(game, color) : {},
  };
}

// Charge the elapsed time to whoever's clock was ticking, check for a flag fall,
// then start the clock of the player whose turn it is (if the clock should be running).
function syncClock() {
  const now = Date.now();
  if (runningColor) clocks[runningColor] = Math.max(0, clocks[runningColor] - (now - runningSince));
  runningColor = null;
  clearTimeout(flagTimer);

  if (!useClock || phase === 'over') return;

  for (const c of ['white', 'black']) {
    if (clocks[c] <= 0) {
      phase = 'over';
      penaltyPicker = null;
      result = `${capital(c)} ran out of time. ${capital(other(c))} wins.`;
      addLog(result);
      return;
    }
  }

  // The clock starts after the first move, and pauses while a player is disconnected
  if (settingsLocked && connected('white') && connected('black')) {
    runningColor = turn;
    runningSince = now;
    flagTimer = setTimeout(sendState, clocks[turn] + 50);
  }
}

function sendState() {
  syncClock();
  for (const c of ['white', 'black']) {
    if (connected(c)) io.to(seats[c].socketId).emit('state', stateFor(c));
  }
}

// Runs at the start of each turn: is the player to move checkmated or stalemated?
function checkGameEnd() {
  if (phase !== 'play') return;

  const onlyKings = game.flat().every(p => !p || p.type === 'K');
  if (onlyKings) {
    phase = 'over';
    result = "Only the kings are left. It's a draw.";
    addLog(result);
    return;
  }

  const anyMove = Object.keys(allLegalMoves(game, turn)).length > 0;
  if (!anyMove) {
    phase = 'over';
    result = inCheck(game, turn)
      ? `Checkmate! ${capital(other(turn))} wins.`
      : "Stalemate. It's a draw.";
    addLog(result);
  } else if (inCheck(game, turn)) {
    addLog(`${capital(turn)} is in check!`);
  }
}

newGame();

// ---------- Talking to the players ----------

io.on('connection', (socket) => {
  const given = socket.handshake.auth && socket.handshake.auth.token;
  const token = typeof given === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(given)
    ? given
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

  // Is this someone coming back to a seat they already hold? Otherwise take a free seat.
  let color = ['white', 'black'].find(c => seats[c] && seats[c].token === token) || null;
  const returning = Boolean(color);
  if (!color) {
    color = ['white', 'black'].find(c => !seats[c])
      || ['white', 'black'].find(c => seats[c] && seats[c].released && !seats[c].socketId)
      || null;
  }

  if (!color) {
    socket.emit('full');
    socket.disconnect();
    return;
  }

  if (returning) {
    const seat = seats[color];
    clearTimeout(seat.leaveTimer);
    clearTimeout(seat.noticeTimer);
    // The same player opened the game again somewhere else: the newest connection wins
    if (seat.socketId && seat.socketId !== socket.id) {
      const oldSocket = io.sockets.sockets.get(seat.socketId);
      if (oldSocket) {
        oldSocket.emit('message', 'Shadow Chess is open in another tab, so this one has stopped.');
        oldSocket.disconnect(true);
      }
    }
    seat.socketId = socket.id;
    seat.released = false;
    if (seat.noticed) {
      seat.noticed = false;
      addLog(`${capital(color)} is back.`);
    }
    console.log(color, 'reconnected');
  } else {
    if (seats[color]) {
      // Taking over a seat whose player closed their tab
      clearTimeout(seats[color].leaveTimer);
      clearTimeout(seats[color].noticeTimer);
    }
    seats[color] = { token, socketId: socket.id, leaveTimer: null, noticeTimer: null, noticed: false, released: false };
    console.log(color, 'joined');
    addLog(`${capital(color)} joined.`);
  }

  socket.emit('assigned', color);
  sendState();

  function bothHere() {
    if (connected('white') && connected('black')) return true;
    socket.emit('message', 'Waiting for your opponent to join.');
    return false;
  }

  // --- Moving a piece ---
  socket.on('move', (move) => {
    if (!bothHere()) return;
    if (phase !== 'play' || color !== turn) return socket.emit('message', "It's not your turn!");
    if (!move || !onBoard(move.from) || !onBoard(move.to)) return;

    const { from, to } = move;
    const piece = game[from.row][from.col];
    if (!piece || piece.color !== color) return;

    const allowed = legalMoves(game, from.row, from.col).some(([r, c]) => r === to.row && c === to.col);
    if (!allowed) return socket.emit('message', "That move isn't allowed.");

    const captured = game[to.row][to.col];
    game[to.row][to.col] = piece;
    game[from.row][from.col] = null;
    piece.moved = true;

    // Pawn reaching the far end becomes a queen (quietly: it stays hidden)
    if (piece.type === 'P' && (to.row === 0 || to.row === 7)) {
      piece.type = 'Q';
      piece.wrong = piece.wrong.filter(t => t !== 'Q');
    }

    let text = `${capital(color)}: ${squareName(from.row, from.col)} → ${squareName(to.row, to.col)}`;
    if (captured) {
      takenBy[color].push({ ...captured });
      text += `, captured ${describeTaken(captured)}`;
    }
    addLog(text);

    lastMove = { from: { row: from.row, col: from.col }, to: { row: to.row, col: to.col } };
    settingsLocked = true;

    turn = other(turn);
    checkGameEnd();
    sendState();
  });

  // --- Guessing an enemy piece (uses up your turn) ---
  socket.on('guess', (guess) => {
    if (!bothHere()) return;
    if (phase !== 'play' || color !== turn) return socket.emit('message', "It's not your turn!");
    if (!guess || !onBoard(guess.at) || !GUESSABLE.includes(guess.type)) return;
    if (inCheck(game, color)) {
      return socket.emit('message', "You're in check, so you have to move instead of guessing.");
    }

    const target = game[guess.at.row][guess.at.col];
    if (!target || target.color === color || target.revealed) return;
    if (target.wrong.includes(guess.type)) {
      return socket.emit('message', `You already know that piece isn't a ${NAMES[guess.type]}.`);
    }

    settingsLocked = true;
    const where = squareName(guess.at.row, guess.at.col);
    const said = `${capital(color)} guessed the piece on ${where} is a ${NAMES[guess.type]}.`;

    if (target.type === guess.type) {
      target.revealed = true;
      addLog(`${said} Correct! It's revealed.`);
      turn = other(turn);
      checkGameEnd();
    } else {
      target.wrong.push(guess.type);
      addLog(`${said} Wrong!`);
      turn = other(turn);
      if (removablePieces(game, color).length > 0) {
        phase = 'penalty';
        penaltyPicker = turn;
        addLog(`${capital(turn)} gets to remove one of ${capital(color)}'s pieces.`);
      } else {
        checkGameEnd();
      }
    }
    sendState();
  });

  // --- Removing a piece after the opponent guessed wrong ---
  socket.on('remove', (pos) => {
    if (phase !== 'penalty' || color !== penaltyPicker) return;
    if (!onBoard(pos)) return;

    const owner = other(color);
    const ok = removablePieces(game, owner).some(([r, c]) => r === pos.row && c === pos.col);
    if (!ok) {
      return socket.emit('message',
        "You can't remove that one. Kings can't be removed, and neither can a piece that's shielding its king from check.");
    }

    const target = game[pos.row][pos.col];
    game[pos.row][pos.col] = null;
    takenBy[color].push({ ...target });
    addLog(`${capital(color)} removed ${describeTaken(target)} from ${squareName(pos.row, pos.col)}.`);

    phase = 'play';
    penaltyPicker = null;
    checkGameEnd();
    sendState();
  });

  // --- Changing the "show captured pieces" setting (only before the first move) ---
  socket.on('setRevealCaptures', (value) => {
    if (typeof value !== 'boolean' || phase === 'over') return;
    if (settingsLocked) {
      socket.emit('message', 'Settings can only be changed before the first move of a game.');
      sendState();
      return;
    }
    revealCaptures = value;
    addLog(`${capital(color)} turned "show captured pieces" ${value ? 'ON' : 'OFF'}.`);
    sendState();
  });

  // --- Changing the clock setting (only before the first move) ---
  socket.on('setClock', (value) => {
    if (typeof value !== 'boolean' || phase === 'over') return;
    if (settingsLocked) {
      socket.emit('message', 'Settings can only be changed before the first move of a game.');
      sendState();
      return;
    }
    useClock = value;
    addLog(`${capital(color)} turned the 10-minute clock ${value ? 'ON' : 'OFF'}.`);
    sendState();
  });

  // --- Giving up ---
  socket.on('resign', () => {
    if (phase === 'over' || !bothHere()) return;
    phase = 'over';
    penaltyPicker = null;
    result = `${capital(color)} resigned. ${capital(other(color))} wins.`;
    addLog(result);
    sendState();
  });

  // --- Starting again after a game ends ---
  socket.on('newGame', () => {
    if (phase !== 'over') return;
    newGame();
    sendState();
  });

  socket.on('disconnect', () => {
    const seat = seats[color];
    if (!seat || seat.socketId !== socket.id) return; // a newer connection already took over
    seat.socketId = null;
    console.log(color, 'disconnected');
    sendState();

    if (seat.released) {
      // They closed the tab: free the seat soon
      scheduleFree(color, seat, QUICK_FREE_MS);
      return;
    }

    // The connection dropped: hold the seat so they can come back.
    // Quick blips (Socket.IO reconnects by itself) don't need a log line.
    seat.noticeTimer = setTimeout(() => {
      if (seat.socketId || seat.released) return;
      seat.noticed = true;
      addLog(`${capital(color)} lost connection. Their seat is kept for 2 minutes.`);
      sendState();
    }, 4000);
    scheduleFree(color, seat, SEAT_HOLD_MS);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  reportMemes();
});