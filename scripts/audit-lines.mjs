// Auditoría de líneas de Chess Cross con Stockfish (nodos fijos).
// Regla de Israel (2026-12-25): las líneas llegan hasta la teoría
// demostrada y no más allá; nunca se obliga a jugar un error. Mide,
// para cada jugada del alumno, la pérdida frente a la mejor jugada
// según Stockfish y la evaluación final desde su lado.
// Uso: node scripts/audit-lines.mjs [nodos] [filtroCurso]
// Corte aplicado en los datos: pérdida > 90 cp (error según qualityOf
// en la app) => la línea se corta antes de esa jugada, salvo gambitos
// teóricos tempranos documentados como excepción.
import { Chess } from 'chess.js';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
const APP = new URL('..', import.meta.url).pathname;
const data = JSON.parse(readFileSync(APP + 'src/data.json', 'utf8'));
const extra = JSON.parse(readFileSync(APP + 'src/openings-extra.json', 'utf8'));
const NODES = +process.argv[2] || 60000;
const FILTER = process.argv[3] || '';
const eng = spawn(process.execPath, [APP + 'node_modules/stockfish/bin/stockfish-19-lite-single.js'], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiter = null, lastInfo = '';
eng.stdout.on('data', d => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) { if (l.startsWith('info depth') && l.includes(' score ')) lastInfo = l; if (waiter && waiter.re.test(l)) { const w = waiter; waiter = null; w.resolve(l); } } });
const send = s => eng.stdin.write(s + '\n');
const wait = re => new Promise(r => waiter = { re, resolve: r });
send('uci'); await wait(/uciok/);
send('setoption name Threads value 1'); send('setoption name Hash value 64');
send('isready'); await wait(/readyok/);
const cache = new Map();
async function evalFen(fen) {
  if (cache.has(fen)) return cache.get(fen);
  lastInfo = ''; send('position fen ' + fen); send('go nodes ' + NODES);
  const bm = await wait(/^bestmove/);
  const m = lastInfo.match(/score (cp|mate) (-?\d+)/);
  let cp = 0; if (m) cp = m[1] === 'mate' ? (+m[2] > 0 ? 10000 : -10000) : +m[2];
  if (fen.split(' ')[1] === 'b') cp = -cp;
  const r = { cp, best: bm.split(' ')[1] }; cache.set(fen, r); return r;
}
const courses = [...data.courses, ...extra.courses].filter(c => !FILTER || c.id.includes(FILTER));
let worst = [], lines = 0, badLines = 0;
for (const course of courses) {
  for (const sec of course.sections) for (const line of sec.lines) {
    lines++;
    const g = new Chess(); const rows = [];
    for (let ply = 0; ply < line.moves.length; ply++) {
      const isUser = (ply % 2 === 0) === (course.color === 'w');
      const before = g.fen(); const mv = g.move(line.moves[ply]);
      if (isUser) {
        const b = await evalFen(before), a = await evalFen(g.fen());
        const sign = course.color === 'w' ? 1 : -1;
        const loss = sign * (b.cp - a.cp);
        rows.push({ ply, move: mv.san, loss, evalAfter: sign * a.cp });
        worst.push({ course: course.id, line: line.id, ply, move: mv.san, loss, evalAfter: sign * a.cp });
      }
    }
    const bad = rows.filter(r => r.loss > 50);
    if (rows.some(r => r.loss > 90)) badLines++;
    console.log(course.id, line.id, line.moves.length + 'ply', 'maxLoss', Math.max(...rows.map(r => r.loss)), 'finalEvalUser', rows.at(-1)?.evalAfter, bad.length ? 'BAD ' + bad.map(r => `ply${r.ply} ${r.move} -${r.loss}`).join(', ') : '');
  }
}
worst.sort((a, b) => b.loss - a.loss);
console.log('\nWORST 40'); for (const w of worst.slice(0, 40)) console.log(w.loss, w.course, w.line, 'ply' + w.ply, w.move, 'evalAfter', w.evalAfter);
console.log(`lineas ${lines} · con error >90: ${badLines} · posiciones ${cache.size} · nodos ${NODES}`);
send('quit'); eng.kill();
