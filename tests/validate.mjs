// Validación de contenido y reglas: ninguna jugada ilegal en catálogo,
// cursos, puzzles ni finales; mates en 1 comprobados; reglas especiales.
import { Chess } from 'chess.js';
import data from '../src/data.json' with { type: 'json' };
import book from '../src/book.json' with { type: 'json' };
import extra from '../src/openings-extra.json' with { type: 'json' };
import repertoire from '../src/repertoire.json' with { type: 'json' };
import { explainMove } from '../src/explain.ts';
import { readFileSync } from 'node:fs';

let errors = 0;
const fail = (msg) => { console.error('✗', msg); errors++; };

for (const c of data.catalog) {
  const g = new Chess();
  for (const m of c.moves) { try { g.move(m); } catch { fail(`catálogo ${c.id}: jugada ilegal ${m}`); } }
}
if (data.catalog.length < 24) fail('catálogo con menos de 24 aperturas');

let userMoves = 0;
for (const course of data.courses) {
  for (const s of course.sections) for (const l of s.lines) {
    const g = new Chess();
    l.moves.forEach((m, i) => {
      try { g.move(m); } catch { fail(`línea ${l.id} ply ${i}: ${m} ilegal en ${g.fen()}`); }
      if ((i % 2 === 0) === (course.color === 'w')) userMoves++;
    });
    if (!Object.keys(l.notes).length) fail(`línea ${l.id} sin explicaciones`);
    const b = book[l.id];
    if (!b || b.length !== l.moves.length) fail(`libro ${l.id}: ${b?.length ?? 0} textos para ${l.moves.length} jugadas`);
    else if (b.some(t => !t || t.length < 60)) fail(`libro ${l.id}: explicación demasiado corta`);
    for (const [ply, opts] of Object.entries(l.alternatives ?? {})) for (const o of opts) {
      const g2 = new Chess(); l.moves.slice(0, +ply).forEach(m => g2.move(m));
      try { g2.move(o.san); for (const m of o.continuation) g2.move(m); }
      catch { fail(`alternativa ${l.id} ply ${ply} ${o.san}: continuación ilegal`); }
      if (!o.quality || !o.why) fail(`alternativa ${l.id} ${o.san} sin valoración`);
    }
  }
}

for (const p of data.puzzles) {
  const g = new Chess(p.fen);
  for (const m of p.solution) { try { g.move(m); } catch { fail(`puzzle ${p.id}: ${m} ilegal`); } }
  if (p.theme === 'mate' && p.solution.length === 1 && !g.isCheckmate()) fail(`puzzle ${p.id} no es mate`);
}
if (data.puzzles.length < 20) fail('menos de 20 puzzles');

for (const e of data.endgames) { try { new Chess(e.fen); } catch { fail(`final ${e.id}: FEN inválido`); } }
if (data.endgames.length < 6) fail('menos de 6 finales');

// Reglas especiales: enroque, captura al paso, coronación, ahogado.
const g1 = new Chess(); ['e4','e5','Nf3','Nc6','Bc4','Bc5','O-O'].forEach(m=>g1.move(m));
if (!g1.get('g1') || g1.get('g1').type !== 'k') fail('enroque corto falló');
const g2 = new Chess(); ['e4','a6','e5','d5','exd6'].forEach(m=>g2.move(m));
if (g2.get('d5')) fail('captura al paso falló');
const g3 = new Chess('8/5P1k/8/8/8/8/8/6K1 w - - 0 1'); g3.move('f8=Q');
if (!g3.get('f8') || g3.get('f8').type !== 'q') fail('coronación falló');
const g4 = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
if (!g4.isStalemate()) fail('ahogado no detectado');

// Investigar en prosa: error que pierde pieza, desarrollo y debilidad de rey.
const prose1 = explainMove('r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', 'Ng5',
  { quality: 'error', lossCp: 300, bestSan: 'd3', replySan: 'd5' });
if (!prose1.includes('se pierde material') || !prose1.includes('Pierde unos 3,00')) fail(`prosa error: ${prose1}`);
const prose2 = explainMove(new Chess().fen(), 'Nf3', { quality: 'la mejor', evalLabel: '+0.25', replySan: 'd5' });
if (!prose2.includes('desarrolla el caballo') || !prose2.includes('ocupa el centro')) fail(`prosa desarrollo: ${prose2}`);
const prose3 = explainMove('6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1', 'g4',
  { quality: 'imprecisión', lossCp: 50, bestSan: 'Kf1' });
if (!prose3.includes('peón del enroque')) fail(`prosa rey: ${prose3}`);
if (explainMove(new Chess().fen(), 'e4', {}) !== explainMove(new Chess().fen(), 'e4', {}))
  fail('prosa no determinista');

// Lichess: bullet por defecto en la petición y estadísticas por ritmo.
const lichessSrc = readFileSync(new URL('../src/lichess.ts', import.meta.url), 'utf8');
if (!lichessSrc.includes("['bullet', 'blitz', 'rapid', 'classical']")) fail('bullet no está en los ritmos por defecto');
if (!lichessSrc.includes("perfType: (opts.speeds?.length ? opts.speeds : LICHESS_SPEEDS).join(',')"))
  fail('la petición Lichess no usa los ritmos elegidos');
if (!lichessSrc.includes('bySpeed') || !lichessSrc.includes('speedDone')) fail('sin estadísticas por ritmo');

let extraLines=0, extraPos=0;
for (const course of extra.courses) for (const sec of course.sections) for (const l of sec.lines) {
  extraLines++; const g=new Chess();
  l.moves.forEach((m,i)=>{ try{g.move(m);}catch{ fail(`extra ${l.id} ply ${i}: ${m} ilegal`); }
    if((i%2===0)===(course.color==='w')) extraPos++; });
  if (!l.summary?.advantage || !l.summary?.plan) fail(`extra ${l.id} sin resumen`);
}
if (extraLines < 120) fail(`solo ${extraLines} líneas extra`);
for (const sec of ['improve','keep','new']) for (const r of repertoire[sec])
  if (![...data.courses,...extra.courses].some(c=>c.id===r.courseId)) fail(`repertorio curso inexistente ${r.courseId}`);
const bank = JSON.parse(readFileSync(new URL('../public/puzzles.json', import.meta.url),'utf8'));
if (bank.puzzles.length < 5000) fail(`banco puzzles ${bank.puzzles.length}`);
for (const [id,fen,moves,rating,theme] of bank.puzzles) {
  const g=new Chess(fen); const uci=moves.split(' ');
  if (uci.length<2||uci.length>6||uci.length%2) fail(`puzzle ${id} longitud ${uci.length}`);
  for (const u of uci) { try{ g.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]||'q'}); }catch{ fail(`puzzle ${id} ilegal ${u}`); break; } }
  if (theme.startsWith('mate') && !g.isCheckmate()) fail(`puzzle ${id} no mate`);
}

// v1.8: corte en teoría — ninguna línea original pasa de la teoría sana
// (auditoría Stockfish scripts/audit-lines.mjs, pérdida >90 cp) y el
// tablero de Investigar va a tamaño normal, no pequeñito.
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
if (!css.includes('.explore-lesson .boardwrap.lesson-board{max-width:min(100%,520px,calc(100dvh - 360px))'))
  fail('Investigar sin tablero a tamaño normal');
const itA4 = data.courses[0].sections.flatMap(s=>s.lines).find(l=>l.id==='it-a4');
if (itA4.moves.includes('d4')) fail('it-a4 sigue obligando a d4 colgando el alfil de c4');
if (!itA4.moves.includes('Bb3')) fail('it-a4 sin la retirada teórica Ab3');
for (const c of extra.courses) for (const sec of c.sections) for (const l of sec.lines)
  if (l.id === 'apertura-alfil-3') fail('Krejcik refutada sigue en el catálogo');

console.log(`Banco puzzles: ${bank.puzzles.length}`);
console.log(`Extra: ${extra.courses.length} cursos · ${extraLines} líneas · ${extraPos} posiciones`);
console.log(`Catálogo: ${data.catalog.length} aperturas · Cursos: ${data.courses.length} (${userMoves} jugadas del alumno) · Puzzles: ${data.puzzles.length} · Finales: ${data.endgames.length}`);
if (errors) { console.error(`${errors} errores`); process.exit(1); }
console.log('✓ Todo el contenido es legal y los mates en 1 son mate.');
