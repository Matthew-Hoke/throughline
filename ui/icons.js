'use strict';
// Small line icons for the board, drawn inline so they take the colour of
// their text. Status icons say not started / in progress / paused / done;
// kind-of-work icons are picked from the kind's id and name.

window.TLIcons = (() => {
  const P = {
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
    terminal: '<path d="M4 17l6-5-6-5M12 19h8"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    forward: '<path d="M4 12h15M13 6l6 6-6 6"/>',
    why: '<path d="M6 4v8a4 4 0 0 0 4 4h8"/><path d="M14 12l4 4-4 4"/>',
    code: '<path d="M9 8l-4 4 4 4M15 8l4 4-4 4"/>',
    prompt: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    pen: '<path d="M12 20h8"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    open: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    steps: '<path d="M4 6h10M4 12h16M4 18h7"/>',
    zoom: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3M11 8v6M8 11h6"/>',
    move: '<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    pointer: '<path d="M5 3l14 7-6.2 1.8L11 18z"/><path d="M13 13l5 5"/>',
    // status
    todo: '<circle cx="12" cy="12" r="8"/>',
    active: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
    paused: '<circle cx="12" cy="12" r="8"/><path d="M10 9v6M14 9v6"/>',
    done: '<circle cx="12" cy="12" r="8" fill="currentColor"/><path d="M8.5 12.2l2.4 2.4 4.8-5" stroke="var(--ink-on, #111318)"/>',
    // kinds of work
    art: '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.6-.9 1.1-1.8-.6-1-.1-2.2 1.1-2.2H17a4 4 0 0 0 4-4c0-5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
    swords: '<path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M9.5 6.5L11 5l3-2h3v3l-2 3-1.5 1.5"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    rocket: '<path d="M5 15c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-4A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    cycle: '<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    type: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    flag: '<path d="M5 21V4h12l-2 4 2 4H5"/>',
  };
  const svg = (name, cls = '') => `<svg class="ic${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[name] || P.code}</svg>`;
  const KIND = [
    [/art|anim|visual|graphic|look/i, 'art'], [/menu|mode|ui\b|interface|screen|layout|app/i, 'layout'],
    [/fight|combat|balance|battle/i, 'swords'], [/sound|music|audio/i, 'music'], [/engine|online|net|core|sim/i, 'chip'],
    [/ship|release|launch|test|proof/i, 'rocket'], [/colou?r/i, 'drop'], [/round|trip|sync/i, 'cycle'],
    [/scale|batch|big|file/i, 'layers'], [/type|font|profile/i, 'type'], [/quality|secur|safe/i, 'shield'],
    [/plan|design/i, 'flag'],
  ];
  const kind = cat => {
    const s = `${(cat && cat.id) || ''} ${(cat && cat.name) || ''}`;
    for (const [re, n] of KIND) if (re.test(s)) return n;
    return 'code';
  };
  const STATUS = { todo: 'not started', active: 'in progress', paused: 'paused', done: 'done' };
  const status = (st, cls = '') => `<span class="sti sti-${st}" title="${STATUS[st] || st}">${svg(st in P ? st : 'todo', cls)}</span>`;
  // The Bent T logo (same drawing as app/icon.svg): lime tile, the T's stem turns and runs off the edge.
  const mark = '<svg class="mark" viewBox="0 0 96 96" aria-hidden="true"><rect width="96" height="96" rx="22" fill="#4A66E8"/><path d="M22 30H70M46 30V60Q46 72 58 72H96" fill="none" stroke="#FFFFFF" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return { svg, kind, status, STATUS, mark };
})();
