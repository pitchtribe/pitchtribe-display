/* PitchTribe — what a screen says out loud when a Bingo number is called.
   Shared by the server (Node `require`, for tests) and the browser
   (window.PTBingoCalls). English gets the old-school British caller — "11.
   Legs. 11." Each club picks the style: 'clean' for family venues (the
   default) or 'cheeky' for adults-only bars, which uses the traditional
   saucy calls. Other languages just hear the number twice in the screen's
   own language. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PTBingoCalls = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The traditional British calls, one for every number, cheeky ones included.
  const NICKNAMES = {
    1: "Kelly's eye", 2: 'One little duck', 3: 'Cup of tea', 4: 'Knock at the door', 5: 'Man alive',
    6: 'Half a dozen', 7: 'Lucky', 8: 'Garden gate', 9: "Doctor's orders", 10: 'Cock and hen',
    11: 'Legs', 12: 'One dozen', 13: 'Unlucky for some', 14: "Valentine's Day", 15: 'Young and keen',
    16: 'Sweet sixteen, never been kissed', 17: 'Dancing queen', 18: 'Coming of age', 19: 'Goodbye teens',
    20: 'One score', 21: 'Key of the door', 22: 'Two little ducks, quack quack', 23: 'Thee and me',
    24: 'Two dozen', 25: 'Duck and dive', 26: 'Pick and mix', 27: 'Gateway to heaven', 28: 'Overweight',
    29: 'Rise and shine', 30: 'Dirty Gertie', 31: 'Get up and run', 32: 'Buckle my shoe',
    33: 'Dirty knees', 34: 'Ask for more', 35: 'Jump and jive', 36: 'Three dozen', 37: 'More than eleven',
    38: 'Christmas cake', 39: 'Steps', 40: 'Naughty forty', 41: 'Time for fun', 42: 'Winnie the Pooh',
    43: 'Down on your knees', 44: 'Droopy drawers', 45: 'Halfway there', 46: 'Up to tricks',
    47: 'Four and seven', 48: 'Four dozen', 49: 'P.C.', 50: "It's a bullseye", 51: 'Tweak of the thumb',
    52: 'Danny La Rue', 53: 'Stuck in a tree', 54: 'Clean the floor', 55: 'Snakes alive',
    56: 'Shotts bus', 57: 'Heinz varieties', 58: 'Make them wait', 59: 'Brighton line', 60: 'Five dozen',
    61: "Baker's bun", 62: 'Tickety-boo', 63: 'Tickle me', 64: 'Red raw', 65: 'Old age pension',
    66: 'Clickety click', 67: 'Stairway to heaven', 68: 'Saving grace', 69: 'Your place or mine?',
    70: 'Three score and ten', 71: 'Bang on the drum', 72: 'Six dozen', 73: 'Queen bee',
    74: 'Hit the floor', 75: 'Strive and strive', 76: 'Was she worth it?', 77: 'Sunset strip',
    78: "Heaven's gate", 79: 'One more time', 80: 'Eight and blank', 81: 'Stop and run',
    82: 'Straight on through', 83: 'Time for tea', 84: 'Seven dozen', 85: 'Staying alive',
    86: 'Between the sticks', 87: 'Torquay in Devon', 88: 'Two fat ladies', 89: 'Nearly there',
    90: 'Top of the shop',
  };

  // Family-friendly calls that replace the cheeky ones in the 'clean' style.
  const CLEAN = {
    10: 'Downing Street', 16: 'Sweet sixteen', 28: 'In a state', 30: 'Burlington Bertie',
    33: 'All the threes', 40: 'Life begins', 43: 'Four and three', 44: 'All the fours',
    63: 'Six and three', 69: 'Either way up', 76: 'Trombones', 88: 'All the eights',
  };

  const STYLES = ['clean', 'cheeky'];

  /** The words to speak for number n (1–90) in a screen language and call style. */
  function phrase(n, lang, style) {
    if (!(lang || 'en').toLowerCase().startsWith('en')) return `${n}. ${n}.`;
    const nick = (style === 'cheeky' ? undefined : CLEAN[n]) || NICKNAMES[n];
    return nick ? `${n}. ${nick}. ${n}.` : `${n}. ${n}.`;
  }

  return { phrase, NICKNAMES, CLEAN, STYLES };
});
