import { Chess } from 'chess.js';

// Piezas cburnett (Colin M.L. Burnett), SVG de Lichess, usadas bajo licencia BSD. Ver README.
const PIECE_FILE: Record<string,string> = { k:'K', q:'Q', r:'R', b:'B', n:'N', p:'P' };
export interface BoardOpts {
  orientation?: 'w' | 'b';
  selected?: string | null;
  targets?: string[];
  lastMove?: { from: string; to: string } | null;
  arrow?: { from: string; to: string } | null;
  arrows?: { from: string; to: string; color?: string }[];
  interactive?: boolean;
  mini?: boolean;
  marks?: Record<string, string>; // casilla -> '?' | '!'
}
const files = 'abcdefgh';
export function squareXY(sq: string, orientation: 'w' | 'b') {
  const f = files.indexOf(sq[0]), r = +sq[1] - 1;
  return orientation === 'w' ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
}

export function boardHTML(fen: string, opts: BoardOpts = {}): string {
  const orientation = opts.orientation ?? 'w';
  const game = new Chess(fen);
  // Rey en jaque en rojo: se localiza el rey del bando al que le toca mover.
  let checkSq = '';
  if (game.inCheck()) {
    for (const row of game.board()) for (const pc of row)
      if (pc && pc.type === 'k' && pc.color === game.turn()) checkSq = pc.square;
  }
  let cells = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const f = orientation === 'w' ? x : 7 - x;
    const r = orientation === 'w' ? 7 - y : y;
    const sq = files[f] + (r + 1);
    const piece = game.get(sq as never);
    const dark = (f + r) % 2 === 0;
    const cls = ['sq', dark ? 'dark' : 'light',
      opts.selected === sq ? 'sel' : '',
      opts.lastMove?.from === sq ? 'last last-from' : '',
      opts.lastMove?.to === sq ? 'last last-to' : '',
      opts.targets?.includes(sq) ? (piece ? 'target-cap' : 'target') : '',
      checkSq === sq ? 'check' : ''].join(' ');
    const coord = !opts.mini && x === 0 ? `<span class="coord rank">${r + 1}</span>` : '';
    const coordF = !opts.mini && y === 7 ? `<span class="coord file">${files[f]}</span>` : '';
    const p = piece ? `<img class="piece-img" decoding="sync" src="./piece/${piece.color}${PIECE_FILE[piece.type]}.svg" alt="" draggable="false">` : '';
    const mark = opts.marks?.[sq] ? `<span class="mark ${opts.marks[sq] === '!' ? 'good' : 'bad'}">${opts.marks[sq]}</span>` : '';
    cells += `<div class="${cls}" data-sq="${sq}" ${opts.interactive ? `data-square="${sq}" role="button" aria-label="${sq}"` : ''}>${coord}${coordF}${p}${mark}</div>`;
  }
  const arrowList = [...(opts.arrow ? [{ ...opts.arrow, color: '#3e7d3a' }] : []), ...(opts.arrows ?? [])];
  let arrow = '';
  if (arrowList.length) {
    const defs = arrowList.map((ar, i) => `<marker id="ah${i}" markerWidth="4" markerHeight="4" refX="2.6" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="${ar.color ?? '#3e7d3a'}"/></marker>`).join('');
    const lines = arrowList.map((ar, i) => {
      const a = squareXY(ar.from, orientation), b = squareXY(ar.to, orientation);
      const x1 = (a.x + .5) * 12.5, y1 = (a.y + .5) * 12.5, x2 = (b.x + .5) * 12.5, y2 = (b.y + .5) * 12.5;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${ar.color ?? '#3e7d3a'}" stroke-width="2.4" stroke-linecap="round" opacity="0.85" marker-end="url(#ah${i})"/>`;
    }).join('');
    arrow = `<svg class="arrows" viewBox="0 0 100 100" preserveAspectRatio="none"><defs>${defs}</defs>${lines}</svg>`;
  }
  return `<div class="board ${opts.mini ? 'mini' : ''}" data-orientation="${orientation}">${cells}${arrow}</div>`;
}
export function fenAfter(moves: string[]): string {
  const g = new Chess();
  for (const m of moves) { try { g.move(m); } catch { break; } }
  return g.fen();
}
