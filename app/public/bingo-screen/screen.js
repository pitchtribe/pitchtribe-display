'use strict';
const board = document.getElementById('board');
const numbers = Array.from({ length: 90 }, (_, i) => {
  const cell = document.createElement('span');
  cell.textContent = String(i + 1);
  board.append(cell);
  return cell;
});
async function update() {
  try {
    const response = await fetch('/api/bingo/game', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unavailable');
    const game = await response.json();
    const called = new Set(game.called);
    numbers.forEach((cell, i) => cell.classList.toggle('called', called.has(i + 1)));
    document.getElementById('current').textContent = game.current || '–';
    document.getElementById('count').textContent = `${called.size} of 90 called`;
    document.getElementById('status').textContent = 'Live';
  } catch {
    document.getElementById('status').textContent = 'Reconnecting…';
  }
}
update();
setInterval(update, 1500);
