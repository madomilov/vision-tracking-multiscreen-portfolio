// Keeps every open window aware of the others: where they are, and where the viewer's head is.
const STALE = 2500;

export function createSync() {
  const id = crypto.randomUUID();
  const channel = new BroadcastChannel('two-window-room');
  const me = { id, rank: Date.now(), x: 0, y: 0, w: 0, h: 0, camera: false, face: false, card: null };
  const peers = new Map();
  const listeners = {};
  let offset = null, sent = '', sentAt = 0;

  const send = (type, data) => channel.postMessage({ type, from: id, ...data });
  const announce = () => { sentAt = performance.now(); send('window', { win: me }); };

  // Where the page's top-left corner sits on the monitor. The browser only reports the outer window,
  // so guess the toolbar height, then correct it from the first real mouse move.
  function measure() {
    const side = Math.max(0, (outerWidth - innerWidth) / 2);
    const guess = { x: side, y: Math.max(0, outerHeight - innerHeight - side) };
    const o = offset ?? guess;
    me.x = screenX + o.x; me.y = screenY + o.y; me.w = innerWidth; me.h = innerHeight;
    me.raw = [screenX, screenY];
    const now = JSON.stringify(me);
    if (now !== sent || performance.now() - sentAt > 500) { sent = now; announce(); }
  }
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const o = { x: e.screenX - e.clientX - screenX, y: e.screenY - e.clientY - screenY };
    if (Math.abs(o.x) < 300 && o.y >= -20 && o.y < 400) offset = o;
  });
  addEventListener('resize', () => { offset = null; });

  channel.onmessage = ({ data }) => {
    if (data.type === 'window') {
      const isNew = !peers.has(data.from);
      peers.set(data.from, { ...data.win, at: performance.now() });
      if (isNew) { announce(); listeners.join?.(data.win); }
    } else if (data.type === 'bye') peers.delete(data.from);
    else if (data.type === 'ranks') { if (id in data.ranks) me.rank = data.ranks[id]; }
    listeners[data.type]?.(data);
  };
  addEventListener('pagehide', () => send('bye'));
  addEventListener('pageshow', (e) => { if (e.persisted) announce(); });
  setInterval(measure, 500);

  function windows() {
    for (const [k, p] of peers) if (performance.now() - p.at > STALE) peers.delete(k);
    return [me, ...peers.values()].sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
  }

  /** Window rectangles on the monitor. Wayland hides real positions, so there windows line up in a row. */
  function layout(place) {
    const all = windows();
    const hiddenPositions = all.length > 1 && all.every((w) => w.raw && w.raw[0] === all[0].raw?.[0] && w.raw[1] === all[0].raw[1]);
    const row = place === 'row' || (place === 'auto' && hiddenPositions);
    let x = 0;
    const rects = all.map((w) => {
      const r = { id: w.id, x: row ? x : w.x, y: w.y, w: w.w, h: w.h };
      x += w.w + 16;
      return r;
    });
    return { row, rects, mine: rects.find((r) => r.id === id), all };
  }

  function moveLeft() {
    const all = windows(), i = all.indexOf(me);
    if (i < 1) return;
    const other = all[i - 1], ranks = { [id]: other.rank, [other.id]: me.rank };
    peers.get(other.id).rank = me.rank;
    me.rank = other.rank;
    send('ranks', { ranks });
    announce();
  }

  return { me, measure, layout, moveLeft, send, on: (type, fn) => { listeners[type] = fn; } };
}
