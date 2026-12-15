// ===== Shadow Chess client: runs in each player's browser =====
// It only ever knows what the server lets this player see.

// Each browser tab keeps a seat ticket, so a dropped connection gets its seat back
function seatToken() {
  const make = () => (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
  try {
    let token = sessionStorage.getItem('duskcheck-seat');
    if (!token) {
      token = make();
      sessionStorage.setItem('duskcheck-seat', token);
    }
    return token;
  } catch {
    return make();
  }
}

const myToken = seatToken();
const socket = io({ auth: { token: myToken } });

// Closing the tab frees your seat quickly (a refresh still gets it back)
window.addEventListener('pagehide', () => {
  if (navigator.sendBeacon) navigator.sendBeacon('/api/leave', myToken);
});

const boardEl = document.getElementById('board');
const statusEl = document.getElementById('status');
const badgeEl = document.getElementById('player-badge');
const guessPanel = document.getElementById('guess-panel');
const guessTitle = document.getElementById('guess-title');
const guessButtons = document.getElementById('guess-buttons');
const newGameBtn = document.getElementById('new-game');
const resignBtn = document.getElementById('resign');
const trayTook = document.getElementById('tray-took');
const trayLost = document.getElementById('tray-lost');
const revealBox = document.getElementById('reveal-captures');
const settingsNote = document.getElementById('settings-note');
const clockBox = document.getElementById('use-clock');
const clockTop = document.getElementById('clock-top');
const clockBottom = document.getElementById('clock-bottom');
const logEl = document.getElementById('log');
const toastEl = document.getElementById('toast');

const SYMBOLS = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟︎', '?': '?' };
const NAMES = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };

let myColor = null;     // 'white' or 'black'
let state = null;       // the latest game state from the server
let selected = null;    // the piece you clicked, e.g. { row: 6, col: 4 }
let guessTarget = null; // the enemy piece you're guessing
let toastTimer = null;

// ---------- Messages from the server ----------

socket.on('assigned', (color) => {
  myColor = color;

  badgeEl.innerHTML = '';
  const icon = document.createElement('span');
  icon.className = 'badge-piece ' + color;
  icon.textContent = '♚';
  const text = document.createElement('span');
  const verb = document.createElement('span');
  verb.className = 'badge-verb';
  verb.textContent = 'Playing ';
  const label = document.createElement('span');
  label.className = 'badge-color';
  label.textContent = color;
  text.append(verb, label);
  badgeEl.append(icon, text);
  badgeEl.setAttribute('aria-label', 'Playing ' + color);

  buildBoard(color);
});

let gameFull = false;

socket.on('full', () => {
  gameFull = true;
  statusEl.textContent = 'This game already has two players. If one of them is you in another tab, close it and refresh.';
  statusEl.dataset.tone = 'alert';
  badgeEl.textContent = 'Game full';
});

socket.on('disconnect', (reason) => {
  if (gameFull) return; // keep the "game full" message
  if (reason === 'io server disconnect') {
    // The server closed this tab on purpose (the same player opened Shadow Chess somewhere else)
    statusEl.textContent = 'This tab has stopped. Refresh it to play here instead.';
  } else {
    statusEl.textContent = 'Connection lost. Reconnecting…';
  }
  statusEl.dataset.tone = 'alert';
});

socket.on('message', (text) => {
  showToast(text);
});

let stateAt = 0; // when the latest state arrived (for counting down the running clock)

socket.on('state', (newState) => {
  state = newState;
  stateAt = performance.now();
  selected = null;
  guessTarget = null;
  render();
});

// ---------- Building and drawing the board ----------

function buildBoard(color) {
  boardEl.innerHTML = '';
  for (let screenRow = 0; screenRow < 8; screenRow++) {
    for (let screenCol = 0; screenCol < 8; screenCol++) {
      // Black sees the board flipped, so their pieces are at the bottom
      const row = color === 'black' ? 7 - screenRow : screenRow;
      const col = color === 'black' ? 7 - screenCol : screenCol;

      const square = document.createElement('button');
      square.type = 'button';
      square.dataset.row = row;
      square.dataset.col = col;

      const piece = document.createElement('span');
      piece.className = 'piece';
      square.appendChild(piece);

      // Coordinates along the left edge (1–8) and bottom edge (a–h)
      if (screenCol === 0) square.appendChild(makeCoord('rank', String(8 - row)));
      if (screenRow === 7) square.appendChild(makeCoord('file', 'abcdefgh'[col]));

      square.addEventListener('click', () => handleClick(row, col));
      boardEl.appendChild(square);
    }
  }
  render();
}

function makeCoord(kind, text) {
  const span = document.createElement('span');
  span.className = 'coord ' + kind;
  span.textContent = text;
  return span;
}

function getSquare(row, col) {
  return boardEl.querySelector(`[data-row="${row}"][data-col="${col}"]`);
}

function squareName(row, col) {
  return 'abcdefgh'[col] + (8 - row);
}

function describePiece(piece) {
  if (!piece) return 'empty';
  if (piece.type === '?') return `hidden ${piece.color} piece`;
  return `${piece.color} ${NAMES[piece.type].toLowerCase()}`;
}

function render() {
  if (!state || !myColor || boardEl.children.length === 0) return;

  const targets = selected ? (state.legal[`${selected.row},${selected.col}`] || []) : [];
  const picking = state.phase === 'penalty' && state.penaltyPicker === myColor;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = getSquare(row, col);
      const pieceEl = sq.querySelector('.piece');
      const piece = state.board[row][col];

      sq.className = 'square ' + ((row + col) % 2 === 0 ? 'light' : 'dark');
      pieceEl.textContent = '';
      sq.setAttribute('aria-label', `${squareName(row, col)}, ${describePiece(piece)}`);

      if (piece) {
        pieceEl.textContent = SYMBOLS[piece.type];
        sq.classList.add(piece.color + '-piece');
        if (piece.type === '?') sq.classList.add('hidden-piece');
        if (piece.type === 'K' && piece.color === state.check) sq.classList.add('in-check');
        if (picking && piece.color !== myColor && piece.type !== 'K') sq.classList.add('removable');
      }
    }
  }

  if (state.lastMove) {
    getSquare(state.lastMove.from.row, state.lastMove.from.col).classList.add('last-move');
    getSquare(state.lastMove.to.row, state.lastMove.to.col).classList.add('last-move');
  }

  if (selected) getSquare(selected.row, selected.col).classList.add('selected');
  for (const [r, c] of targets) {
    getSquare(r, c).classList.add(state.board[r][c] ? 'capture-target' : 'move-target');
  }

  // Status pill
  const [text, tone] = statusText();
  statusEl.textContent = text;
  statusEl.dataset.tone = tone;

  // Guess panel: shown over the half of the board away from the piece you're guessing
  guessPanel.classList.toggle('hidden', !guessTarget);
  if (guessTarget) {
    getSquare(guessTarget.row, guessTarget.col).classList.add('guess-target');
    guessTitle.textContent = `What is the piece on ${squareName(guessTarget.row, guessTarget.col)}?`;
    const ruledOut = state.board[guessTarget.row][guessTarget.col].ruledOut || [];
    for (const [type, button] of Object.entries(guessOptionButtons)) {
      const out = ruledOut.includes(type);
      button.disabled = out;
      button.title = out ? `You already guessed ${NAMES[type]} wrong` : '';
    }
    const screenRow = myColor === 'black' ? 7 - guessTarget.row : guessTarget.row;
    guessPanel.classList.toggle('at-top', screenRow >= 4);
  }

  newGameBtn.classList.toggle('hidden', state.phase !== 'over');
  resignBtn.classList.toggle('hidden', state.phase === 'over' || !state.ready);

  fillTray(trayTook, state.taken.byMe);
  fillTray(trayLost, state.taken.fromMe);

  revealBox.checked = state.revealCaptures;
  revealBox.disabled = state.settingsLocked || state.phase === 'over';
  clockBox.checked = state.clock.on;
  clockBox.disabled = revealBox.disabled;
  updateClocks();
  settingsNote.textContent = revealBox.disabled
    ? 'Locked until the next game. It can only change before the first move.'
    : 'Either player can change this before the first move.';

  logEl.innerHTML = '';
  for (const line of [...state.log].reverse()) {
    const li = document.createElement('li');
    li.textContent = line;
    logEl.appendChild(li);
  }
}

function fillTray(el, pieces) {
  el.innerHTML = '';
  if (pieces.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'tray-empty';
    empty.textContent = 'Nothing yet';
    el.appendChild(empty);
    return;
  }
  for (const p of pieces) {
    const chip = document.createElement('span');
    chip.className = 'chip ' + p.color + '-piece' + (p.type === '?' ? ' tray-hidden' : '');
    chip.textContent = SYMBOLS[p.type];
    chip.title = p.type === '?' ? 'Hidden piece' : NAMES[p.type];
    el.appendChild(chip);
  }
}

// Returns [text, tone]. The tone sets the glow colour of the status pill.
function statusText() {
  if (state.phase === 'over') return [state.result, 'gold'];
  if (!state.ready) {
    return state.opponent === 'away'
      ? ["Your opponent's connection dropped. Waiting for them to come back…", 'idle']
      : ['Waiting for an opponent to join', 'idle'];
  }

  if (state.phase === 'penalty') {
    return state.penaltyPicker === myColor
      ? ['They guessed wrong. Click one of their pieces to remove it.', 'gold']
      : ['Wrong guess. Your opponent is choosing one of your pieces to remove.', 'alert'];
  }

  if (state.turn === myColor) {
    return state.check === myColor ? ["You're in check. Your move.", 'alert'] : ['Your move', 'go'];
  }
  return state.check ? ["Opponent's move. They're in check.", 'idle'] : ["Opponent's move", 'idle'];
}

function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
}

// ---------- Clicking ----------

function handleClick(row, col) {
  if (!state || !myColor || !state.ready) return;
  const piece = state.board[row][col];

  // Penalty: pick one of the opponent's pieces to remove
  if (state.phase === 'penalty') {
    if (state.penaltyPicker === myColor && piece && piece.color !== myColor && piece.type !== 'K') {
      socket.emit('remove', { row, col });
    }
    return;
  }

  if (state.phase !== 'play' || state.turn !== myColor) return;

  // Clicked one of my own pieces: select it
  if (piece && piece.color === myColor) {
    selected = { row, col };
    guessTarget = null;
    render();
    return;
  }

  // A piece is selected: try to move it here
  if (selected) {
    const moves = state.legal[`${selected.row},${selected.col}`] || [];
    if (moves.some(([r, c]) => r === row && c === col)) {
      socket.emit('move', { from: selected, to: { row, col } });
    }
    selected = null;
    render();
    return;
  }

  // Nothing selected and clicked a hidden enemy piece: open the guess panel
  if (piece && piece.color !== myColor && piece.type === '?') {
    guessTarget = { row, col };
    render();
    const firstAllowed = guessButtons.querySelector('button:not(:disabled)');
    if (firstAllowed) firstAllowed.focus();
  }
}

// ---------- Guess panel and buttons ----------

const guessOptionButtons = {};

for (const type of ['Q', 'R', 'B', 'N', 'P']) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'guess-option';

  const glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.textContent = SYMBOLS[type];
  const name = document.createElement('span');
  name.textContent = NAMES[type];
  button.append(glyph, name);

  guessOptionButtons[type] = button;
  button.addEventListener('click', () => {
    if (!guessTarget) return;
    socket.emit('guess', { at: guessTarget, type });
    guessTarget = null;
    render();
  });
  guessButtons.appendChild(button);
}

function closeGuess() {
  guessTarget = null;
  render();
}

document.getElementById('guess-cancel').addEventListener('click', closeGuess);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && guessTarget) closeGuess();
});

// ---------- Other buttons ----------

clockBox.addEventListener('change', () => {
  socket.emit('setClock', clockBox.checked);
});

// ---------- Chess clocks ----------

function timeLeft(color) {
  const c = state.clock;
  const ms = c[color] - (c.running === color ? performance.now() - stateAt : 0);
  return Math.max(0, ms);
}

function formatTime(ms) {
  const total = Math.ceil(ms / 1000);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

function fillClock(el, color, name) {
  const ms = timeLeft(color);
  if (!el.firstChild) {
    el.innerHTML = '<span class="clock-name"></span><span class="clock-time"></span>';
  }
  el.firstChild.textContent = name;
  el.lastChild.textContent = formatTime(ms);
  el.classList.toggle('running', state.clock.running === color);
  el.classList.toggle('low', ms < 60000);
}

function updateClocks() {
  const on = Boolean(state && myColor && state.clock.on);
  clockTop.classList.toggle('hidden', !on);
  clockBottom.classList.toggle('hidden', !on);
  if (!on) return;
  const opponent = myColor === 'white' ? 'black' : 'white';
  fillClock(clockTop, opponent, 'Opponent');
  fillClock(clockBottom, myColor, 'You');
}

setInterval(() => {
  if (state && state.clock.on && state.clock.running) updateClocks();
}, 250);

revealBox.addEventListener('change', () => {
  socket.emit('setRevealCaptures', revealBox.checked);
});

newGameBtn.addEventListener('click', () => {
  socket.emit('newGame');
});

resignBtn.addEventListener('click', () => {
  if (confirm('Resign this game? Your opponent wins.')) socket.emit('resign');
});