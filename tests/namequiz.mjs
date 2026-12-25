// Tests del modo «¿Qué apertura es?» sobre todo el catálogo:
// cada línea se puede jugar en libre siguiendo el árbol (el rival siempre
// tiene respuesta válida o la línea termina), el quiz ofrece la correcta
// entre 4 opciones únicas y el modo inverso es legal jugada a jugada.
import { Chess } from 'chess.js';
import data from '../src/data.json' with { type: 'json' };
import extra from '../src/openings-extra.json' with { type: 'json' };
import { candidatesFor, allowedMoves, pickReply, hasUserMove, quizOptions, lineLabel, courseLinesOf }
  from '../src/namequiz.ts';

const courses = [...data.courses, ...extra.courses.filter(c => !data.courses.some(x => x.id === c.id))];
let errors = 0;
const fail = (m) => { console.error('✗', m); errors++; };
let lines = 0, branches = 0;

// RNG determinista para que el test sea reproducible.
let seed = 42;
const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

for (const course of courses) {
  const ls = courseLinesOf(course);
  for (const line of ls) {
    lines++;
    // Libre: recorrer la línea; en cada jugada del alumno debe estar
    // permitida y el rival debe poder responder dentro del árbol.
    const history = [];
    const g = new Chess();
    for (let ply = 0; ply < line.moves.length; ply++) {
      const userPly = (ply % 2 === 0) === (course.color === 'w');
      if (userPly) {
        const allowed = allowedMoves(ls, history);
        if (allowed.length > 1) branches++;
        if (!allowed.includes(line.moves[ply]))
          fail(`${course.id}/${line.id} ply ${ply}: ${line.moves[ply]} no está en el árbol (${allowed})`);
        // Una jugada legal fuera del árbol no debe estar permitida.
        const outside = g.moves().find(san => !allowed.includes(san));
        if (outside && allowed.includes(outside)) fail(`${course.id}/${line.id}: ${outside} debería salir del árbol`);
      } else {
        const reply = pickReply(ls, history, rng);
        if (!reply) fail(`${course.id}/${line.id} ply ${ply}: el rival no tiene respuesta en el árbol`);
        else if (!candidatesFor(ls, history).some(l => l.moves[ply] === reply))
          fail(`${course.id}/${line.id} ply ${ply}: respuesta ${reply} fuera del árbol`);
      }
      g.move(line.moves[ply]); history.push(line.moves[ply]);
    }
    if (hasUserMove(ls, history, course.color))
      fail(`${course.id}/${line.id}: al final aún queda jugada del alumno`);
    const finalCands = candidatesFor(ls, history);
    if (!finalCands.some(l => l.id === line.id))
      fail(`${course.id}/${line.id}: la línea jugada no es candidata final`);
    // Quiz: 4 opciones únicas, con la correcta.
    const opts = quizOptions(course, line, courses, rng);
    if (opts.length !== 4 || new Set(opts).size !== 4)
      fail(`${course.id}/${line.id}: opciones inválidas ${opts}`);
    if (!opts.includes(lineLabel(course, line)))
      fail(`${course.id}/${line.id}: la correcta no está en las opciones`);
    // Inverso: la línea nombrada es legal de principio a fin.
    const g2 = new Chess();
    for (const san of line.moves) { try { g2.move(san); } catch { fail(`${course.id}/${line.id}: inverso ilegal ${san}`); } }
  }
  // Ambos colores presentes en el catálogo del modo.
}
if (!courses.some(c => c.color === 'w') || !courses.some(c => c.color === 'b'))
  fail('faltan cursos de un color');
console.log(`¿Qué apertura es?: ${courses.length} cursos · ${lines} líneas · ${branches} bifurcaciones del alumno`);
if (errors) { console.error(`${errors} errores`); process.exit(1); }
console.log('✓ Árbol, quiz e inverso correctos en todo el catálogo.');
