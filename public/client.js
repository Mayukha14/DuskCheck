const socket = io();

socket.on('assigned', (color) => {
  console.log('You are', color);
  document.querySelector('h1').textContent = 'DuskCheck: you are ' + color;
});

socket.on('full', () => {
  alert('This game is full!');
});

const board = document.getElementById('board');
for (let row = 0; row < 8; row++) {
    for (let col = 0; col<8 ; col++) {
        const square = document.createElement('div');
        square.classList.add('square');

        if((row + col) % 2 === 0) {
            square.classList.add('light');
        } else {
            square.classList.add('dark');
        }

        square.dataset.row = row;
        square.dataset.col = col;

        square.addEventListener('click', () => {
            console.log('Clicked row', row, 'col', col);
        });

        board.appendChild(square);
    }
}

