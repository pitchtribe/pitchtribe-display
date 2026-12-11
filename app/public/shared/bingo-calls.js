/* PitchTribe — what a screen says out loud when a Bingo number is called.
   Shared by the server (Node `require`, for tests) and the browser
   (window.PTBingoCalls). English gets the classic caller's style — "Legs
   eleven. One and one, 11." — other languages just hear the number twice in
   the screen's own language. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PTBingoCalls = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Well-known, family-friendly calls only.
  const NICKNAMES = {
    1: "Kelly's eye", 2: 'One little duck', 3: 'Cup of tea', 4: 'Knock at the door', 5: 'Man alive',
    7: 'Lucky seven', 8: 'Garden gate', 9: "Doctor's orders", 11: 'Legs eleven', 12: 'One dozen',
    13: 'Unlucky for some', 14: "Valentine's day", 15: 'Young and keen', 16: 'Sweet sixteen',
    17: 'Dancing queen', 18: 'Coming of age', 19: 'Goodbye teens', 20: 'One score', 21: 'Key of the door',
    22: 'Two little ducks', 23: 'Thee and me', 24: 'Two dozen', 25: 'Duck and dive', 26: 'Pick and mix',
    27: 'Gateway to heaven', 28: 'In a state', 29: 'Rise and shine', 31: 'Get up and run',
    32: 'Buckle my shoe', 35: 'Jump and jive', 36: 'Three dozen', 39: 'Thirty-nine steps',
    45: 'Halfway there', 48: 'Four dozen', 50: 'Half a century', 55: 'Snakes alive', 57: 'Heinz varieties',
    59: 'The Brighton line', 62: 'Tickety-boo', 66: 'Clickety click', 76: 'Trombones', 77: 'Sunset strip',
    83: 'Time for tea', 86: 'Between the sticks', 89: 'Nearly there', 90: 'Top of the shop',
  };

  /** The words to speak for number n (1–90) in a screen language. */
  function phrase(n, lang) {
    if (!(lang || 'en').toLowerCase().startsWith('en')) return `${n}. ${n}.`;
    const nick = NICKNAMES[n];
    if (n < 10) return `${nick || 'On its own'}, number ${n}.`;
    const [a, b] = String(n);
    return `${nick ? `${nick}. ` : ''}${b === '0' ? `${a} oh` : `${a} and ${b}`}, ${n}.`;
  }

  return { phrase, NICKNAMES };
});
