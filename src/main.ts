import { Chess } from 'chess.js';
import data from './data.json';
import { boardHTML, fenAfter } from './board';
import { engine, ENGINE_INFO } from './engine';
import { progress, save, streak, dueReviews, srsAnswer, exportProgress, importProgress, markToday } from './store';
import './style.css';

const D = data as any;
const app = document.getElementById('app')!;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
let tab = 'hoy';
let view: any = { name: 'tab' }; // {name:'course'|'train'|'review'|'puzzle'|'endgame'|'analysis'|'lichess', ...}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => undefined);

function header(title: string, sub = '') {
  return `<header class="top"><div class="logo">♞</div><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="streak" title="Racha">🔥 ${streak()}</div></header>`;
}
function nav() {
  const items = [['hoy', '☀', 'Hoy'], ['aperturas', '♟', 'Aperturas'], ['puzzles', '🧩', 'Puzzles'], ['finales', '♜', 'Finales'], ['mas', '📊', 'Más']];
  return `<nav class="bottom">${items.map(([id, icon, label]) =>
    `<button class="${tab === id && view.name === 'tab' ? 'active' : ''}" data-action="tab" data-tab="${id}"><span>${icon}</span>${label}</button>`).join('')}</nav>`;
}
function render(html: string) { app.innerHTML = `<main>${html}</main>${nav()}`; window.scrollTo(0, 0); }

/* ---------- HOY ---------- */
function viewHoy() {
  const due = dueReviews();
  const acc = progress.stats.correct + progress.stats.wrong
    ? Math.round(100 * progress.stats.correct / (progress.stats.correct + progress.stats.wrong)) : null;
  render(`${header('Chess Cross', 'De 1700 a 2000, entendiendo el porqué')}
  <section class="hero">
    <h2>Entrenamiento de hoy</h2>
    <p>${due.length ? `Tienes <b>${due.length}</b> posiciones por repasar, empezando por las que más fallas.` : 'Sin repasos pendientes. Toca aprender línea nueva.'}</p>
    <div class="row">
      ${[5, 10, 20].map(m => `<button class="btn primary" data-action="session" data-min="${m}">Sesión ${m} min</button>`).join('')}
    </div>
    <p class="small">La sesión guía, pero no limita: después entrena lo que quieras, sin tope diario.</p>
  </section>
  <section class="grid2">
    <div class="card stat"><b>${streak()}</b><span>días de racha</span></div>
    <div class="card stat"><b>${acc === null ? '—' : acc + '%'}</b><span>precisión en cursos</span></div>
    <div class="card stat"><b>${progress.stats.puzzleRating}</b><span>rating de puzzles</span></div>
    <div class="card stat"><b>${Object.keys(progress.srs).length}</b><span>posiciones en repaso</span></div>
  </section>
  <h3 class="sec">Entrenamiento libre, ilimitado</h3>
  <div class="list">
    <button class="card link" data-action="tab" data-tab="aperturas">♟ Aperturas <span>Italiana y Caro-Kann jugables</span></button>
    <button class="card link" data-action="tab" data-tab="puzzles">🧩 Puzzles <span>por nivel y tema</span></button>
    <button class="card link" data-action="tab" data-tab="finales">♜ Finales <span>contra el motor</span></button>
    <button class="card link" data-action="analysis">🔎 Tablero de análisis <span>Stockfish en tu dispositivo</span></button>
  </div>`);
}

/* ---------- APERTURAS ---------- */
let catalogQuery = '', catalogColor = 'all';
function viewAperturas() {
  const list = D.catalog.filter((c: any) =>
    (catalogColor === 'all' || c.color === catalogColor) &&
    (c.name + c.eco).toLowerCase().includes(catalogQuery.toLowerCase()));
  render(`${header('Aperturas', 'Catálogo inicial · cursos jugables marcados')}
  <input class="search" id="q" type="search" placeholder="Buscar apertura o ECO…" value="${esc(catalogQuery)}">
  <div class="row chips">
    ${[['all', 'Todas'], ['w', 'Con blancas'], ['b', 'Con negras']].map(([v, l]) =>
      `<button class="chip ${catalogColor === v ? 'on' : ''}" data-action="catcolor" data-v="${v}">${l}</button>`).join('')}
  </div>
  <div class="cards">${list.map((c: any) => `
    <article class="card opening" data-action="opening" data-id="${c.id}">
      ${boardHTML(fenAfter(c.moves), { mini: true, orientation: c.color })}
      <div><h4>${esc(c.name)}</h4><p class="meta">${c.eco} · ${c.color === 'w' ? 'Blancas' : 'Negras'} · ${c.level}</p>
      <p class="small">${esc(c.idea)}</p>
      ${c.course ? '<span class="badge ok">Curso jugable</span>' : '<span class="badge">Próxima fase</span>'}</div>
    </article>`).join('') || '<p class="small">Sin resultados.</p>'}</div>`);
  const q = document.getElementById('q') as HTMLInputElement;
  q.addEventListener('input', () => { catalogQuery = q.value; const pos = q.selectionStart; viewAperturas(); const nq = document.getElementById('q') as HTMLInputElement; nq.focus(); nq.setSelectionRange(pos, pos); });
}

function courseById(id: string) { return D.courses.find((c: any) => c.id === id); }
function viewCourse(id: string) {
  const course = courseById(id);
  const done = new Set(progress.stats.linesDone);
  render(`${header(course.name, course.color === 'w' ? 'Con blancas' : 'Con negras')}
  <button class="btn ghost" data-action="tab" data-tab="aperturas">← Aperturas</button>
  <p class="intro">${esc(course.intro)}</p>
  ${course.sections.map((s: any) => `<h3 class="sec">${esc(s.title)}</h3><p class="small">${esc(s.goal)}</p>
    <div class="list">${s.lines.map((l: any) => `
      <button class="card link" data-action="train" data-course="${course.id}" data-line="${l.id}">
        ${done.has(l.id) ? '✅' : l.kind === 'castigo' ? '⚔️' : '♟'} ${esc(l.title)}
        <span>${l.kind === 'castigo' ? 'Línea castigo' : l.kind === 'variacion' ? 'Variación' : 'Curso'} · ${esc(l.goal)}</span>
      </button>`).join('')}</div>`).join('')}`);
}

/* ---------- ENTRENADOR DE LÍNEAS + REPASOS ---------- */
interface TrainState {
  course: any; line: any; game: Chess; ply: number; selected: string | null;
  feedback: string; arrow: any; last: any; mistakes: number; queue: any[]; sessionMin?: number; started: number; doneCount: number;
}
let T: TrainState | null = null;
let R: any = null; // repaso suelto

function noteFor(line: any, ply: number): string {
  const keys = Object.keys(line.notes).map(Number).sort((a, b) => a - b);
  const k = [...keys].reverse().find(k => k <= ply + 1);
  return k !== undefined ? line.notes[String(k)] : '';
}
function startLine(courseId: string, lineId: string, queue: any[] = [], sessionMin?: number) {
  const course = courseById(courseId);
  const line = course.sections.flatMap((s: any) => s.lines).find((l: any) => l.id === lineId);
  T = { course, line, game: new Chess(), ply: 0, selected: null, feedback: '', arrow: null, last: null, mistakes: 0, queue, sessionMin, started: Date.now(), doneCount: 0 };
  view = { name: 'train' }; tab = 'aperturas';
  advanceOpponent();
}
function isUserPly(ply: number, color: string) { return (ply % 2 === 0) === (color === 'w'); }
function advanceOpponent() {
  if (!T) return;
  if (T.ply >= T.line.moves.length) return finishLine();
  if (!isUserPly(T.ply, T.course.color)) {
    const san = T.line.moves[T.ply];
    setTimeout(() => {
      if (!T) return;
      const mv = T.game.move(san); T.last = { from: mv.from, to: mv.to }; T.ply++;
      renderTrain(); advanceOpponent();
    }, 450);
  }
  renderTrain();
}
function renderTrain() {
  if (!T) return;
  const userTurn = T.ply < T.line.moves.length && isUserPly(T.ply, T.course.color);
  const targets = T.selected ? T.game.moves({ square: T.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header(T.course.name, T.line.title)}
  <button class="btn ghost" data-action="course" data-id="${T.course.id}">← Salir</button>
  <p class="goal">🎯 ${esc(T.line.goal)}</p>
  <div class="boardwrap" id="board">${boardHTML(T.game.fen(), { orientation: T.course.color, selected: T.selected, targets, lastMove: T.last, arrow: T.arrow, interactive: userTurn && !T.feedback })}</div>
  <p class="turn">${T.feedback ? '' : userTurn ? `Tu turno (${T.course.color === 'w' ? 'blancas' : 'negras'}): juega la jugada del repertorio` : 'Responde el rival…'}</p>
  ${T.feedback ? `<div class="feedback">${T.feedback}<div class="row"><button class="btn primary" data-action="retry">Entendido, repetirla</button></div></div>`
    : `<div class="row"><button class="btn" data-action="hint">💡 Pista</button><button class="btn" data-action="idea">🧠 Ver la idea</button><button class="btn" data-action="analysis-fen">🔎 Motor</button></div>
       <p class="small center">Jugada ${Math.min(T.ply + 1, T.line.moves.length)} de ${T.line.moves.length} · errores en esta línea: ${T.mistakes}</p>`}`);
}
function trainMove(from: string, to: string) {
  if (!T || T.feedback) return;
  const expectedSan = T.line.moves[T.ply];
  const probe = new Chess(T.game.fen());
  let mv: any;
  try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  const key = `${T.course.id}:${T.line.id}:${T.ply}`;
  const label = `${T.course.name} · ${T.line.title}`;
  if (mv.san === expectedSan) {
    srsAnswer(key, T.game.fen(), expectedSan, label, true);
    T.game.move(expectedSan); T.last = { from: mv.from, to: mv.to }; T.ply++; T.selected = null; T.arrow = null;
    renderTrain(); advanceOpponent();
  } else {
    srsAnswer(key, T.game.fen(), expectedSan, label, false, mv.san);
    T.mistakes++;
    const exp = new Chess(T.game.fen()).move(expectedSan);
    T.arrow = { from: exp.from, to: exp.to }; T.selected = null;
    const note = noteFor(T.line, T.ply);
    T.feedback = `<p>❌ <b>${esc(mv.san)}</b> no es la del repertorio. La jugada es <b>${esc(expectedSan)}</b> (flecha verde).</p>
      ${note ? `<p>🧠 <b>Por qué:</b> ${esc(note)}</p>` : ''}
      <p class="small">Esta posición volverá a salirte en los repasos hasta que salga sola.</p>`;
    renderTrain();
  }
}
function finishLine() {
  if (!T) return;
  if (!progress.stats.linesDone.includes(T.line.id)) progress.stats.linesDone.push(T.line.id);
  markToday(); save();
  const next = T.queue.shift();
  const mistakes = T.mistakes, title = T.line.title;
  if (next) {
    render(`${header('Sesión', '')}<div class="card center"><h2>✅ ${esc(title)}</h2>
      <p>${mistakes ? `Con ${mistakes} error(es): esas posiciones ya están en tu repaso espaciado.` : 'Sin errores. Así se sube a 2000.'}</p>
      <button class="btn primary" data-action="next-in-queue">Siguiente ejercicio</button>
      <button class="btn ghost" data-action="tab" data-tab="hoy">Terminar por hoy (puedes seguir libre)</button></div>`);
    (window as any).__next = next; T = null; return;
  }
  render(`${header('Línea completada', '')}<div class="card center"><h2>✅ ${esc(title)}</h2>
    <p>${mistakes ? `Con ${mistakes} error(es) que volverán en tus repasos.` : 'Sin errores. Dominada por hoy; volverá espaciada para fijarla.'}</p>
    <div class="row center"><button class="btn primary" data-action="course" data-id="${T.course.id}">Otra línea</button>
    <button class="btn" data-action="tab" data-tab="hoy">Hoy</button></div></div>`);
  T = null;
}
function startReview(rec: any, queue: any[] = []) {
  R = { rec, game: new Chess(rec.fen), selected: null, feedback: '', arrow: null, queue };
  view = { name: 'review' }; renderReview();
}
function renderReview() {
  if (!R) return;
  const color = R.game.turn();
  const targets = R.selected ? R.game.moves({ square: R.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Repaso espaciado', R.rec.label)}
  <p class="goal">Posición que fallaste ${R.rec.lapses} vez/veces${R.rec.lastError ? ` (jugaste ${esc(R.rec.lastError)})` : ''}. ¿Cuál es la jugada?</p>
  <div class="boardwrap" id="board">${boardHTML(R.game.fen(), { orientation: color, selected: R.selected, targets, arrow: R.arrow, interactive: !R.feedback })}</div>
  ${R.feedback ? `<div class="feedback">${R.feedback}<div class="row"><button class="btn primary" data-action="review-next">Siguiente</button></div></div>` : ''}`);
}
function reviewMove(from: string, to: string) {
  if (!R || R.feedback) return;
  const probe = new Chess(R.game.fen());
  let mv: any; try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  const ok = mv.san === R.rec.expected;
  srsAnswer(R.rec.key, R.rec.fen, R.rec.expected, R.rec.label, ok, mv.san);
  if (ok) { R.game.move(mv.san); R.feedback = `<p>✅ <b>${esc(mv.san)}</b>. Correcta: el intervalo de repaso crece.</p>`; }
  else {
    const exp = new Chess(R.rec.fen).move(R.rec.expected);
    R.arrow = { from: exp.from, to: exp.to };
    R.feedback = `<p>❌ Era <b>${esc(R.rec.expected)}</b> (flecha verde), no ${esc(mv.san)}. Volverá pronto.</p>`;
  }
  renderReview();
}

/* ---------- PUZZLES ---------- */
let P: any = null; let puzzleTheme = 'all';
function viewPuzzles() {
  const themes = ['all', ...new Set(D.puzzles.map((p: any) => p.theme))];
  const list = D.puzzles.filter((p: any) => puzzleTheme === 'all' || p.theme === puzzleTheme);
  render(`${header('Puzzles', `Tu rating: ${progress.stats.puzzleRating} · resueltos ${progress.stats.puzzlesSolved}/${progress.stats.puzzlesTried}`)}
  <div class="row chips">${themes.map(t => `<button class="chip ${puzzleTheme === t ? 'on' : ''}" data-action="ptheme" data-v="${t}">${t === 'all' ? 'Todos' : t}</button>`).join('')}</div>
  <div class="cards">${list.map((p: any) => `
    <article class="card opening" data-action="puzzle" data-id="${p.id}">
      ${boardHTML(p.fen, { mini: true, orientation: p.fen.includes(' w ') ? 'w' : 'b' })}
      <div><h4>${esc(p.title)}</h4><p class="meta">${p.rating} · ${esc(p.theme)} · juegan ${p.fen.includes(' w ') ? 'blancas' : 'negras'}</p></div>
    </article>`).join('')}</div>
  <p class="small">Soluciones verificadas con Stockfish al construir la app. En la siguiente fase: paquetes grandes de la base abierta de Lichess por nivel.</p>`);
}
function startPuzzle(id: string) {
  const p = D.puzzles.find((x: any) => x.id === id);
  P = { p, game: new Chess(p.fen), step: 0, selected: null, feedback: '', arrow: null, tried: false };
  view = { name: 'puzzle' }; renderPuzzle();
}
function renderPuzzle() {
  if (!P) return;
  const color = P.game.turn();
  const targets = P.selected ? P.game.moves({ square: P.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Puzzle', `${P.p.title} · ${P.p.rating} · ${P.p.theme}`)}
  <button class="btn ghost" data-action="tab" data-tab="puzzles">← Puzzles</button>
  <div class="boardwrap" id="board">${boardHTML(P.game.fen(), { orientation: P.p.fen.includes(' w ') ? 'w' : 'b', selected: P.selected, targets, arrow: P.arrow, interactive: !P.feedback && P.step < P.p.solution.length })}</div>
  <p class="turn">${P.feedback ? '' : `Juegan ${color === 'w' ? 'blancas' : 'negras'}: encuentra la mejor jugada`}</p>
  ${P.feedback ? `<div class="feedback">${P.feedback}<div class="row"><button class="btn primary" data-action="tab" data-tab="puzzles">Más puzzles</button></div></div>`
    : `<div class="row"><button class="btn" data-action="puzzle-hint">💡 Pista</button><button class="btn" data-action="puzzle-solution">Ver solución</button></div>`}`);
}
function puzzleMove(from: string, to: string) {
  if (!P || P.feedback) return;
  const probe = new Chess(P.game.fen());
  let mv: any; try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  const expected = P.p.solution[P.step];
  const accepted = [expected, ...(P.step === 0 ? (P.p.accept ?? []) : [])];
  if (!P.tried) { P.tried = true; progress.stats.puzzlesTried++; }
  if (accepted.includes(mv.san) || probe.isCheckmate()) {
    P.game.move(mv.san); P.selected = null; P.step++;
    if (P.step >= P.p.solution.length || P.game.isCheckmate()) {
      progress.stats.puzzlesSolved++;
      progress.stats.puzzleRating += Math.max(4, Math.round((P.p.rating - progress.stats.puzzleRating) / 25) + 8);
      markToday(); save();
      P.feedback = `<p>✅ Resuelto. <b>Idea:</b> ${esc(P.p.idea)}</p>`;
    } else {
      const reply = P.p.solution[P.step];
      setTimeout(() => { if (!P) return; P.game.move(reply); P.step++; renderPuzzle(); }, 450);
    }
  } else {
    progress.stats.puzzleRating = Math.max(400, progress.stats.puzzleRating - 8); save();
    P.feedback = `<p>❌ ${esc(mv.san)} no es. La jugada era <b>${esc(expected)}</b>.</p><p>🧠 <b>Idea:</b> ${esc(P.p.idea)}</p>`;
    const exp = new Chess(P.game.fen()).move(expected);
    P.arrow = { from: exp.from, to: exp.to };
  }
  renderPuzzle();
}

/* ---------- FINALES ---------- */
let E: any = null;
function viewFinales() {
  render(`${header('Finales', 'Juega contra el motor con un objetivo')}
  <div class="cards">${D.endgames.map((e: any) => `
    <article class="card opening" data-action="endgame" data-id="${e.id}">
      ${boardHTML(e.fen, { mini: true, orientation: e.color })}
      <div><h4>${esc(e.title)} ${progress.stats.endgamesDone.includes(e.id) ? '✅' : ''}</h4>
      <p class="meta">Juegas con ${e.color === 'w' ? 'blancas' : 'negras'} · objetivo: ${e.objective}</p>
      <p class="small">${esc(e.goal)}</p></div>
    </article>`).join('')}</div>`);
}
function startEndgame(id: string) {
  const e = D.endgames.find((x: any) => x.id === id);
  E = { e, game: new Chess(e.fen), selected: null, msg: '', thinking: false, last: null };
  view = { name: 'endgame' }; renderEndgame();
  maybeEngineMove();
}
function endgameStatus(): string {
  if (!E) return '';
  const g = E.game;
  if (g.isCheckmate()) {
    const winner = g.turn() === 'w' ? 'b' : 'w';
    if (winner === E.e.color && E.e.objective === 'mate') {
      if (!progress.stats.endgamesDone.includes(E.e.id)) { progress.stats.endgamesDone.push(E.e.id); save(); }
      return '🏆 ¡Mate! Objetivo cumplido.';
    }
    return winner === E.e.color ? '🏆 ¡Mate a tu favor!' : '☠️ Te han dado mate. Reinténtalo.';
  }
  if (g.isStalemate() || g.isDraw()) {
    if (E.e.objective === 'tablas') {
      if (!progress.stats.endgamesDone.includes(E.e.id)) { progress.stats.endgamesDone.push(E.e.id); save(); }
      return '🤝 Tablas: objetivo cumplido.';
    }
    return '🤝 Tablas. El objetivo era ganar: reinténtalo.';
  }
  if (E.e.objective === 'coronar') {
    const pieces = g.board().flat().filter(Boolean);
    if (pieces.some((p: any) => p.color === E.e.color && p.type === 'q')) {
      if (!progress.stats.endgamesDone.includes(E.e.id)) { progress.stats.endgamesDone.push(E.e.id); save(); }
      return '👑 ¡Coronado! Ahora convierte la dama en mate.';
    }
  }
  return '';
}
function renderEndgame() {
  if (!E) return;
  const status = endgameStatus();
  const targets = E.selected ? E.game.moves({ square: E.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Final', E.e.title)}
  <button class="btn ghost" data-action="tab" data-tab="finales">← Finales</button>
  <p class="goal">🎯 ${esc(E.e.goal)}</p>
  <div class="boardwrap" id="board">${boardHTML(E.game.fen(), { orientation: E.e.color, selected: E.selected, targets, lastMove: E.last, interactive: !E.thinking && !status })}</div>
  <p class="turn">${status || (E.thinking ? 'El motor piensa…' : E.game.turn() === E.e.color ? 'Tu turno' : 'Turno del motor')}</p>
  <div class="row"><button class="btn" data-action="endgame" data-id="${E.e.id}">↺ Reiniciar</button>
  <button class="btn" data-action="endgame-hint">💡 Mejor jugada</button></div>
  <p class="small center">Motor: ${ENGINE_INFO}. En finales defiende con nivel reducido para que sea jugable.</p>`);
}
async function maybeEngineMove() {
  if (!E || E.game.turn() === E.e.color || E.game.isGameOver()) return;
  E.thinking = true; renderEndgame();
  try {
    const a = await engine.analyze(E.game.fen(), 40000, 12);
    if (!E) return;
    const mv = E.game.move({ from: a.bestmove.slice(0, 2), to: a.bestmove.slice(2, 4), promotion: a.bestmove[4] || 'q' });
    E.last = { from: mv.from, to: mv.to };
  } catch { /* motor no disponible */ }
  E.thinking = false; markToday(); renderEndgame();
}

/* ---------- ANÁLISIS LIBRE ---------- */
let A: any = null;
function startAnalysis(fen?: string) {
  A = { game: new Chess(fen), selected: null, result: '', arrow: null, orientation: 'w' };
  view = { name: 'analysis' }; renderAnalysis();
}
function renderAnalysis() {
  if (!A) return;
  const targets = A.selected ? A.game.moves({ square: A.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Análisis', ENGINE_INFO)}
  <button class="btn ghost" data-action="tab" data-tab="hoy">← Hoy</button>
  <div class="boardwrap" id="board">${boardHTML(A.game.fen(), { orientation: A.orientation, selected: A.selected, targets, arrow: A.arrow, interactive: true })}</div>
  <p class="small mono">${esc(A.game.fen())}</p>
  <p class="small mono">${esc(A.game.pgn() || 'Sin jugadas todavía')}</p>
  ${A.result ? `<div class="feedback">${A.result}</div>` : ''}
  <div class="row">
    <button class="btn primary" data-action="analyze">🔎 Analizar (120k nodos)</button>
    <button class="btn" data-action="undo">↩ Deshacer</button>
    <button class="btn" data-action="flip">⇅ Girar</button>
    <button class="btn" data-action="analysis">↺ Inicial</button>
  </div>
  <p class="small">Misma posición + mismos nodos = mismo resultado. Determinista, en tu dispositivo, sin servidor.</p>`);
}

/* ---------- MÁS / STATS / LICHESS ---------- */
function viewMas() {
  const s = progress.stats;
  const acc = s.correct + s.wrong ? Math.round(100 * s.correct / (s.correct + s.wrong)) : null;
  const worst = Object.values(progress.srs).sort((a: any, b: any) => b.lapses - a.lapses).slice(0, 8);
  render(`${header('Más', 'Estadísticas, datos y Lichess')}
  <section class="grid2">
    <div class="card stat"><b>${streak()}</b><span>racha (días)</span></div>
    <div class="card stat"><b>${acc === null ? '—' : acc + '%'}</b><span>precisión cursos</span></div>
    <div class="card stat"><b>${s.linesDone.length}</b><span>líneas completadas</span></div>
    <div class="card stat"><b>${s.puzzleRating}</b><span>rating puzzles</span></div>
  </section>
  <h3 class="sec">Posiciones donde más fallas</h3>
  ${worst.length ? `<div class="list">${worst.map((r: any) => `<div class="card"><b>${esc(r.label)}</b><span class="small"> · fallada ${r.lapses} vez/veces · jugada correcta ${esc(r.expected)}${r.lastError ? ` · tu error típico ${esc(r.lastError)}` : ''}</span></div>`).join('')}</div>`
    : '<p class="small">Aún no hay errores registrados. Entrena una línea y aparecerán aquí.</p>'}
  <h3 class="sec">Tus partidas de Lichess (opcional)</h3>
  <div class="card">
    <p class="small">En la siguiente fase podrás conectar tu cuenta de Lichess <b>tú mismo, dentro de la app</b>, importar tus partidas y obtener un plan de aprendizaje: aperturas a mejorar y aperturas nuevas, con blancas y negras. Nunca te pediremos la contraseña aquí.</p>
    <label class="small">Tu usuario de Lichess (solo se guarda en este dispositivo)
      <input class="search" id="lichess-user" value="${esc(progress.lichessUser)}" placeholder="usuario"></label>
    <div class="row"><button class="btn" data-action="save-lichess">Guardar usuario</button></div>
  </div>
  <h3 class="sec">Tus datos</h3>
  <div class="card">
    <p class="small">El progreso vive solo en este dispositivo. Exporta una copia para cambiar de móvil o por seguridad.</p>
    <div class="row">
      <button class="btn" data-action="export">⬇ Exportar progreso</button>
      <label class="btn file">⬆ Importar<input type="file" id="import-file" accept="application/json" hidden></label>
    </div>
    <p class="small" id="data-msg"></p>
  </div>
  <h3 class="sec">Acerca de</h3>
  <div class="card small">
    <p><b>Chess Cross</b> v0.1 · PWA instalable y offline.</p>
    <p>Motor: ${ENGINE_INFO}. Stockfish es software libre GPL-3.0; el texto de la licencia va en <span class="mono">engine/GPL-3.0.txt</span> y el código fuente está en github.com/nmrugg/stockfish.js y github.com/official-stockfish/Stockfish.</p>
    <p>Reglas: chess.js (BSD-2-Clause). Tablero, cursos y explicaciones: propios. Sin marca ni contenidos de Lotus Chess.</p>
  </div>`);
  const file = document.getElementById('import-file') as HTMLInputElement;
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return;
    const ok = importProgress(await f.text());
    (document.getElementById('data-msg')!).textContent = ok ? '✅ Progreso importado.' : '❌ Archivo no válido.';
    if (ok) setTimeout(viewMas, 800);
  });
}

/* ---------- SESIÓN GUIADA ---------- */
function startSession(minutes: number) {
  const due = dueReviews();
  const queue: any[] = due.slice(0, minutes === 5 ? 6 : minutes === 10 ? 12 : 24)
    .map(rec => ({ type: 'review', rec }));
  // Añade una línea nueva (o la menos completada) de cada curso.
  for (const course of D.courses) {
    const lines = course.sections.flatMap((s: any) => s.lines);
    const next = lines.find((l: any) => !progress.stats.linesDone.includes(l.id)) ?? lines[0];
    queue.push({ type: 'line', courseId: course.id, lineId: next.id });
  }
  runQueueItem(queue.shift(), queue, minutes);
}
function runQueueItem(item: any, queue: any[], minutes?: number) {
  if (!item) { view = { name: 'tab' }; tab = 'hoy'; viewHoy(); return; }
  if (item.type === 'review') startReview(item.rec, queue);
  else startLine(item.courseId, item.lineId, queue, minutes);
}

/* ---------- EVENTOS ---------- */
app.addEventListener('click', async (e) => {
  const sqEl = (e.target as HTMLElement).closest('[data-square]') as HTMLElement | null;
  if (sqEl) { handleSquare(sqEl.dataset.square!); return; }
  const el = (e.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
  if (!el) return;
  const a = el.dataset.action!;
  if (a === 'tab') { tab = el.dataset.tab!; view = { name: 'tab' }; T = R = P = E = A = null; ({ hoy: viewHoy, aperturas: viewAperturas, puzzles: viewPuzzles, finales: viewFinales, mas: viewMas } as any)[tab](); }
  else if (a === 'session') startSession(+el.dataset.min!);
  else if (a === 'catcolor') { catalogColor = el.dataset.v!; viewAperturas(); }
  else if (a === 'opening') {
    const c = D.catalog.find((x: any) => x.id === el.dataset.id);
    if (c.course) viewCourse(c.course);
    else render(`${header(c.name, `${c.eco} · ${c.level}`)}<button class="btn ghost" data-action="tab" data-tab="aperturas">← Aperturas</button>
      <div class="boardwrap">${boardHTML(fenAfter(c.moves), { orientation: c.color })}</div>
      <p class="intro">${esc(c.idea)}</p><p class="small">Curso jugable en la siguiente fase. De momento: Italiana y Caro-Kann completas.</p>`);
  }
  else if (a === 'course') viewCourse(el.dataset.id!);
  else if (a === 'train') startLine(el.dataset.course!, el.dataset.line!);
  else if (a === 'retry' && T) { T.feedback = ''; T.arrow = null; renderTrain(); }
  else if (a === 'hint' && T) {
    const exp = new Chess(T.game.fen()).move(T.line.moves[T.ply]);
    T.arrow = { from: exp.from, to: exp.to }; renderTrain();
  }
  else if (a === 'idea' && T) {
    const note = noteFor(T.line, T.ply);
    T.feedback = `<p>🧠 <b>La idea:</b> ${esc(note || T.line.goal)}</p><p class="small">La jugada del repertorio es <b>${esc(T.line.moves[T.ply])}</b>. Al repetirla, juégala tú.</p>`;
    renderTrain();
  }
  else if (a === 'next-in-queue') { const n = (window as any).__next; runQueueItem(n, []); }
  else if (a === 'review-next' && R) { const q = R.queue; R = null; runQueueItem(q.shift(), q); }
  else if (a === 'ptheme') { puzzleTheme = el.dataset.v!; viewPuzzles(); }
  else if (a === 'puzzle') startPuzzle(el.dataset.id!);
  else if (a === 'puzzle-hint' && P) {
    const exp = new Chess(P.game.fen()).move(P.p.solution[P.step]);
    P.arrow = { from: exp.from, to: exp.to }; renderPuzzle();
  }
  else if (a === 'puzzle-solution' && P) {
    P.feedback = `<p>Solución: <b>${P.p.solution.join(' ')}</b></p><p>🧠 ${esc(P.p.idea)}</p>`; renderPuzzle();
  }
  else if (a === 'endgame') startEndgame(el.dataset.id!);
  else if (a === 'endgame-hint' && E) {
    E.msg = 'pensando';
    const a2 = await engine.analyze(E.game.fen(), 120000, 20);
    const mv = new Chess(E.game.fen()).move({ from: a2.bestmove.slice(0, 2), to: a2.bestmove.slice(2, 4), promotion: a2.bestmove[4] || 'q' });
    alert(`Mejor jugada del motor: ${mv.san}${a2.mate !== null ? ` (mate en ${Math.abs(a2.mate)})` : a2.scoreCp !== null ? ` (eval ${(a2.scoreCp / 100).toFixed(2)})` : ''}`);
  }
  else if (a === 'analysis') startAnalysis();
  else if (a === 'analysis-fen' && T) startAnalysis(T.game.fen());
  else if (a === 'undo' && A) { A.game.undo(); A.arrow = null; A.result = ''; renderAnalysis(); }
  else if (a === 'flip' && A) { A.orientation = A.orientation === 'w' ? 'b' : 'w'; renderAnalysis(); }
  else if (a === 'analyze' && A) {
    A.result = 'El motor piensa (120.000 nodos)…'; renderAnalysis();
    try {
      const r = await engine.analyze(A.game.fen(), 120000, 20);
      const g = new Chess(A.game.fen());
      const sans: string[] = [];
      for (const u of r.pv.slice(0, 8)) { try { sans.push(g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }).san); } catch { break; } }
      A.arrow = { from: r.bestmove.slice(0, 2), to: r.bestmove.slice(2, 4) };
      const ev = r.mate !== null ? `mate en ${Math.abs(r.mate)}` : `${((r.scoreCp ?? 0) / 100).toFixed(2)} peones (desde el bando que mueve)`;
      A.result = `<p>🔎 Mejor jugada: <b>${esc(sans[0] ?? r.bestmove)}</b> · evaluación ${ev} · profundidad ${r.depth}</p><p class="small">Línea principal: ${esc(sans.join(' '))}</p>`;
    } catch { A.result = '❌ El motor no pudo cargar. Revisa la conexión la primera vez (luego funciona offline).'; }
    renderAnalysis();
  }
  else if (a === 'save-lichess') {
    progress.lichessUser = (document.getElementById('lichess-user') as HTMLInputElement).value.trim(); save();
    alert('Usuario guardado solo en este dispositivo.');
  }
  else if (a === 'export') {
    const blob = new Blob([exportProgress()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = 'chess-cross-progreso.json'; link.click();
    URL.revokeObjectURL(url);
  }
});

function handleSquare(sq: string) {
  const ctx = view.name === 'train' ? T : view.name === 'review' ? R : view.name === 'puzzle' ? P : view.name === 'endgame' ? E : view.name === 'analysis' ? A : null;
  if (!ctx) return;
  const game: Chess = ctx.game;
  if (ctx.selected && ctx.selected !== sq) {
    const from = ctx.selected;
    const legal = game.moves({ square: from as never, verbose: true }).some((m: any) => m.to === sq);
    if (legal) {
      ctx.selected = null;
      if (view.name === 'train') trainMove(from, sq);
      else if (view.name === 'review') reviewMove(from, sq);
      else if (view.name === 'puzzle') puzzleMove(from, sq);
      else if (view.name === 'endgame') {
        if (E.thinking || game.turn() !== E.e.color) return;
        const mv = game.move({ from, to: sq, promotion: 'q' }); E.last = { from: mv.from, to: mv.to };
        renderEndgame(); maybeEngineMove();
      } else if (view.name === 'analysis') {
        game.move({ from, to: sq, promotion: 'q' }); A.arrow = null; A.result = ''; renderAnalysis();
      }
      return;
    }
  }
  const piece = game.get(sq as never);
  ctx.selected = piece && piece.color === game.turn() ? sq : null;
  ({ train: renderTrain, review: renderReview, puzzle: renderPuzzle, endgame: renderEndgame, analysis: renderAnalysis } as any)[view.name]?.();
}

viewHoy();
