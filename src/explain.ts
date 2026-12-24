// Explicaciones en prosa del modo Investigar, sin IA en vivo: análisis
// determinista de la posición (ataques, material, rey, centro, estructura)
// combinado con la evaluación de Stockfish. Misma posición y jugada,
// misma explicación.
import { Chess } from 'chess.js';

const NAME: Record<string, string> = { k: 'rey', q: 'dama', r: 'torre', b: 'alfil', n: 'caballo', p: 'peón' };
const ART: Record<string, string> = { k: 'el rey', q: 'la dama', r: 'la torre', b: 'el alfil', n: 'el caballo', p: 'el peón' };
const VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const FILES = 'abcdefgh';
const other = (c: string) => (c === 'w' ? 'b' : 'w');
const sq = (f: number, r: number) => FILES[f] + (r + 1);
const xy = (s: string) => ({ f: FILES.indexOf(s[0]), r: +s[1] - 1 });
const list = (xs: string[]) => xs.length <= 1 ? (xs[0] ?? '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1];
const pawns = (cp: number) => (Math.abs(cp) / 100).toFixed(2).replace('.', ',');

function attackersOf(g: Chess, square: string, by: string) {
  return g.attackers(square as never, by as never)
    .map(s => ({ sq: s as string, piece: g.get(s as never)! }))
    .filter(a => a.piece)
    .sort((a, b) => VAL[a.piece.type] - VAL[b.piece.type]);
}
/** Balance de una secuencia de capturas en una casilla (SEE simplificado). */
function see(g: Chess, square: string, side: string): number {
  const target = g.get(square as never);
  if (!target) return 0;
  const atks = attackersOf(g, square, side);
  if (!atks.length) return 0;
  const a = atks[0];
  const g2 = new Chess(g.fen());
  // Turno forzado al bando que captura para poder ejecutar la captura.
  const parts = g2.fen().split(' '); parts[1] = side; parts[3] = '-';
  const g3 = new Chess(parts.join(' '));
  try { g3.move({ from: a.sq, to: square, promotion: 'q' }); } catch { return 0; }
  return VAL[target.type] - Math.max(0, see(g3, square, other(side)));
}
function kingSq(g: Chess, color: string): string {
  for (const row of g.board()) for (const p of row)
    if (p && p.type === 'k' && p.color === color) return p.square;
  return color === 'w' ? 'e1' : 'e8';
}
function pawnFiles(g: Chess, color: string): number[] {
  const n = Array(8).fill(0);
  for (const row of g.board()) for (const p of row)
    if (p && p.type === 'p' && p.color === color) n[xy(p.square).f]++;
  return n;
}
/** Clavada o rayos X: pieza deslizante que apunta a través de una pieza
 *  enemiga hacia su rey o su dama. */
function pinOrSkewer(g: Chess, from: string, color: string): string | null {
  const piece = g.get(from as never);
  if (!piece || !'brq'.includes(piece.type)) return null;
  const dirs = piece.type === 'b' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]]
    : piece.type === 'r' ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
    : [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
  const { f, r } = xy(from);
  for (const [df, dr] of dirs) {
    let seen: { sq: string; type: string } | null = null;
    for (let i = 1; i < 8; i++) {
      const nf = f + df * i, nr = r + dr * i;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) break;
      const s = sq(nf, nr), p = g.get(s as never);
      if (!p) continue;
      if (p.color === color) break;
      if (!seen) { seen = { sq: s, type: p.type }; continue; }
      if (p.type === 'k')
        return `clava ${ART[seen.type]} de ${seen.sq} contra su rey`;
      if (p.type === 'q' && seen.type !== 'p')
        return `apunta a través de ${ART[seen.type]} de ${seen.sq} hacia la dama de ${s}`;
      break;
    }
  }
  return null;
}

export interface ExplainOpts {
  lossCp?: number;          // pérdida frente a la mejor, desde el que mueve
  evalLabel?: string;       // evaluación tras la jugada, desde el alumno
  bestSan?: string;         // mejor jugada si no es esta
  bestLabel?: string;
  replySan?: string;        // mejor respuesta rival tras esta jugada
  quality?: string;         // buena | imprecisión | error | la mejor
}

/** Idea breve de una jugada, sin evaluación (para alternativa y respuesta). */
export function moveIdea(beforeFen: string, san: string): string {
  const g = new Chess(beforeFen);
  let mv: any; try { mv = g.move(san); } catch { return ''; }
  return ideas(beforeFen, mv, g)[0] ?? '';
}

function ideas(beforeFen: string, mv: any, after: Chess): string[] {
  const out: string[] = [];
  const me = mv.color as string, foe = other(me);
  const before = new Chess(beforeFen);
  const piece = mv.promotion ?? mv.piece;

  if (after.isCheckmate()) out.push('es jaque mate');
  else if (mv.san.includes('+')) out.push('da jaque y obliga al rey rival a reaccionar');
  if (mv.flags.includes('k') || mv.flags.includes('q'))
    out.push('pone el rey a salvo y acerca la torre al centro');
  if (mv.promotion) out.push(`corona y crea una ${NAME[mv.promotion]} nueva`);

  // Captura: ¿gana material o la recaptura lo devuelve?
  if (mv.captured) {
    const gain = see(after, mv.to, foe); // lo que el rival recupera capturando ahí
    const net = VAL[mv.captured] - Math.max(0, gain);
    if (net >= 1) out.push(`gana ${ART[mv.captured]} de ${mv.to} sin compensación suficiente`);
    else if (net <= -1) out.push(`captura ${ART[mv.captured]} de ${mv.to}, pero la recaptura deja a ${ART[piece]} perdido: sale perdiendo material`);
    else out.push(`cambia ${ART[piece]} por ${ART[mv.captured]} de ${mv.to}`);
  }

  // Pieza movida en peligro (si no se explicó ya por la captura).
  if (!mv.captured && piece !== 'k' && piece !== 'p') {
    const gain = see(after, mv.to, foe);
    if (gain >= 1) {
      const atk = attackersOf(after, mv.to, foe)[0];
      out.push(`deja ${ART[piece]} en ${mv.to} a tiro de ${ART[atk.piece.type]} de ${atk.sq}, sin defensa bastante: se pierde material`);
    }
  }
  if (piece === 'p') {
    const gain = see(after, mv.to, foe);
    if (gain >= 1 && !mv.captured) out.push(`el peón de ${mv.to} queda atacado y sin defensa: se pierde`);
  }

  // Ataques nuevos de la pieza movida.
  const attacked: string[] = [];
  for (const row of after.board()) for (const p of row) {
    if (!p || p.color !== foe || p.type === 'k') continue;
    if (attackersOf(after, p.square, me).some(a => a.sq === mv.to)
        && !attackersOf(before, p.square, me).some(a => a.sq === mv.from))
      attacked.push(`${ART[p.type]} de ${p.square}`);
  }
  const pin = pinOrSkewer(after, mv.to, me);
  if (attacked.length >= 2 && VAL[piece] <= 3)
    out.push(`ataca a la vez ${list(attacked)}: una horquilla en toda regla`);
  else if (attacked.length)
    out.push(`ataca ${list(attacked.slice(0, 2))}`);
  if (pin) out.push(pin);

  // Ataque descubierto al mover la pieza que tapaba.
  for (const row of after.board()) for (const p of row) {
    if (!p || p.color !== foe || p.type === 'p') continue;
    const now = attackersOf(after, p.square, me).filter(a => a.sq !== mv.to);
    const was = new Set(attackersOf(before, p.square, me).map(a => a.sq));
    const fresh = now.find(a => !was.has(a.sq) && 'brq'.includes(a.piece.type));
    if (fresh) { out.push(`al moverse descubre el ataque ${fresh.piece.type === 'q' ? 'de la dama' : 'del ' + NAME[fresh.piece.type]} de ${fresh.sq} sobre ${ART[p.type]} de ${p.square}`); break; }
  }

  // Defensa: cubre una pieza propia atacada o bloquea.
  for (const row of after.board()) for (const p of row) {
    if (!p || p.color !== me || p.square === mv.to || p.type === 'k') continue;
    const wasAttacked = attackersOf(before, p.square, foe).length > 0
      && attackersOf(before, p.square, me).length === 0;
    if (wasAttacked && attackersOf(after, p.square, me).some(a => a.sq === mv.to)) {
      out.push(`defiende ${ART[p.type]} de ${p.square}, que estaba atacado`);
      break;
    }
  }

  // Desarrollo y centro.
  const backRank = me === 'w' ? '1' : '8';
  if ('nb'.includes(piece) && mv.from[1] === backRank)
    out.push(`desarrolla ${ART[piece]} y lo acerca al centro`);
  if (piece === 'p' && 'de'.includes(mv.to[0]) && '45'.includes(mv.to[1]))
    out.push('ocupa el centro y abre líneas a las piezas');
  else if (piece === 'p' && 'cd'.includes(mv.to[0]) && '45'.includes(mv.to[1]))
    out.push('gana espacio y disputa el centro');

  // Rey propio: peones del enroque que se mueven, rey al centro.
  const k = kingSq(after, me), kx = xy(k).f;
  if (piece === 'p' && Math.abs(xy(mv.from).f - kx) <= 1 && Math.abs(xy(mv.from).r - xy(k).r) <= 1
      && (k === 'g1' || k === 'g8' || k === 'c1' || k === 'c8' || k === 'h1' || k === 'h8' || k === 'a1' || k === 'a8'))
    out.push('mueve un peón del enroque y deja casillas débiles junto a su rey');
  if (piece === 'k' && !mv.flags.includes('k') && !mv.flags.includes('q')
      && 'cdef'.includes(mv.to[0]) && '12345678'.includes(mv.to[1])
      && (me === 'w' ? mv.to[1] !== '1' : mv.to[1] !== '8'))
    out.push('deja el rey en el centro, expuesto a los ataques');

  // Estructura de peones: doblados o aislados nuevos.
  if (piece === 'p') {
    const b = pawnFiles(before, me), a = pawnFiles(after, me);
    const f = xy(mv.to).f;
    if (a[f] >= 2 && b[f] < 2) out.push(`deja peones doblados en la columna ${FILES[f]}`);
    else if (a[f] >= 1 && (f === 0 || a[f - 1] === 0) && (f === 7 || a[f + 1] === 0)
        && !((f === 0 || b[f - 1] === 0) && (f === 7 || b[f + 1] === 0) && b[f] >= 1))
      out.push(`deja el peón de ${mv.to} aislado, sin peones vecinos que lo defiendan`);
  }
  return out;
}

/** Explicación completa en prosa breve de una jugada investigada. */
export function explainMove(beforeFen: string, san: string, opts: ExplainOpts = {}): string {
  const g = new Chess(beforeFen);
  let mv: any; try { mv = g.move(san); } catch { return `${san} jugada.`; }
  const found = ideas(beforeFen, mv, g);
  const sentences: string[] = [];

  const verdict = opts.quality === 'la mejor' ? 'es la mejor jugada'
    : opts.quality ? `es ${opts.quality === 'error' ? 'un error' : opts.quality === 'buena' ? 'buena' : 'una ' + opts.quality}` : '';
  const main = found.slice(0, 2);
  let first = `${san}${verdict ? ' ' + verdict : ''}`;
  if (main.length) first += `: ${list(main)}`;
  sentences.push(first + '.');

  if (opts.lossCp !== undefined && opts.lossCp > 30 && opts.bestSan && opts.bestSan !== san) {
    const idea = moveIdea(beforeFen, opts.bestSan);
    sentences.push(`Pierde unos ${pawns(opts.lossCp)} peones de evaluación frente a ${opts.bestSan}${opts.bestLabel ? ` (${opts.bestLabel})` : ''}${idea ? `, que ${idea}` : ''}.`);
  } else if (opts.evalLabel) {
    sentences.push(`La evaluación queda en ${opts.evalLabel} para ti.`);
  }

  if (opts.replySan) {
    const idea = moveIdea(g.fen(), opts.replySan);
    sentences.push(`La mejor respuesta es ${opts.replySan}${idea ? `: ${idea}` : ''}.`);
  }
  return sentences.join(' ');
}
