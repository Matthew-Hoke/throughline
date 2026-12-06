'use strict';
// The figures that show who is working where in Flow. One figure stands for
// one worker on a task: today a terminal window, later a person sharing the
// board. They come in three sets of six (the crew of tools, pets, creatures),
// so up to six workers on a task each get their own figure.
//
// A figure walks to its task, plays there while the work is live, sleeps
// while it waits, and a finished task keeps a big mark.
//
// The look is pixel art: every figure is a 16 x 16 grid of square pixels,
// drawn as three frames (standing, stepping, asleep) that the CSS swaps in
// steps, the way a sprite sheet plays. A sprite is 14 rows of body and 2 rows
// of feet; each letter is a colour from its own palette, "." is empty, "e" is
// an eye. The art is this project's own.

window.TLPets = (() => {
  const INK = '#16202E';
  const FEET = {
    wide: [['....ff....ff....', '....ff....ff....'], ['....ff....ff....', '....ff..........']],
    mid: [['.....ff..ff.....', '.....ff..ff.....'], ['.....ff..ff.....', '.....ff.........']],
  };

  const SPRITES = {
    // ------------------------------------------------------------ the crew: tools with a job
    cone: { name: 'Cone', job: 'planning', pal: { o: '#FF8A2A', O: '#D9480F', w: '#FFF4E6', f: '#D9480F' }, feet: 'wide', body: [
      '................',
      '.......oo.......',
      '.......oo.......',
      '......oooo......',
      '......wwww......',
      '.....wwwwww.....',
      '.....oooooo.....',
      '....oeooooeo....',
      '....oooooooo....',
      '...wwwwwwwwww...',
      '...wwwwwwwwww...',
      '..oooooooooooo..',
      '.OOOOOOOOOOOOOO.',
      '.OOOOOOOOOOOOOO.'] },
    hammer: { name: 'Hammer', job: 'building', pal: { g: '#C9D3E0', G: '#8FA3BF', b: '#C98A4B', f: '#8F5A2B' }, feet: 'mid', body: [
      '................',
      '..gggggggggg....',
      '.ggggggggggggG..',
      '.ggeggggeggggG..',
      '.ggggggggggggG..',
      '..ggggggggggG...',
      '.......bb.......',
      '.......bb.......',
      '.......bb.......',
      '.......bb.......',
      '.......bb.......',
      '.......bb.......',
      '.......bb.......',
      '.....bbbbbb.....'] },
    wrench: { name: 'Wrench', job: 'fixing', pal: { s: '#7FD1FF', S: '#3D8FCC', f: '#3D8FCC' }, feet: 'mid', body: [
      '................',
      '....ss....ss....',
      '...sss....sss...',
      '...sss....sss...',
      '...ssssssssss...',
      '....sesssses....',
      '.....ssssss.....',
      '......ssss......',
      '......ssss......',
      '......ssss......',
      '......ssss......',
      '......ssss......',
      '.....SSSSSS.....',
      '.....SSSSSS.....'] },
    laptop: { name: 'Laptop', job: 'coding', pal: { l: '#DCE4EF', d: '#1B2A44', c: '#5BD68A', L: '#AEBBCD', k: '#6B7C95', e: '#FFFFFF', f: '#6B7C95' }, feet: 'wide', body: [
      '................',
      '................',
      '................',
      '..llllllllllll..',
      '..lddddddddddl..',
      '..lddeddddeddl..',
      '..lddddddddddl..',
      '..ldddccccdddl..',
      '..lddddddddddl..',
      '..llllllllllll..',
      '.LLLLLLLLLLLLLL.',
      '.LkLkLkLkLkLkLL.',
      '.LLLLLLLLLLLLLL.',
      '.LLLLLLLLLLLLLL.'] },
    lens: { name: 'Lens', job: 'reviewing', pal: { r: '#FFD43B', a: '#BFE9FF', h: '#B07A3F', f: '#8F5A2B' }, feet: 'mid', body: [
      '................',
      '.....rrrrrr.....',
      '....raaaaaar....',
      '...raaaaaaaar...',
      '...raeaaaaear...',
      '...raaaaaaaar...',
      '...raaaaaaaar...',
      '....raaaaaar....',
      '.....rrrrrr.....',
      '.......hh.......',
      '.......hh.......',
      '.......hh.......',
      '.......hh.......',
      '.....hhhhhh.....'] },
    brush: { name: 'Brush', job: 'design', pal: { p: '#FF6B9A', m: '#C9D3E0', y: '#FFD98A', f: '#C98A4B' }, feet: 'mid', body: [
      '................',
      '.......pp.......',
      '......pppp......',
      '.....pppppp.....',
      '.....pppppp.....',
      '.....mmmmmm.....',
      '.....mmmmmm.....',
      '.....yyyyyy.....',
      '.....yeyyey.....',
      '.....yyyyyy.....',
      '.....yyyyyy.....',
      '.....yyyyyy.....',
      '.....yyyyyy.....',
      '.....yyyyyy.....'] },

    // ------------------------------------------------------------ pets
    cat: { name: 'Cat', pal: { o: '#FFA94D', O: '#E8590C', w: '#FFE8CC', n: '#F06595', f: '#E8590C' }, feet: 'wide', body: [
      '................',
      '...o........o...',
      '...oo......oo...',
      '...oooooooooo...',
      '..oooooooooooo..',
      '..ooeooooooeoo..',
      '..ooooonnooooo..',
      '..oooooooooooo..',
      '...oooooooooo...',
      '....oooooooo....',
      '...oowwwwwwoo..O',
      '...oowwwwwwoo.O.',
      '...oowwwwwwooO..',
      '...oooooooooo...'] },
    dog: { name: 'Dog', pal: { b: '#E0AE74', B: '#8F5A2B', w: '#F8E7CF', k: '#16202E', f: '#8F5A2B' }, feet: 'wide', body: [
      '................',
      '................',
      '...bbbbbbbbbb...',
      '.BBbbbbbbbbbbBB.',
      '.BBbbbbbbbbbbBB.',
      '.BBbebbbbbbebBB.',
      '.BBbbbwwwwbbbBB.',
      '..BbbwwkkwwbbB..',
      '...bbbwwwwbbb...',
      '....bbbbbbbb....',
      '...bbwwwwwwbb..B',
      '...bbwwwwwwbb.B.',
      '...bbwwwwwwbbB..',
      '...bbbbbbbbbb...'] },
    bunny: { name: 'Bunny', pal: { w: '#F8F9FA', g: '#CED4DA', p: '#FFB3CF', f: '#CED4DA' }, feet: 'wide', body: [
      '....ww....ww....',
      '....wp....pw....',
      '....wp....pw....',
      '....wp....pw....',
      '...wwwwwwwwww...',
      '..wwwwwwwwwwww..',
      '..wwewwwwwweww..',
      '..wwwwwppwwwww..',
      '...wwwwwwwwww...',
      '....wwwwwwww....',
      '...wwwwwwwwww...',
      '...wwwwwwwwww.gg',
      '...wwwwwwwwww.gg',
      '...wwwwwwwwww...'] },
    fox: { name: 'Fox', pal: { o: '#FF7A3D', w: '#FFF1E0', k: '#3B2A22', f: '#3B2A22' }, feet: 'wide', body: [
      '................',
      '..kk........kk..',
      '..ooo......ooo..',
      '..oooooooooooo..',
      '..oooooooooooo..',
      '..ooeooooooeoo..',
      '..wwwoooooowww..',
      '...wwwwkkwwww...',
      '....wwwwwwww....',
      '....oooooooo....',
      '...oowwwwwwoo.ww',
      '...oowwwwwwoo.oo',
      '...oowwwwwwoooo.',
      '...oooooooooo...'] },
    duck: { name: 'Duck', pal: { y: '#FFE066', o: '#FF922B', f: '#FF922B' }, feet: 'wide', body: [
      '................',
      '................',
      '.....yyyyyy.....',
      '....yyyyyyyy....',
      '....yeyyyyey....',
      '....yyyyyyyy....',
      '....yyooooyy....',
      '.....yooooy.....',
      '...yyyyyyyyyy...',
      '..yyyyyyyyyyyy..',
      '..yyyyyyyyyyyy..',
      '..yyyyyyyyyyyy..',
      '...yyyyyyyyyy...',
      '....yyyyyyyy....'] },
    hamster: { name: 'Hamster', pal: { t: '#F2B880', w: '#FFF4E6', p: '#FF9EBB', f: '#C98A4B' }, feet: 'wide', body: [
      '................',
      '................',
      '...tt......tt...',
      '...tpt....tpt...',
      '..tttttttttttt..',
      '.tttttttttttttt.',
      '.tttettttttettt.',
      '.wwwtttpptttwww.',
      '.wwwwttttttwwww.',
      '..ttwwwwwwwwtt..',
      '..ttwwwwwwwwtt..',
      '..ttwwwwwwwwtt..',
      '..tttwwwwwwttt..',
      '...tttttttttt...'] },

    // ------------------------------------------------------------ creatures
    dragon: { name: 'Dragon', pal: { v: '#A98BFF', V: '#6741D9', y: '#FFD43B', l: '#E5DBFF', k: '#16202E', f: '#6741D9' }, feet: 'wide', body: [
      '................',
      '...y........y...',
      '...yy......yy...',
      '...vvvvvvvvvv...',
      '..vvvvvvvvvvvv..',
      '..vvevvvvvvevv..',
      '..vvvvvvvvvvvv..',
      '..vvvvkvvkvvvv..',
      'V..vvvvvvvvvv..V',
      'VV..vvvvvvvv..VV',
      'VVVvvllllllvvVVV',
      '.VVvvllllllvvVV.',
      '...vvllllllvv...',
      '...vvvvvvvvvv...'] },
    slime: { name: 'Slime', pal: { g: '#69DB7C', G: '#2F9E44', h: '#D3F9D8', k: '#16202E', f: '#2F9E44' },
      feet: [['.gggggggggggggg.', '.GGGGGGGGGGGGGG.'], ['gggggggggggggggg', 'GGGGGGGGGGGGGGGG']], body: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '.....gggggg.....',
      '...gggggggggg...',
      '..gghggggggggg..',
      '..ghhggggggggg..',
      '.gggggggggggggg.',
      '.gggeggggggeggg.',
      '.ggggggkkgggggg.',
      '.gggggggggggggg.',
      '.gggggggggggggg.'] },
    ghost: { name: 'Ghost', pal: { w: '#F1F3F5', k: '#16202E', f: '#F1F3F5' },
      feet: [['..ffffffffffff..', '..ff..ff..ff..f.'], ['..ffffffffffff..', '...ff..ff..ff...']], body: [
      '................',
      '.....wwwwww.....',
      '...wwwwwwwwww...',
      '..wwwwwwwwwwww..',
      '..wwwwwwwwwwww..',
      '..wweewwwweeww..',
      '..wweewwwweeww..',
      '..wwwwwwwwwwww..',
      '..wwwwwkkwwwww..',
      '..wwwwwwwwwwww..',
      '..wwwwwwwwwwww..',
      '..wwwwwwwwwwww..',
      '..wwwwwwwwwwww..',
      '..wwwwwwwwwwww..'] },
    robot: { name: 'Robot', pal: { m: '#C9D3E0', M: '#5F7391', r: '#FF6B6B', c: '#3DF2E0', e: '#3DF2E0', f: '#5F7391' }, feet: 'wide', body: [
      '.......rr.......',
      '.......MM.......',
      '...mmmmmmmmmm...',
      '...mMMMMMMMMm...',
      '...mMeeMMeeMm...',
      '...mMMMMMMMMm...',
      '...mmmmmmmmmm...',
      '......MMMM......',
      '.MMmmmmmmmmmmMM.',
      '.MMmmrrmmccmmMM.',
      '.MMmmmmmmmmmmMM.',
      '...mmmmmmmmmm...',
      '...mmmmmmmmmm...',
      '...mmmmmmmmmm...'] },
    alien: { name: 'Alien', pal: { a: '#8CE99A', A: '#2F9E44', f: '#2F9E44' }, feet: 'wide', body: [
      '................',
      '....a......a....',
      '.....a....a.....',
      '....aaaaaaaa....',
      '..aaaaaaaaaaaa..',
      '.aaaaaaaaaaaaaa.',
      '.aaeeeaaaaeeeaa.',
      '.aaaeeaaaaeeaaa.',
      '..aaaaaaaaaaaa..',
      '...aaaaAAaaaa...',
      '....aaaaaaaa....',
      '....aaaaaaaa....',
      '...aaaaaaaaaa...',
      '...aaaaaaaaaa...'] },
    mushroom: { name: 'Mushroom', pal: { r: '#FF6B6B', w: '#FFFFFF', c: '#FFF1D6', p: '#FF9EBB', f: '#E03131' }, feet: 'wide', body: [
      '................',
      '.....rrrrrr.....',
      '...rrrwwrrrrr...',
      '..rrrrwwrrrwwr..',
      '.rwwrrrrrrrwwrr.',
      '.rwwrrrrrrrrrrr.',
      '.rrrrrrrrrrrrrr.',
      '..rrrrrrrrrrrr..',
      '....cccccccc....',
      '....ceccccec....',
      '....cccccccc....',
      '....cccppccc....',
      '....cccccccc....',
      '....cccccccc....'] },
  };

  const SETS = {
    tools: { name: 'Crew', kinds: ['cone', 'hammer', 'wrench', 'laptop', 'lens', 'brush'], stamp: 'check' },
    pets: { name: 'Pets', kinds: ['cat', 'dog', 'bunny', 'fox', 'duck', 'hamster'], stamp: 'paw print' },
    creatures: { name: 'Creatures', kinds: ['dragon', 'slime', 'ghost', 'robot', 'alien', 'mushroom'], stamp: 'drop' },
  };
  const SET_IDS = Object.keys(SETS);
  const KINDS = Object.keys(SPRITES);
  const NAMES = Object.fromEntries(KINDS.map(k => [k, SPRITES[k].name]));
  const has = k => KINDS.includes(k);
  const hasSet = s => SET_IDS.includes(s);
  // the set a saved choice means; older versions saved one figure's name
  const setOf = v => (hasSet(v) ? v : has(v) ? SET_IDS.find(s => SETS[s].kinds.includes(v)) : 'tools');
  // the figure of worker number n (1, 2, 3 …) in a set
  const kindFor = (set, n) => { const k = SETS[setOf(set)].kinds; return k[(((Math.round(n) || 1) - 1) % k.length + k.length) % k.length]; };

  // eyes shut: a tall eye keeps its bottom row, a one-pixel eye becomes a dash
  function shut(rows) {
    const g = rows.map(r => r.split(''));
    const out = g.map(r => r.slice());
    for (let y = 0; y < g.length; y++) for (let x = 0; x < 16; x++) {
      if (g[y][x] !== 'e') continue;
      if (g[y + 1] && g[y + 1][x] === 'e') {
        let k = x;
        while (k >= 0 && g[y][k] === 'e') k--;
        out[y][x] = k >= 0 ? g[y][k] : '.';
      } else if (g[y][x - 1] !== 'e' && g[y][x + 1] !== 'e' && !(g[y - 1] && g[y - 1][x] === 'e') && g[y][x + 1] && g[y][x + 1] !== '.') out[y][x + 1] = 'e';
    }
    return out.map(r => r.join(''));
  }
  // rows of letters -> pixels; neighbours of one colour in a row share a rect
  function pixels(rows, pal) {
    let out = '';
    rows.forEach((row, y) => {
      for (let x = 0; x < 16;) {
        const ch = row[x];
        if (!ch || ch === '.') { x++; continue; }
        let w = 1;
        while (x + w < 16 && row[x + w] === ch) w++;
        out += `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${pal[ch] || (ch === 'e' ? INK : '#FF00FF')}"/>`;
        x += w;
      }
    });
    return out;
  }
  const cache = {};
  function frames(k) {
    if (cache[k]) return cache[k];
    const s = SPRITES[k];
    const [a, b] = Array.isArray(s.feet) ? s.feet : FEET[s.feet || 'wide'];
    return (cache[k] = `<g class="fa">${pixels([...s.body, ...a], s.pal)}</g><g class="fb">${pixels([...s.body, ...b], s.pal)}</g><g class="fz">${pixels([...shut(s.body), ...a], s.pal)}</g>`);
  }
  const art = k => `<svg class="pet-art" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${frames(has(k) ? k : 'cone')}</svg>`;

  // the mark left on a finished task: the crew leaves a check, pets a paw print, creatures a drop
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12.8 L9.4 18.6 L20.5 5.6" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const PAW = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><ellipse cx="12" cy="16.2" rx="6.2" ry="5"/><ellipse cx="4.4" cy="10.2" rx="2.4" ry="3"/><ellipse cx="9.3" cy="5.4" rx="2.4" ry="3.1"/><ellipse cx="14.7" cy="5.4" rx="2.4" ry="3.1"/><ellipse cx="19.6" cy="10.2" rx="2.4" ry="3"/></svg>';
  const DROP = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2.5 C8 9 5 12 5 16 a7 7 0 0 0 14 0 C19 12 16 9 12 2.5 Z"/></svg>';
  const stampName = v => SETS[setOf(v)].stamp;
  const stamp = v => ({ check: CHECK, 'paw print': PAW, drop: DROP })[stampName(v)];

  // one figure on the board; `state` is walk, play or sleep; `i` is its place in the row beside its task
  const html = ({ kind, task, who = '', x, y, state, to, i = 0 }) => `<div class="pet pet-${has(kind) ? kind : 'cone'} is-${state}" data-task="${task}" data-who="${who}" style="left:${x}px;top:${y}px;--i:${i}"${to ? ` data-to="${to.x},${to.y}" data-then="${to.state}"` : ''}>
    <span class="pet-in"><span class="pet-f">${art(kind)}</span><span class="pet-z" aria-hidden="true">z<i>z</i><b>z</b></span><span class="pet-sp" aria-hidden="true">✦</span></span></div>`;

  return { SPRITES, SETS, SET_IDS, KINDS, NAMES, has, hasSet, setOf, kindFor, art, stamp, stampName, html };
})();
