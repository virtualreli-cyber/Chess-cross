// Lógica pura del modo «¿Qué apertura es?» (sin DOM): árbol de líneas de
// un curso, respuestas válidas del rival y opciones del quiz de nombre.
// La usa main.ts y la verifican los tests sobre las 226 líneas.

export interface QuizLine { id: string; title: string; moves: string[] }
export interface QuizCourse { id: string; name: string; color: string; sections: { lines: QuizLine[] }[] }

export const courseLinesOf = (course: QuizCourse): QuizLine[] =>
  course.sections.flatMap(s => s.lines);

/** Líneas compatibles con el historial jugado hasta ahora. */
export function candidatesFor(lines: QuizLine[], history: string[]): QuizLine[] {
  return lines.filter(l => history.every((san, i) => l.moves[i] === san));
}

/** Jugadas que el alumno puede hacer ahora sin salir del árbol. */
export function allowedMoves(lines: QuizLine[], history: string[]): string[] {
  const ply = history.length;
  return [...new Set(candidatesFor(lines, history)
    .filter(l => ply < l.moves.length).map(l => l.moves[ply]))];
}

/** Respuestas del rival que mantienen viva alguna línea del árbol. */
export function opponentReplies(lines: QuizLine[], history: string[]): string[] {
  return allowedMoves(lines, history);
}

/** Elige una respuesta válida, ponderada por cuántas líneas la contienen. */
export function pickReply(lines: QuizLine[], history: string[],
                          rng: () => number = Math.random): string | null {
  const cands = candidatesFor(lines, history).filter(l => history.length < l.moves.length);
  if (!cands.length) return null;
  const counts = new Map<string, number>();
  for (const l of cands) counts.set(l.moves[history.length], (counts.get(l.moves[history.length]) ?? 0) + 1);
  let r = rng() * cands.length;
  for (const [san, n] of counts) { r -= n; if (r < 0) return san; }
  return [...counts.keys()][counts.size - 1];
}

export const isUserPlyFor = (ply: number, color: string) => (ply % 2 === 0) === (color === 'w');

/** ¿Queda alguna jugada del alumno en las líneas compatibles? */
export function hasUserMove(lines: QuizLine[], history: string[], color: string): boolean {
  return candidatesFor(lines, history).some(l => {
    for (let ply = history.length; ply < l.moves.length; ply++)
      if (isUserPlyFor(ply, color)) return true;
    return false;
  });
}

export const lineLabel = (course: QuizCourse, line: QuizLine) => `${course.name} · ${line.title}`;

function shuffled<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 4 opciones plausibles: la correcta, otras líneas del mismo curso y,
    si faltan, líneas de cursos del mismo color. Sin duplicados. */
export function quizOptions(course: QuizCourse, line: QuizLine, allCourses: QuizCourse[],
                            rng: () => number = Math.random): string[] {
  const correct = lineLabel(course, line);
  const seen = new Set([correct]);
  const pool: string[] = [];
  const add = (c: QuizCourse, l: QuizLine) => {
    const label = lineLabel(c, l);
    if (!seen.has(label)) { seen.add(label); pool.push(label); }
  };
  for (const l of shuffled(courseLinesOf(course).filter(l => l.id !== line.id), rng)) add(course, l);
  const sameColor = shuffled(allCourses.filter(c => c.id !== course.id && c.color === course.color), rng);
  for (const c of sameColor) for (const l of shuffled(courseLinesOf(c), rng)) add(c, l);
  const others = shuffled(allCourses.filter(c => c.id !== course.id && c.color !== course.color), rng);
  for (const c of others) for (const l of shuffled(courseLinesOf(c), rng)) add(c, l);
  return shuffled([correct, ...pool.slice(0, 3)], rng);
}
