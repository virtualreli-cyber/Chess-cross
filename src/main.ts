import { Chess } from 'chess.js';
import data from './data.json';
import book from './book.json';
import summaries from './summaries.json';
import extra from './openings-extra.json';
import repertoire from './repertoire.json';
import { boardHTML, fenAfter, squareXY } from './board';
import { engine, ENGINE_INFO } from './engine';
import { progress, save, streak, openingDueReviews, openingSrsCount, srsAnswer, exportProgress, importProgress, markToday, lineState, setLineStage, toggleMyOpening, saveResume, clearResume } from './store';
import { fetchAllLichessGames, analyzeGames, saveAnalysis, loadAnalysis, clearAllAsync, openingPositions, LichessAnalysis, LICHESS_SPEEDS, SPEED_LABEL, LichessSpeed } from './lichess';
import { explainMove } from './explain';
import { candidatesFor, allowedMoves, pickReply, hasUserMove, quizOptions, lineLabel } from './namequiz';
import './style.css';

const D = data as any;
// Catálogo amplio generado (scripts/build-openings.mjs): cursos y fichas extra.
for (const c of (extra as any).courses) if (!D.courses.some((x:any)=>x.id===c.id)) D.courses.push(c);
for (const c of (extra as any).catalog) {
  const i = D.catalog.findIndex((x:any)=>x.id===c.id);
  if (i>=0) D.catalog[i] = { ...D.catalog[i], course: c.course, moves: c.moves, idea: c.idea };
  else D.catalog.push(c);
}
const TOTAL_LINES = D.courses.reduce((n:number,c:any)=>n+c.sections.flatMap((x:any)=>x.lines).length,0);
const TOTAL_POSITIONS = D.courses.reduce((n:number,c:any)=>n+c.sections.flatMap((x:any)=>x.lines)
  .reduce((m:number,l:any)=>m+l.moves.filter((_:any,ply:number)=>(ply%2===0)===(c.color==='w')).length,0),0);
const app = document.getElementById('app')!;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
let tab = 'hoy';
let view: any = { name: 'tab' }; // {name:'course'|'train'|'review'|'puzzle'|'endgame'|'analysis'|'lichess', ...}

// Precarga y decodifica las 12 piezas una vez: al repintar el tablero tras
// cada jugada, el navegador reutiliza el bitmap y ninguna pieza parpadea.
for (const c of 'wb') for (const t of 'KQRBNP') { const i = new Image(); i.src = `./piece/${c}${t}.svg`; i.decode?.().catch(() => undefined); }

if ('serviceWorker' in navigator) {
  // Actualización segura: el progreso vive en localStorage y el ejercicio a
  // medias se guarda en cada repintado, así que recargar al tomar el control
  // un SW nuevo no pierde nada y evita quedarse en una versión vieja.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(reg => { reg.update().catch(() => undefined);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reg.update().catch(() => undefined);
      }); })
    .catch(() => undefined);
}

function header(title: string, sub = '') {
  return `<header class="top"><div class="logo">♞</div><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="streak" title="Racha">🔥 ${streak()}</div></header>`;
}
function nav() {
  const items = [['hoy', '☀', 'Hoy'], ['aperturas', '♟', 'Aperturas'], ['puzzles', '🧩', 'Puzzles'], ['finales', '♜', 'Finales'], ['mas', '📊', 'Más']];
  return `<nav class="bottom">${items.map(([id, icon, label]) =>
    `<button class="${tab === id && (view.name === 'tab' || view.name === 'mas') ? 'active' : ''}" data-action="tab" data-tab="${id}"><span>${icon}</span>${label}</button>`).join('')}</nav>`;
}
const scrollByKey: Record<string, number> = {};
function viewKey() { return tab + ':' + view.name; }
let lastRenderedKey = '';
function render(html: string, mode: 'keep' | 'restore' | 'top' = 'keep', immersive = false) {
  if (mode === 'keep') scrollByKey[viewKey()] = window.scrollY;
  // La animación de entrada solo al cambiar de vista: si se repite en cada
  // repintado (cada jugada), toda la pantalla parpadea.
  const enter = viewKey() !== lastRenderedKey; lastRenderedKey = viewKey();
  app.innerHTML = `<main class="${enter ? 'view-enter ' : ''}${immersive ? 'immersive' : ''}">${html}</main>${immersive ? '' : nav()}`;
  window.scrollTo(0, mode === 'top' ? 0 : (scrollByKey[viewKey()] ?? 0));
  playPendingAnim();
}
/* Animación suave de piezas: la pieza se desliza de la casilla de salida a la
   de llegada (también la torre al enrocar). Se encola al hacer la jugada y
   se reproduce sobre el tablero recién pintado. */
let pendingAnim: { from: string; to: string; src?: string; rook?: { from: string; to: string } } | null = null;
function queueAnim(mv: any) {
  if (!mv?.from || !mv?.to) return;
  const rank = mv.color === 'w' ? '1' : '8';
  pendingAnim = { from: mv.from, to: mv.to,
    src: mv.promotion ? `./piece/${mv.color}P.svg` : undefined,
    rook: mv.flags?.includes('k') ? { from: 'h' + rank, to: 'f' + rank }
        : mv.flags?.includes('q') ? { from: 'a' + rank, to: 'd' + rank } : undefined };
}
function playPendingAnim() {
  const anim = pendingAnim; pendingAnim = null;
  if (!anim) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const board = document.querySelector('#board .board') as HTMLElement | null;
  if (!board) return;
  const orientation = (board.dataset.orientation as 'w' | 'b') || 'w';
  const slide = (from: string, to: string, src?: string) => {
    const destSq = board.querySelector(`[data-sq="${to}"]`);
    const img = destSq?.querySelector('img.piece-img') as HTMLImageElement | null;
    if (!img) return;
    const a = squareXY(from, orientation), b = squareXY(to, orientation);
    const dx = b.x - a.x, dy = b.y - a.y;
    if (!dx && !dy) return;
    // FLIP sobre el propio nodo ya pintado: la pieza se ve una sola vez y
    // nunca desaparece ni se duplica (sin clon, sin ocultar/mostrar).
    // La imagen ocupa el 88% de la casilla: un desplazamiento de una casilla
    // equivale al 100/0.88 % del ancho de la imagen.
    const finalSrc = img.getAttribute('src');
    if (src && src !== finalSrc) img.src = src; // peón que corona: desliza como peón
    img.classList.add('sliding');
    img.style.transform = `translate(${(-dx * 100 / 0.88).toFixed(3)}%, ${(-dy * 100 / 0.88).toFixed(3)}%)`;
    void img.offsetWidth; // fija la posición inicial antes de pintar
    requestAnimationFrame(() => {
      img.style.transition = 'transform 320ms cubic-bezier(.22,.61,.36,1)';
      img.style.transform = 'translate(0, 0)';
    });
    setTimeout(() => {
      img.classList.remove('sliding');
      img.style.transition = ''; img.style.transform = '';
      if (src && finalSrc && img.getAttribute('src') !== finalSrc) img.src = finalSrc;
    }, 360);
  };
  slide(anim.from, anim.to, anim.src);
  if (anim.rook) slide(anim.rook.from, anim.rook.to);
}
function courseLines(course: any) { return course.sections.flatMap((x: any) => x.lines); }
function linePct(l: any) { const st = lineState(l.id).stage; return st === 'dominada' ? 100 : st === 'practica' ? 70 : st === 'guiada' ? 40 : 0; }
function lineMastery(course: any, l: any): number {
  const st = lineState(l.id);
  let score = st.stage === 'dominada' ? 6 : st.stage === 'practica' ? 4 : st.stage === 'guiada' ? 2 : 0;
  score += Math.min(2, st.cleanRuns);
  const recs = Object.values(progress.srs).filter((r: any) => r.key.startsWith(`${course.id}:${l.id}:`));
  if (recs.length) {
    const reps = recs.reduce((a: number, r: any) => a + r.reps, 0);
    const lapses = recs.reduce((a: number, r: any) => a + r.lapses, 0);
    score += Math.max(-2, Math.min(2, Math.round((reps - lapses) / Math.max(1, recs.length))));
  }
  if (st.lastRun && Date.now() - st.lastRun > 21 * 86400000) score -= 1; // dominio que se enfría
  return Math.max(0, Math.min(10, score));
}
function masteryParts(course: any, l: any) {
  const st = lineState(l.id);
  const etapa = st.stage === 'dominada' ? 6 : st.stage === 'practica' ? 4 : st.stage === 'guiada' ? 2 : 0;
  const limpias = Math.min(2, st.cleanRuns);
  const recs = Object.values(progress.srs).filter((r: any) => r.key.startsWith(`${course.id}:${l.id}:`));
  let repaso = 0;
  if (recs.length) {
    const reps = recs.reduce((a: number, r: any) => a + r.reps, 0);
    const lapses = recs.reduce((a: number, r: any) => a + r.lapses, 0);
    repaso = Math.max(-2, Math.min(2, Math.round((reps - lapses) / Math.max(1, recs.length))));
  }
  const frio = st.lastRun && Date.now() - st.lastRun > 21 * 86400000 ? -1 : 0;
  return { etapa, limpias, repaso, frio };
}
let masteryOpen = '';
function masteryRing(course: any, l: any) {
  const m = lineMastery(course, l);
  const key = course.id + ':' + l.id;
  const pt = masteryParts(course, l);
  const note = masteryOpen === key
    ? `<span class="mastery-note">etapa ${pt.etapa} · limpias +${pt.limpias} · repaso ${pt.repaso >= 0 ? '+' : ''}${pt.repaso}${pt.frio ? ' · sin tocar −1' : ''} → ${m}/10</span>` : '';
  return `<button class="mastery" data-action="mastery" data-key="${key}" data-course="${course.id}" aria-label="Dominio ${m} de 10" style="background:conic-gradient(var(--green) ${m * 36}deg,#f3e5c8 0)"><i>${m}/10</i></button>${note}`;
}
function lineSummaryHTML(course: any, line: any, fen: string) {
  const sum = (summaries as any)[line.id] ?? line.summary;
  if (!sum) return '';
  const cached = evalCache.get(course.color + '|' + fen);
  return `<section class="card linesummary"><h3>Resumen de la línea</h3>
    <p><b>Evaluación final:</b> <span id="final-eval">${cached ? cached.label : 'calculando…'}</span> <span class="small">(desde tu perspectiva)</span></p>
    <p><b>Tu ventaja:</b> ${esc(sum.advantage)}</p>
    <p><b>Plan a medio plazo:</b> ${esc(sum.plan)}</p></section>`;
}
function paintFinalEval(course: any, fen: string) {
  evalFen(fen, course.color).then(r => { const el = document.getElementById('final-eval'); if (el) el.textContent = r.label; }).catch(() => { const el = document.getElementById('final-eval'); if (el) el.textContent = '—'; });
}
function coursePct(course: any) { const ls = courseLines(course); return Math.round(ls.reduce((a: number, l: any) => a + linePct(l), 0) / ls.length); }
function overallPct() { const ls = D.courses.flatMap(courseLines); return Math.round(ls.reduce((a: number, l: any) => a + linePct(l), 0) / ls.length); }
function progressBar(pct: number) { return `<div class="progressbar" role="progressbar" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`; }
function starBtn(id: string) { const on = progress.myOpenings.includes(id); return `<button class="star ${on ? 'on' : ''}" data-action="my-toggle" data-id="${id}" title="${on ? 'Quitar de Mis aperturas' : 'Guardar en Mis aperturas'}">${on ? '★' : '☆'}</button>`; }
function bookText(lineId: string, ply: number): string {
  const t = ((book as any)[lineId] ?? [])[ply];
  if (t) return t;
  // Líneas del catálogo amplio: explicación determinista generada de la jugada.
  for (const c of D.courses) for (const sec of c.sections) for (const l of sec.lines)
    if (l.id === lineId && l.moves[ply]) {
      const g = new Chess(); for (let i=0;i<ply;i++) g.move(l.moves[i]);
      return explainMove(g.fen(), l.moves[ply], {});
    }
  return '';
}

/* Guardado automático del ejercicio a medias: se reanuda en el punto exacto. */
function persistResume() {
  if (view.name === 'train' && T) saveResume({ kind: 'train', courseId: T.course.id, lineId: T.line.id,
    mode: T.mode, phase: T.phase, chunk: T.chunk, ply: T.ply, mistakes: T.mistakes,
    hardPlies: T.hardPlies, hardIndex: T.hardIndex, hardDone: T.hardDone, counters: T.counters,
    moves: T.line.moves, title: T.line.title, queue: T.queue, sessionMin: T.sessionMin, at: Date.now() });
  else if (view.name === 'book' && B) saveResume({ kind: 'book', courseId: B.course.id, lineId: B.line.id, ply: B.ply, at: Date.now() });
  else if (view.name === 'mixed' && X) saveResume({ kind: 'mixed', courseId: X.courseId,
    items: X.items.map((i: any) => ({ courseId: i.course.id, lineId: i.line.id, ply: i.ply })),
    index: X.index, counters: X.counters, at: Date.now() });
  else if (view.name === 'puzzle' && P && !P.feedback) saveResume({ kind: 'puzzle', id: P.p.id, step: P.step, fen: P.game.fen(), at: Date.now() });
  else if (view.name === 'endgame' && E) saveResume({ kind: 'endgame', id: E.e.id, fen: E.game.fen(), at: Date.now() });
  else if (view.name === 'namequiz' && Q) saveResume({ kind: 'namequiz', mode: Q.mode,
    scopeCourseId: Q.scopeCourseId, courseId: Q.course.id, lineId: Q.line?.id ?? null,
    history: Q.history, phase: Q.phase, options: Q.options, chosen: Q.chosen,
    counters: Q.counters, round: Q.round, errors: Q.errors, at: Date.now() });
}
function resumeLabel(r: any): string {
  if (!r) return '';
  if (r.kind === 'train') return `${courseById(r.courseId)?.name ?? ''} · ${r.title ?? ''}`;
  if (r.kind === 'book') return `Libro · ${courseById(r.courseId)?.name ?? ''}`;
  if (r.kind === 'mixed') return `Test general · ${r.index + 1}/${r.items.length}`;
  if (r.kind === 'puzzle') return 'Puzzle a medias';
  if (r.kind === 'endgame') return 'Final a medias';
  if (r.kind === 'namequiz') return '¿Qué apertura es? a medias';
  return '';
}
function doResume() {
  const r = progress.resume; if (!r) return;
  if (r.kind === 'train') {
    startLine(r.courseId, r.lineId, r.queue ?? [], r.sessionMin, r.mode);
    if (!T) return;
    if (r.moves?.length) { T.line = { ...T.line, moves: r.moves, title: r.title ?? T.line.title }; T.chunkEnds = chunkEnds(T.line, T.course.color); }
    T.phase = r.phase; T.chunk = r.chunk ?? 0; T.mistakes = r.mistakes ?? 0;
    T.hardPlies = r.hardPlies ?? []; T.hardIndex = r.hardIndex ?? 0; T.hardDone = !!r.hardDone;
    T.counters = r.counters ?? T.counters;
    if (T.phase === 'hard' && T.hardPlies.length) { setupHardPosition(); return; }
    T.game = new Chess(); T.last = null;
    const target = Math.min(r.ply ?? 0, T.line.moves.length);
    for (let i = 0; i < target; i++) { const mv = T.game.move(T.line.moves[i]); T.last = { from: mv.from, to: mv.to }; }
    T.ply = target; T.evalFen = '';
    advanceOpponent();
  } else if (r.kind === 'book') { startBook(r.courseId, r.lineId); bookGo(r.ply); }
  else if (r.kind === 'mixed') {
    X = { items: r.items.map((i: any) => { const course = courseById(i.courseId);
        return { course, line: courseLines(course).find((l: any) => l.id === i.lineId), ply: i.ply }; }),
      index: r.index, counters: r.counters, selected: null, feedback: '', arrow: null, last: null,
      marks: {}, banner: '', courseId: r.courseId, started: Date.now() };
    view = { name: 'mixed' }; tab = 'aperturas'; setupMixed();
  } else if (r.kind === 'puzzle') { startPuzzle(r.id); if (P && r.fen) { P.game = new Chess(r.fen); P.step = r.step ?? 0; renderPuzzle(); } }
  else if (r.kind === 'endgame') { startEndgame(r.id); if (E && r.fen) { E.game = new Chess(r.fen); renderEndgame(); maybeEngineMove(); } }
  else if (r.kind === 'namequiz') restoreNameQuiz(r);
}

/* ---------- HOY ---------- */
function viewHoy() {
  const due = openingDueReviews(); // solo aperturas: los puzzles van aparte
  const acc = progress.stats.correct + progress.stats.wrong
    ? Math.round(100 * progress.stats.correct / (progress.stats.correct + progress.stats.wrong)) : null;
  render(`${header('Chess Cross', 'De 1700 a 2000, entendiendo el porqué')}
  <section class="hero">
    <h2>Entrenamiento de hoy</h2>
    <p>${due.length ? `Tienes <b>${due.length}</b> posiciones de aperturas por repasar, empezando por las que más fallas.` : 'Sin repasos pendientes. Toca aprender línea nueva.'}</p>
    <div class="row">
      ${[5, 10, 20].map(m => `<button class="btn primary" data-action="session" data-min="${m}">Sesión ${m} min</button>`).join('')}
    </div>
    <p class="small">Sesión de aperturas: aprender o seguir una línea de tus aperturas, con repasos solo de esa apertura. Puzzles y finales van aparte.</p>
    <div class="row"><button class="btn" data-action="mixed-test">🎲 Test general mezclado (aparte de la sesión)</button></div>
    <div class="row"><button class="btn" data-action="namequiz-free">❓ ¿Qué apertura es?</button>
    <button class="btn" data-action="namequiz-reverse">🎯 Juégala por su nombre</button></div>
    <div class="hero-progress"><span>Tu camino de aperturas</span><b>${overallPct()}%</b></div>
    ${progressBar(overallPct())}
  </section>
  ${progress.resume ? `<div class="card resume-card"><div class="row between"><b>▶ ${esc(resumeLabel(progress.resume))}</b>
    <button class="btn primary" data-action="resume">Continuar</button></div></div>` : ''}
  ${progress.myOpenings.length ? `<h3 class="sec">⭐ Mis aperturas</h3><div class="list">${progress.myOpenings.map(id => {
    const course = courseById(id); const cat = D.catalog.find((c: any) => c.id === id);
    const name = course?.name ?? cat?.name ?? id;
    const pct = course ? coursePct(course) : 0;
    return `<div class="card mycard"><div class="row between"><b>${esc(name)}</b><span class="badge ${course ? 'ok' : ''}">${course ? pct + '%' : 'Próxima fase'}</span></div>
      ${course ? progressBar(pct) : ''}
      <div class="row">${course ? `<button class="btn primary" data-action="course" data-id="${course.id}">Seguir donde iba →</button>` : ''}
      ${starBtn(id)}</div></div>`; }).join('')}</div>` : ''}
  <section class="grid2">
    <div class="card stat"><b>${streak()}</b><span>días de racha</span></div>
    <div class="card stat"><b>${acc === null ? '—' : acc + '%'}</b><span>precisión en cursos</span></div>
    <div class="card stat"><b>${progress.stats.puzzleRating}</b><span>rating de puzzles</span></div>
    <div class="card stat"><b>${openingSrsCount()}</b><span>posiciones de aperturas en repaso</span></div>
  </section>
  <h3 class="sec">Entrenamiento libre, ilimitado</h3>
  <div class="list">
    <button class="card link" data-action="tab" data-tab="aperturas">♟ Aperturas <span>${D.courses.length} cursos · ${TOTAL_LINES} líneas · ${TOTAL_POSITIONS} posiciones</span></button>
    <button class="card link" data-action="tab" data-tab="puzzles">🧩 Puzzles <span>por nivel y tema</span></button>
    <button class="card link" data-action="tab" data-tab="finales">♜ Finales <span>contra el motor</span></button>
    <button class="card link" data-action="analysis">🔎 Tablero de análisis <span>Stockfish en tu dispositivo</span></button>
  </div>`);
}

/* ---------- APERTURAS ---------- */
let catalogQuery = '', catalogColor = 'all', showCatalog = false;
function bigOpeningCard(c: any) {
  const course = c.course ? courseById(c.course) : null;
  const pct = course ? coursePct(course) : 0;
  return `<article class="bigcard" data-action="opening" data-id="${c.id}">
    <h4>${esc(c.name)}</h4>
    ${boardHTML(fenAfter(c.moves), { mini: true, orientation: c.color })}
    <p class="meta">${c.eco} · ${c.level}</p>
    ${course ? `${progressBar(pct)}<span class="small">${pct}% del camino</span>` : '<span class="badge">Idea · curso en próxima fase</span>'}
    ${starBtn(c.course ?? c.id)}</article>`;
}
function viewAperturas() {
  const list = D.catalog.filter((c: any) =>
    (catalogColor === 'all' || c.color === catalogColor) &&
    (c.name + c.eco).toLowerCase().includes(catalogQuery.toLowerCase()));
  const mine = D.catalog.filter((c: any) => progress.myOpenings.includes(c.id) || (c.course && progress.myOpenings.includes(c.course)));
  const section = (color: string, title: string) => {
    const cards = mine.filter((c: any) => c.color === color);
    return `<h3 class="sec">${title}</h3><div class="carousel">
      ${cards.map((c: any) => bigOpeningCard(c)).join('')}
      <button class="bigcard addcard" data-action="add-opening" data-color="${color}">
        <span class="plus">+</span><b>Añadir apertura</b>
        <span class="small">Del catálogo a Mis aperturas</span></button></div>`;
  };
  render(`${header('Aperturas', '⭐ Mis aperturas y catálogo completo')}
  <div class="row"><button class="btn" data-action="namequiz-free">❓ ¿Qué apertura es?</button>
  <button class="btn" data-action="namequiz-reverse">🎯 Juégala por su nombre</button></div>
  ${section('w', '⚪ Con blancas')}
  ${section('b', '⚫ Con negras')}
  ${rankPathHTML()}
  ${showCatalog ? `<h3 class="sec" id="catalogo">Catálogo</h3>
  <input class="search" id="q" type="search" placeholder="Buscar apertura o ECO…" value="${esc(catalogQuery)}">
  <div class="row chips">
    ${[['all', 'Todas'], ['w', 'Con blancas'], ['b', 'Con negras']].map(([v, l]) =>
      `<button class="chip ${catalogColor === v ? 'on' : ''}" data-action="catcolor" data-v="${v}">${l}</button>`).join('')}
  </div>
  <div class="cards">${list.map((c: any) => openingCard(c)).join('') || '<p class="small">Sin resultados.</p>'}</div>` : ''}`);
  const q = document.getElementById('q') as HTMLInputElement | null;
  if (q) q.addEventListener('input', () => { catalogQuery = q.value; const pos = q.selectionStart; viewAperturas(); const nq = document.getElementById('q') as HTMLInputElement; nq.focus(); nq.setSelectionRange(pos, pos); });
}

function openingCard(c: any) {
  const course = c.course ? courseById(c.course) : null;
  const pct = course ? coursePct(course) : 0;
  return `<article class="card opening" data-action="opening" data-id="${c.id}">
    ${boardHTML(fenAfter(c.moves), { mini: true, orientation: c.color })}
    <div class="grow"><h4>${esc(c.name)}</h4><p class="meta">${c.eco} · ${c.color === 'w' ? 'Blancas' : 'Negras'} · ${c.level}</p>
    <p class="small">${esc(c.idea)}</p>
    ${course ? `<span class="badge ok">Entrenable · ${courseLines(course).length} variantes</span> ${progressBar(pct)}<span class="small">${pct}% del camino</span>` : '<span class="badge">Idea · curso en próxima fase</span>'}
    </div>${starBtn(c.course ?? c.id)}</article>`;
}
function courseById(id: string) {
  const base = D.courses.find((c: any) => c.id === id);
  if (base) return base;
  if (id.endsWith('__opp')) {
    const orig = D.courses.find((c: any) => c.id === id.slice(0,-5));
    if (orig) return { ...orig, id, color: orig.color==='w'?'b':'w',
      name: orig.name + (orig.color==='w' ? ' con negras' : ' con blancas') };
  }
  return undefined;
}

/* ---------- 5/6. Curso por rangos + pestañas Curso/Trampas/Variantes ---------- */
const RANKS = ['Inicial', 'Principiante', 'Novato', 'Aprendiz', 'Hábil', 'Graduado', 'Experto', 'Maestro', 'Gran Maestro', 'Leyenda'];
let courseTab = 'curso';

/* Rangos reales: todas las líneas ordenadas de fácil a difícil (popularidad
   y dificultad); cada rango suma ~50 posiciones del alumno. */
function rankChunks() {
  const all = D.courses.flatMap((c:any)=>courseLines(c).map((l:any)=>({course:c,line:l,
    pos:l.moves.filter((_:any,ply:number)=>(ply%2===0)===(c.color==='w')).length,
    key:(l.difficulty??5)*100-(l.popularity??c.popularity??50)})))
    .sort((a:any,b:any)=>a.key-b.key);
  const chunks:any[]=[]; let cur:any[]=[], n=0;
  for(const it of all){ cur.push(it); n+=it.pos; if(n>=50){ chunks.push({items:cur,positions:n}); cur=[]; n=0; } }
  if(cur.length) chunks.push({items:cur,positions:n});
  return chunks;
}
function rankPathHTML() {
  const chunks=rankChunks();
  return `<h3 class="sec">🏅 Rangos · ${TOTAL_POSITIONS} posiciones</h3><div class="list">${chunks.map((ch:any,i:number)=>{
    const done=ch.items.filter((it:any)=>lineState(it.line.id).stage!=='nueva').length;
    return `<div class="card"><div class="row between"><b>${RANKS[Math.min(i,RANKS.length-1)]}${i>=RANKS.length?' '+(i-RANKS.length+2):''}</b>
    <span class="small">${ch.positions} posiciones · ${ch.items.length} líneas · ${done} empezadas</span></div>
    ${progressBar(Math.round(100*done/ch.items.length))}</div>`;}).join('')}</div>`;
}

function lineCardInner(course: any, l: any, locked = false) {
  const st = lineState(l.id); const lp = linePct(l);
  const label = { nueva: 'Nueva', guiada: 'Aprendida', practica: 'En práctica', dominada: 'Dominada' }[st.stage];
  return `
    <b>${l.kind === 'castigo' ? '⚔️' : '♟'} ${esc(l.title)}</b> <span class="stage ${st.stage}">${label}</span> ${masteryRing(course, l)}
    <p class="small">${l.kind === 'castigo' ? 'Línea castigo' : l.kind === 'variacion' ? 'Variación' : 'Línea principal'} · ${esc(l.goal)}${lineStatsNote(course, l)}</p>
    ${progressBar(lp)}
    ${locked ? '<p class="small">🔒 Se desbloquea al aprender la línea anterior del camino.</p>' : `<div class="row">
      <button class="btn ${st.stage === 'nueva' ? 'primary' : ''}" data-action="train" data-mode="guided" data-course="${course.id}" data-line="${l.id}">👣 Aprender</button>
      <button class="btn ${st.stage !== 'nueva' ? 'primary' : ''}" data-action="train" data-mode="practice" data-course="${course.id}" data-line="${l.id}">🎯 Practicar</button>
      <button class="btn" data-action="book-open" data-course="${course.id}" data-line="${l.id}">📖 Libro</button>
    </div>`}
  `;
}
function lineCard(course: any, l: any, locked = false) {
  return `<div class="card grow line-body">${lineCardInner(course, l, locked)}</div>`;
}
function courseStatsHTML(course: any): string {
  const a: any = loadAnalysis();
  const cs = a?.courseStats?.find((c: any) => c.courseId === course.id);
  if (!cs || !cs.gamesMatched) return '';
  const top = cs.lines?.[0];
  const weak = cs.deviations?.[0];
  const conf = Math.round(courseLines(course).reduce((n: number, l: any) => n + lineMastery(course, l), 0) / courseLines(course).length);
  return `<p class="small center">Lichess: ${cs.lineSharePct}% de tus partidas con ${course.color === 'w' ? 'blancas' : 'negras'} · ${cs.scorePct}% puntos${top ? ` · más jugada: ${esc(top.line)}` : ''}${weak ? ` · desvío: ${esc(weak.played)}≠${esc(weak.expected)} ×${weak.count}` : ''} · confianza ${conf}/10</p>`;
}
function lineStatsNote(course: any, l: any): string {
  const a: any = loadAnalysis();
  const ls = a?.courseStats?.find((c: any) => c.courseId === course.id)?.lines?.find((x: any) => x.lineId === l.id);
  if (!ls || !ls.gamesMatched) return '';
  return `<span class="small"> · Lichess ${ls.gamesMatched} partidas · ${ls.lineSharePct}% · ${ls.scorePct}% puntos</span>`;
}
function viewCourse(id: string) {
  view = { name: 'course', id }; tab = 'aperturas';
  const course = courseById(id);
  const pct = coursePct(course);
  const all = courseLines(course);
  const cursoLines = all.filter((l: any) => l.kind !== 'castigo');
  const trampas = all.filter((l: any) => l.kind === 'castigo');
  const tabs = [['curso', '🛤️ Curso'], ['trampas', '⚔️ Trampas'], ['variantes', '♟ Variantes']]
    .map(([v, l]) => `<button class="chip ${courseTab === v ? 'on' : ''}" data-action="course-tab" data-v="${v}">${l}</button>`).join('');
  let body = '';
  if (courseTab === 'curso') {
    // Cada línea del curso ocupa un rango; los rangos sin contenido aún se
    // muestran como camino futuro, sin candados de pago.
    let nodeIdx = 0;
    body = RANKS.map((rank, i) => {
      const l = cursoLines[i];
      nodeIdx++;
      if (!l) return `<div class="ranksec future"><h3 class="sec">🏅 ${rank}</h3>
        <div class="path"><div class="pathrow ${nodeIdx % 2 ? 'left' : 'right'}">
          <div class="node future" title="${rank}">⭐</div>
          <div class="card grow"><b>${rank}</b><p class="small">Camino futuro: más posiciones de esta apertura en próximas fases, sin pago.</p></div>
        </div></div></div>`;
      const prev = cursoLines[i - 1];
      const locked = !!prev && lineState(prev.id).stage === 'nueva' && lineState(l.id).stage === 'nueva';
      const st = lineState(l.id);
      const icon = st.stage === 'dominada' ? '🏆' : st.stage === 'practica' ? '🎯' : st.stage === 'guiada' ? '⭐' : locked ? '🔒' : '🧤';
      return `<div class="ranksec"><h3 class="sec">🏅 ${rank}</h3>
        <div class="path"><div class="pathrow ${nodeIdx % 2 ? 'left' : 'right'}">
          <div class="node ${st.stage} ${locked ? 'locked' : ''}" title="${rank}">${icon}</div>
          ${lineCard(course, l, locked)}
        </div></div></div>`;
    }).join('');
  } else if (courseTab === 'trampas') {
    body = `<div class="cards">${trampas.map((l: any) => `
      <article class="card line-entry trap">
        <div class="line-board">${boardHTML(fenAfter(l.moves.slice(0, 12)), { mini: true, orientation: course.color })}</div>
        <div class="line-body">${lineCardInner(course, l)}</div>
      </article>`).join('') || '<p class="small">Sin trampas todavía.</p>'}</div>`;
  } else {
    body = `<div class="cards">${cursoLines.map((l: any) => `
      <article class="card line-entry variant">
        <div class="line-board">${boardHTML(fenAfter(l.moves.slice(0, 12)), { mini: true, orientation: course.color })}</div>
        <div class="line-body">${lineCardInner(course, l)}</div>
      </article>`).join('')}</div>`;
  }
  render(`${header(course.name, (course.color === 'w' ? 'Con blancas' : 'Con negras') + ' · ' + pct + '% del camino')}
  <div class="row between"><button class="btn ghost" data-action="tab" data-tab="aperturas">← Aperturas</button>${starBtn(course.id)}</div>
  ${progressBar(pct)}
  ${courseStatsHTML(course)}
  <div class="row chips coursetabs">${tabs}</div>
  <div class="row center">
    <button class="btn" data-action="course" data-id="${id.endsWith('__opp')?id.slice(0,-5):id+'__opp'}">${id.endsWith('__opp')?'↩ Color habitual':'⇄ Practicar con el otro color'}</button>
    <button class="btn" data-action="mixed-test" data-course="${course.id}">🎲 Mejora tu dominio</button>
    <button class="btn primary" data-action="new-lines" data-course="${course.id}">🌱 Aprende nuevas líneas</button>
  </div>
  <div class="row center">
    <button class="btn" data-action="namequiz-free" data-course="${course.id}">❓ ¿Qué apertura es?</button>
    <button class="btn" data-action="namequiz-reverse" data-course="${course.id}">🎯 Juégala por su nombre</button>
  </div>
  ${body}`, 'restore');
}

/* ---------- ENTRENADOR DE LÍNEAS + REPASOS ---------- */
interface TrainState {
  course: any; line: any; game: Chess; ply: number; selected: string | null;
  feedback: string; arrow: any; last: any; mistakes: number; queue: any[]; sessionMin?: number; started: number; doneCount: number; mode: 'guided' | 'practice'; guidedMsg: string; pendingAlt: any;
  phase: 'learn' | 'repeat' | 'practice' | 'hard' | 'final'; chunk: number; chunkEnds: number[];
  hardPlies: number[]; hardIndex: number; hardDone: boolean;
  counters: { error: number; duda: number; correcto: number };
  evalLabel: string; evalFen: string; evaluating: boolean; phrase: string; marks: Record<string, string>; banner: string; prevStage: string; viewPly: number | null;
}
let T: TrainState | null = null;
let R: any = null; // repaso suelto

function noteFor(line: any, ply: number): string {
  if (!Object.keys(line.notes ?? {}).length) return bookText(line.id, ply);
  const keys = Object.keys(line.notes).map(Number).sort((a, b) => a - b);
  const k = [...keys].reverse().find(k => k <= ply + 1);
  return k !== undefined ? line.notes[String(k)] : '';
}
function chunkEnds(line: any, color: string): number[] {
  // Tramos de 4 jugadas del alumno: aprender tramo -> repetirlo -> seguir.
  const ends: number[] = []; let userMoves = 0;
  for (let ply = 0; ply < line.moves.length; ply++) {
    if (isUserPly(ply, color) && ++userMoves % 4 === 0) ends.push(Math.min(line.moves.length, ply + 2));
  }
  if (!ends.length || ends[ends.length - 1] !== line.moves.length) ends.push(line.moves.length);
  return [...new Set(ends)];
}
function chunkEnd() { return T ? (T.phase === 'learn' || T.phase === 'repeat' ? T.chunkEnds[T.chunk] : T.line.moves.length) : 0; }
function briefText(lineId: string, ply: number): string {
  const t = bookText(lineId, ply);
  const cut = t.indexOf('. ');
  return cut > 40 ? t.slice(0, cut + 1) : t;
}
function startLine(courseId: string, lineId: string, queue: any[] = [], sessionMin?: number, mode?: 'guided' | 'practice') {
  const course = courseById(courseId);
  const line = course.sections.flatMap((s: any) => s.lines).find((l: any) => l.id === lineId);
  const m = mode ?? (lineState(lineId).stage === 'nueva' ? 'guided' : 'practice');
  T = { course, line, game: new Chess(), ply: 0, selected: null, feedback: '', arrow: null, last: null, mistakes: 0, queue, sessionMin, started: Date.now(), doneCount: 0, mode: m, guidedMsg: '', pendingAlt: null, phase: m === 'guided' ? 'learn' : 'practice', chunk: 0, chunkEnds: chunkEnds(line, course.color), hardPlies: [], hardIndex: 0, hardDone: false, counters: { error: 0, duda: 0, correcto: 0 }, evalLabel: '', evalFen: '', evaluating: false, phrase: '', marks: {}, banner: '', prevStage: lineState(lineId).stage, viewPly: null };
  view = { name: 'train' }; tab = 'aperturas';
  advanceOpponent();
}
function isUserPly(ply: number, color: string) { return (ply % 2 === 0) === (color === 'w'); }

/* Evaluación de la lección, siempre desde la perspectiva del alumno:
   positivo = ventaja para ti juegues con blancas o con negras.
   Stockfish en vivo con nodos fijos (determinista) y caché por posición,
   para que repetir tramos no recalcule lo ya valorado. */
const LESSON_NODES = 200000;
const evalCache = new Map<string, { cp: number; label: string }>();
function studentCp(scoreCp: number | null, mate: number | null, turn: string, color: string): { cp: number; label: string } {
  // scoreCp/mate vienen desde el bando al que le toca mover en esa posición.
  const sign = turn === color ? 1 : -1;
  if (mate !== null) {
    const m = sign * mate;
    return { cp: m > 0 ? 10000 - m * 10 : -10000 - m * 10, label: (m > 0 ? '#' : '-#') + Math.abs(m) };
  }
  const cp = sign * (scoreCp ?? 0);
  const v = cp / 100;
  return { cp, label: (v > 0 ? '+' : '') + v.toFixed(2) };
}
async function evalFen(fen: string, color: string) {
  const key = color + '|' + fen;
  const hit = evalCache.get(key);
  if (hit) return hit;
  const a = await engine.analyze(fen, LESSON_NODES, 20);
  const turn = fen.split(' ')[1] ?? 'w';
  const r = studentCp(a.scoreCp, a.mate, turn, color);
  evalCache.set(key, r);
  return r;
}
function refreshLessonEval() {
  if (!T || T.ply >= T.line.moves.length || !isUserPly(T.ply, T.course.color)) return;
  const fen = T.game.fen();
  if (T.evalFen === fen) return;
  T.evalFen = fen;
  const cached = evalCache.get(T.course.color + '|' + fen);
  if (cached) { T.evalLabel = cached.label; return; }
  const mine = T;
  evalFen(fen, T.course.color).then(r => {
    if (T !== mine || T.evalFen !== fen) return;
    T.evalLabel = r.label;
    const el = document.getElementById('lesson-eval');
    if (el) el.textContent = 'Evaluación ' + r.label;
  }).catch(() => undefined);
}
function countersHTML(todo: number) {
  if (!T) return '';
  const c = T.counters;
  return `<div class="counters" aria-label="Contadores de repaso">
    <span><b>${todo}</b>POR HACER</span><span class="bad"><b>${c.error}</b>ERROR</span>
    <span class="warn"><b>${c.duda}</b>DUDA</span><span class="ok"><b>${c.correcto}</b>CORRECTO</span></div>`;
}
function todoCount(): number {
  if (!T) return 0;
  if (T.phase === 'hard') return Math.max(0, T.hardPlies.length - T.hardIndex);
  let n = 0;
  for (let ply = T.ply; ply < T.line.moves.length; ply++) if (isUserPly(ply, T.course.color)) n++;
  return n;
}
function setupHardPosition() {
  if (!T) return;
  const target = T.hardPlies[T.hardIndex];
  T.game = new Chess(); T.last = null; T.selected = null; T.arrow = null; T.feedback = ''; T.pendingAlt = null;
  for (let i = 0; i < target; i++) { const mv = T.game.move(T.line.moves[i]); T.last = { from: mv.from, to: mv.to }; }
  T.ply = target; T.viewPly = null; T.phrase = 'Error anterior'; T.banner = '¡Repasa las jugadas difíciles!'; T.evalFen = '';
  refreshLessonEval(); renderTrain();
}
function startHard() {
  if (!T) return;
  T.phase = 'hard'; T.hardIndex = 0; T.guidedMsg = '';
  setupHardPosition();
}
function startFinal() {
  if (!T) return;
  T.phase = 'final'; T.banner = '¡Última vez!'; T.game = new Chess(); T.ply = 0; T.viewPly = null; T.selected = null; T.arrow = null; T.last = null;
  T.feedback = ''; T.pendingAlt = null; T.phrase = '¡Última vez!'; T.evalFen = '';
  advanceOpponent();
}
function afterMainFlow() {
  if (!T) return;
  if (!T.hardDone && T.hardPlies.length) { T.hardDone = true; startHard(); return; }
  if (T.mode === 'guided' && T.phase !== 'final') { startFinal(); return; }
  finishLine();
}
function advanceOpponent() {
  if (!T) return;
  if (T.ply >= chunkEnd()) return chunkDone();
  if (T.ply >= T.line.moves.length) return finishLine();
  if (!isUserPly(T.ply, T.course.color)) {
    const san = T.line.moves[T.ply];
    setTimeout(() => {
      if (!T) return;
      const mv = T.game.move(san); T.last = { from: mv.from, to: mv.to }; queueAnim(mv);
      // Marca «?» cuando el rival cae en la trampa (captura codiciosa en línea castigo).
      T.marks = (T.line.kind === 'castigo' && (mv.captured || T.ply === 7)) ? { [mv.to]: '✕' } : {};
      T.ply++;
      advanceOpponent();
    }, 520);
  }
  if (T.phase === 'learn' && T.ply < T.line.moves.length && isUserPly(T.ply, T.course.color)) {
    const exp = new Chess(T.game.fen()).move(T.line.moves[T.ply]);
    T.arrow = { from: exp.from, to: exp.to };
  }
  if (T.phase === 'repeat') T.phrase = 'Juega la jugada que aprendiste';
  refreshLessonEval();
  renderTrain();
}
function chunkDone() {
  if (!T) return;
  if (T.phase === 'learn') {
    // Repetir el tramo recién aprendido, desde el principio y sin flecha.
    T.phase = 'repeat'; T.banner = '¡Inténtalo de nuevo!'; T.game = new Chess(); T.ply = 0; T.viewPly = null; T.selected = null; T.arrow = null; T.last = null; T.guidedMsg = ''; T.evalFen = '';
    advanceOpponent(); return;
  }
  if (T.phase === 'repeat' && T.chunk < T.chunkEnds.length - 1) {
    T.chunk++; T.phase = 'learn'; T.guidedMsg = '';
    advanceOpponent(); return;
  }
  // Fin del flujo principal: jugadas difíciles -> última vez -> resumen.
  afterMainFlow();
}
let typeTimer: any = null;
function typewrite(elId: string, text: string) {
  const el = document.getElementById(elId); if (!el) return;
  clearInterval(typeTimer);
  let i = 0; el.textContent = '';
  typeTimer = setInterval(() => {
    i = Math.min(text.length, i + 4); // rápido: ~4 caracteres por tick
    el.textContent = text.slice(0, i);
    if (i >= text.length) clearInterval(typeTimer);
  }, 12);
  el.onclick = () => { clearInterval(typeTimer); el.textContent = text; };
}
/* ---------- LIBRO: lectura profunda, solo Continuar ---------- */
let B: any = null;
function startBook(courseId: string, lineId: string) {
  const course = courseById(courseId);
  const line = course.sections.flatMap((x: any) => x.lines).find((l: any) => l.id === lineId);
  B = { course, line, ply: -1, game: new Chess(), last: null };
  view = { name: 'book' }; tab = 'aperturas';
  renderBook();
}
function bookGo(ply: number) {
  if (!B) return;
  B.ply = Math.max(-1, Math.min(B.line.moves.length - 1, ply));
  B.game = new Chess(); B.last = null;
  for (let i = 0; i <= B.ply; i++) { const mv = B.game.move(B.line.moves[i]); B.last = { from: mv.from, to: mv.to }; if (i === B.ply) queueAnim(mv); }
  renderBook();
}
function renderBook() {
  if (!B) return;
  const total = B.line.moves.length;
  const ply = B.ply;
  const label = ply < 0 ? B.line.title : `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'} ${B.line.moves[ply]}`;
  const text = ply < 0 ? B.line.goal : bookText(B.line.id, ply);
  const last = ply >= total - 1;
  render(`<div class="lesson book-lesson">
  <div class="lesson-top"><button class="iconbtn" data-action="exit-ask" aria-label="Salir">✕</button>
  <div class="lesson-title">${esc(B.course.name)} · ${esc(B.line.title)}</div>
  <span class="small">${Math.max(0, ply + 1)}/${total}</span></div>
  <div class="lesson-progress"><i style="width:${Math.round(100 * (ply + 1) / total)}%"></i></div>
  <div class="boardwrap lesson-board" id="board">${boardHTML(B.game.fen(), { orientation: B.course.color, lastMove: B.last })}</div>
  <div class="phrasezone"><section class="book"><p class="bookmove">${esc(label)}</p><p class="booktext" id="book-text"></p></section></div>
  </div>
  <div class="actionbar">
    <button class="btn" data-action="book-prev" ${ply < 0 ? 'disabled' : ''}>← Atrás</button>
    ${last ? `<button class="btn primary" data-action="train" data-mode="guided" data-course="${B.course.id}" data-line="${B.line.id}">👣 Aprender</button>
             <button class="btn" data-action="analysis-current" data-fen="${B.game.fen()}">🔎 Analizar</button>`
           : `<button class="btn primary" data-action="book-next">Continuar →</button>`}
  </div>${exitConfirmHTML()}`, 'keep', true);
  persistResume();
  typewrite('book-text', text);
}
/* Revisión de la línea: volver atrás jugada a jugada sin tocar el progreso.
   viewPly = posición que se mira; null = punto actual de la lección. */
function reviewFen(ply: number) {
  const g = new Chess(); let last: any = null;
  for (let i = 0; i < ply; i++) { const mv = g.move(T!.line.moves[i]); last = { from: mv.from, to: mv.to }; }
  return { fen: g.fen(), last };
}
function trainBack() {
  if (!T || T.evaluating) return;
  const cur = T.viewPly ?? T.ply;
  if (cur <= 0) return;
  T.viewPly = cur - 1; T.selected = null; renderTrain();
}
function trainForward() {
  if (!T || T.viewPly === null) return;
  T.viewPly = T.viewPly + 1 >= T.ply ? null : T.viewPly + 1;
  renderTrain();
}
function renderTrain() {
  if (!T) return;
  const userTurn = T.ply < T.line.moves.length && isUserPly(T.ply, T.course.color);
  const targets = T.selected ? T.game.moves({ square: T.selected as never, verbose: true }).map((m: any) => m.to) : [];
  const learn = T.phase === 'learn';
  const total = T.line.moves.length;
  const pct = Math.min(100, Math.round(100 * T.ply / Math.max(1, total)));
  const dev = T.pendingAlt;
  const arrows = dev
    ? [{ from: dev.from, to: dev.to, color: '#d64541' },
       { from: dev.expFrom, to: dev.expTo, color: '#3e7d3a' }]
    : undefined;
  // Una sola frase breve abajo: explicación en aprender, consigna en repaso.
  let phrase = '';
  if (T.evaluating) phrase = 'Valorando tu jugada…';
  else if (dev) phrase = '';
  else if (T.guidedMsg) phrase = T.guidedMsg;
  else if (learn && userTurn) phrase = briefText(T.line.id, T.ply);
  else if (T.phase === 'repeat') phrase = 'Juega la jugada que aprendiste';
  else if (T.phase === 'hard') phrase = 'Error anterior';
  else if (T.phase === 'final') phrase = '¡Última vez!';
  if (!phrase && T.banner) phrase = T.banner;
  const showCounters = T.phase === 'hard' || T.phase === 'final';
  const reviewing = T.viewPly !== null && T.viewPly < T.ply;
  const shown = reviewing ? reviewFen(T.viewPly!) : { fen: T.game.fen(), last: T.last };
  if (reviewing) {
    const vp = T.viewPly!;
    phrase = vp === 0 ? 'Posición inicial' : `${Math.floor((vp - 1) / 2) + 1}${(vp - 1) % 2 ? '…' : '.'} ${T.line.moves[vp - 1]}`;
  }
  render(`<div class="lesson">
  <div class="lesson-top">
    <button class="iconbtn" data-action="exit-ask" aria-label="Salir">✕</button>
    <div class="lesson-title">${esc(T.course.name)} · ${esc(T.line.title)}</div>
    <button class="iconbtn" data-action="book-open" data-course="${T.course.id}" data-line="${T.line.id}" aria-label="Libro">📖</button>
  </div>
  <div class="lesson-progress"><i style="width:${pct}%"></i></div>
  <div class="lesson-eval" id="lesson-eval">Evaluación ${T.evalLabel || '…'}</div>
  <div class="boardwrap lesson-board" id="board">${boardHTML(shown.fen, { orientation: T.course.color, selected: reviewing ? null : T.selected, targets: reviewing ? [] : targets, lastMove: shown.last, arrow: reviewing || dev ? null : T.arrow, arrows: reviewing ? undefined : arrows, marks: reviewing ? {} : T.marks, interactive: !reviewing && userTurn && !T.feedback && !dev && !T.evaluating })}</div>
  ${exitConfirmHTML()}
  <div class="phrasezone">${reviewing ? `<p class="lesson-phrase">${esc(phrase)}</p>` : dev ? `<div class="deviation">
      <p class="dev-numbers">Jugada de la línea: <b>${esc(dev.lineLabel)}</b> · Tu jugada: <b>${esc(dev.userLabel)}</b></p>
      <p>${dev.quality === 'buena' ? '✅' : dev.quality === 'imprecisión' ? '🟡' : '🟠'} <b>${esc(dev.san)}</b> es <b>${esc(dev.quality)}</b>.${dev.why ? ' ' + esc(dev.why) : ''}</p></div>`
    : T.feedback ? `<div class="feedback">${T.feedback}</div>`
    : `<p class="lesson-phrase">${esc(phrase)}</p>`}</div>
  <div class="counters-slot${showCounters ? '' : ' hidden'}">${countersHTML(todoCount())}</div>
  </div>
  <div class="actionbar">
    ${reviewing ? `<button class="btn" data-action="train-back" ${T.viewPly! <= 0 ? 'disabled' : ''}>◀ Atrás</button>
             <button class="btn" data-action="train-forward">Adelante ▶</button>
             <button class="btn primary" data-action="train-live">Al punto actual</button>`
      : dev ? `<button class="btn primary" data-action="alt-decline">Seguir con ${esc(T.line.moves[T.ply])}</button>
             <button class="btn" data-action="alt-accept">Cambiar a ${esc(dev.san)}</button>`
      : T.feedback ? `<button class="iconbtn" data-action="train-back" aria-label="Volver atrás una jugada" ${T.ply <= 0 ? 'disabled' : ''}>◀</button><button class="btn primary" data-action="retry">Repetirla</button>`
      : `<button class="iconbtn" data-action="train-back" aria-label="Volver atrás una jugada" ${T.ply <= 0 ? 'disabled' : ''}>◀</button>
         ${learn ? '' : '<button class="btn" data-action="hint">💡 Pista</button>'}
         <button class="btn" data-action="idea">🧠 Idea</button>
         <button class="btn" data-action="explore">🔍 Investigar</button>`}
  </div>`, 'keep', true);
  persistResume();
}
/* Criterio de repertorio: forman parte de la apertura la jugada de la línea,
   las alternativas curadas en los datos y cualquier jugada legal cuya pérdida
   frente a la jugada de la línea sea ≤ 1,80 peones según Stockfish (200k
   nodos). Esas se valoran (buena ≤0,30 · imprecisión ≤0,90 · error >0,90) y
   el alumno elige. Una pérdida mayor = fuera del repertorio: se rechaza sin
   castigo ni SRS. Si el motor no carga, se mantiene el comportamiento
   anterior: solo valen la línea y las alternativas curadas. */
const REPERTOIRE_MAX_LOSS_CP = 180;
function qualityOf(lossCp: number): string {
  return lossCp <= 30 ? 'buena' : lossCp <= 90 ? 'imprecisión' : 'error';
}
function recordMistake(playedSan: string) {
  if (!T) return;
  T.mistakes++; T.counters.error++;
  if (!T.hardPlies.includes(T.ply)) T.hardPlies.push(T.ply);
  srsAnswer(`${T.course.id}:${T.line.id}:${T.ply}`, T.game.fen(), T.line.moves[T.ply],
    `${T.course.name} · ${T.line.title}`, false, playedSan);
}
function playExpected(mv: any) {
  if (!T) return;
  const expectedSan = T.line.moves[T.ply];
  if (T.phase !== 'learn') {
    T.counters.correcto++;
    srsAnswer(`${T.course.id}:${T.line.id}:${T.ply}`, T.game.fen(), expectedSan,
      `${T.course.name} · ${T.line.title}`, true);
  }
  const keyMove = T.line.kind === 'castigo' || T.phase === 'hard' || T.ply === T.line.moves.length - 1 || T.ply === T.line.moves.length - 2;
  T.game.move(expectedSan); T.last = { from: mv.from, to: mv.to }; queueAnim(mv);
  T.marks = keyMove ? { [mv.to]: '!' } : {};
  T.banner = '';
  T.ply++; T.selected = null; T.arrow = null; T.guidedMsg = ''; T.phrase = '';
  if (T.phase === 'hard') {
    T.hardIndex++;
    if (T.hardIndex < T.hardPlies.length) { setupHardPosition(); return; }
    if (T.mode === 'guided') { startFinal(); return; }
    finishLine(); return;
  }
  advanceOpponent();
}
async function evaluateDeviation(mv: any, alt: any) {
  if (!T) return;
  const mine = T;
  const ply = T.ply;
  const expectedSan = T.line.moves[ply];
  const expProbe = new Chess(T.game.fen());
  const expMv = expProbe.move(expectedSan);
  const userProbe = new Chess(T.game.fen());
  userProbe.move(mv.san);
  T.evaluating = true; T.selected = null; T.guidedMsg = '';
  renderTrain();
  try {
    const [lineEval, userEval] = await Promise.all([
      evalFen(expProbe.fen(), T.course.color),
      evalFen(userProbe.fen(), T.course.color),
    ]);
    if (T !== mine || T.ply !== ply) return;
    T.evaluating = false;
    const loss = lineEval.cp - userEval.cp;
    if (!alt && loss > REPERTOIRE_MAX_LOSS_CP) {
      // Fuera del repertorio: sin castigo, sin SRS, a elegir otra.
      T.guidedMsg = 'Esta jugada no forma parte de esta apertura. Elige otra';
      renderTrain(); return;
    }
    const quality = alt?.quality ?? qualityOf(loss);
    // Continuación si cambia: la curada, o la mejor línea del motor tras su jugada.
    let continuation: string[] = alt?.continuation ?? [];
    if (!alt) {
      const a = await engine.analyze(userProbe.fen(), LESSON_NODES, 20);
      if (T !== mine || T.ply !== ply) return;
      continuation = pvSans(userProbe.fen(), a.pv, 14);
    }
    const countsAsMistake = T.phase !== 'learn' && quality !== 'buena';
    if (countsAsMistake) recordMistake(mv.san);
    T.marks = { [mv.to]: quality === 'buena' ? '!' : '✕' };
    T.pendingAlt = {
      san: mv.san, from: mv.from, to: mv.to, expFrom: expMv.from, expTo: expMv.to,
      quality, why: alt?.why ?? '', continuation,
      lineLabel: lineEval.label, userLabel: userEval.label, loss,
    };
    renderTrain();
  } catch {
    if (T !== mine) return;
    T.evaluating = false;
    // Sin motor: comportamiento anterior (solo línea y alternativas curadas).
    if (alt) {
      T.pendingAlt = { san: mv.san, from: mv.from, to: mv.to, expFrom: expMv.from, expTo: expMv.to,
        quality: alt.quality, why: alt.why, continuation: alt.continuation,
        lineLabel: '—', userLabel: '—', loss: 0 };
      renderTrain(); return;
    }
    if (T.phase === 'learn') {
      T.guidedMsg = 'Esta jugada no forma parte de esta apertura. Elige otra';
      renderTrain(); return;
    }
    recordMistake(mv.san);
    T.arrow = { from: expMv.from, to: expMv.to };
    const note = noteFor(T.line, T.ply);
    T.feedback = `<p>❌ <b>${esc(mv.san)}</b> no es de esta línea. Es <b>${esc(expectedSan)}</b>.</p>
      ${briefText(T.line.id, T.ply) ? `<p>${esc(briefText(T.line.id, T.ply))}</p>` : note ? `<p>${esc(note)}</p>` : ''}`;
    renderTrain();
  }
}
function trainMove(from: string, to: string) {
  if (!T || T.feedback || T.pendingAlt || T.evaluating) return;
  const expectedSan = T.line.moves[T.ply];
  const probe = new Chess(T.game.fen());
  let mv: any;
  try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  if (mv.san === expectedSan) { playExpected(mv); return; }
  const alt = (T.line.alternatives?.[String(T.ply)] ?? []).find((o: any) => o.san === mv.san);
  void evaluateDeviation(mv, alt);
}
function finishLine() {
  if (!T) return;
  clearResume();
  if (!progress.stats.linesDone.includes(T.line.id)) progress.stats.linesDone.push(T.line.id);
  const guided = T.mode === 'guided';
  if (guided) setLineStage(T.line.id, 'guiada');
  else setLineStage(T.line.id, T.mistakes === 0 ? 'dominada' : 'practica', T.mistakes === 0);
  markToday(); save();
  const next = T.queue.shift();
  const mistakes = T.mistakes, title = T.line.title;
  const counters = countersHTML(0);
  const courseId = T.course.id, lineId = T.line.id;
  const summary = lineSummaryHTML(T.course, T.line, T.game.fen());
  const finalFen = T.game.fen();
  // Ceremonia de rango: cada línea del curso es un rango; completarla lo cierra.
  const cursoLines = courseLines(T.course).filter((l: any) => l.kind !== 'castigo');
  const rankIdx = cursoLines.findIndex((l: any) => l.id === lineId);
  const rankDone = rankIdx >= 0 && T.prevStage === 'nueva';
  const precision = T.counters.correcto + T.counters.error ? Math.round(100 * T.counters.correcto / (T.counters.correcto + T.counters.error)) : 100;
  const ceremony = rankDone ? `<section class="card center ceremony">
    <div class="shield">🛡️</div><h2>${RANKS[rankIdx]}</h2>
    <p><b>${rankIdx + 1}/${cursoLines.length}</b> líneas del curso</p>
    <h3>Lo siguiente: ${RANKS[rankIdx + 1] ?? 'Leyenda'}</h3>
    <div class="counters"><span><b>${guided ? 1 : 0}</b>NUEVAS</span><span><b>${guided ? 0 : 1}</b>ENTRENADAS</span><span class="ok"><b>${precision}%</b>PRECISIÓN</span></div>
    <div class="row center"><button class="btn" data-action="mixed-test" data-course="${courseId}">🎲 Test general del rango</button></div>
  </section>` : '';
  // El tablero se queda con la posición final para estudiarla; T se conserva
  // para poder analizar esa posición con el motor.
  const board = `<div class="boardwrap" id="board">${boardHTML(T.game.fen(), { orientation: T.course.color, lastMove: T.last })}</div>
    <p class="small center">Posición final</p>`;
  if (next) {
    (window as any).__next = next; (window as any).__queue = T.queue;
    render(`${header('Sesión', '')}<div class="card center celebrate"><div class="stars">${mistakes===0?"★★★":mistakes<=2?"★★☆":"★☆☆"}</div><h2>¡Buen trabajo!</h2>
      <p>${esc(title)}${mistakes ? ` · con ${mistakes} error(es): esas posiciones ya están en tu repaso espaciado.` : ' · sin errores.'}</p>${counters}</div>
      ${board}${summary}${ceremony}
      <div class="row center"><button class="btn primary" data-action="next-in-queue">Siguiente ejercicio</button>
      <button class="btn" data-action="analysis-fen">🔎 Analizar posición</button>
      <button class="btn ghost" data-action="tab" data-tab="hoy">Terminar por hoy (puedes seguir libre)</button></div>`);
    paintFinalEval(T.course, finalFen);
    return;
  }
  render(`${header(guided ? 'Línea aprendida' : 'Línea completada', '')}<div class="card center celebrate"><div class="stars">${mistakes===0?"★★★":mistakes<=2?"★★☆":"★☆☆"}</div><h2>¡Buen trabajo!</h2>
    <p>${esc(title)}${mistakes ? ` · ${mistakes} error(es).` : ' · sin errores.'}</p>${counters}</div>
    ${board}${summary}${ceremony}
    <div class="row center">${guided ? `<button class="btn primary" data-action="train" data-mode="practice" data-course="${courseId}" data-line="${lineId}">🎯 Practicarla ahora</button>` : ''}
    <button class="btn ${guided ? '' : 'primary'}" data-action="course" data-id="${courseId}">Otra línea</button>
    <button class="btn" data-action="analysis-fen">🔎 Analizar posición</button>
    <button class="btn" data-action="tab" data-tab="hoy">Terminar</button></div>`);
  paintFinalEval(T.course, finalFen);
}
function startReview(rec: any, queue: any[] = []) {
  // Orientación fija de todo el ejercicio: la del color que mueve en la
  // posición inicial. Nunca se gira al responder (antes salía de
  // game.turn() y tras la jugada correcta el tablero daba la vuelta).
  R = { rec, game: new Chess(rec.fen), orientation: rec.fen.includes(' b ') ? 'b' : 'w',
    selected: null, feedback: '', arrow: null, queue, last: null };
  view = { name: 'review' }; renderReview();
}
function renderReview() {
  if (!R) return;
  const targets = R.selected ? R.game.moves({ square: R.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Repaso espaciado', R.rec.label)}
  <button class="btn ghost" data-action="tab" data-tab="hoy">← Hoy</button>
  <p class="goal">Posición que fallaste ${R.rec.lapses} vez/veces${R.rec.lastError ? ` (jugaste ${esc(R.rec.lastError)})` : ''}. ¿Cuál es la jugada?</p>
  <div class="boardwrap lesson-board" id="board">${boardHTML(R.game.fen(), { orientation: R.orientation, selected: R.selected, targets, arrow: R.arrow, lastMove: R.last, interactive: !R.feedback })}</div>
  <div class="phrasezone">${R.feedback ? `<div class="feedback">${R.feedback}</div>` : ''}</div>
  <div class="actionbar">${R.feedback
    ? `<button class="btn primary" data-action="review-next">Continuar</button><button class="btn" data-action="analysis-current" data-fen="${R.game.fen()}">🔎 Analizar posición</button>`
    : `<button class="btn primary" disabled>Continuar</button>`}</div>`, 'keep', true);
}
function reviewMove(from: string, to: string) {
  if (!R || R.feedback) return;
  const probe = new Chess(R.game.fen());
  let mv: any; try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  const ok = mv.san === R.rec.expected;
  srsAnswer(R.rec.key, R.rec.fen, R.rec.expected, R.rec.label, ok, mv.san);
  if (ok) { R.game.move(mv.san); R.last = { from: mv.from, to: mv.to }; queueAnim(mv); R.feedback = `<p>✅ <b>${esc(mv.san)}</b>. Correcta: el intervalo de repaso crece.</p>`; }
  else {
    const exp = new Chess(R.rec.fen).move(R.rec.expected);
    R.arrow = { from: exp.from, to: exp.to };
    R.feedback = `<p>❌ Era <b>${esc(R.rec.expected)}</b> (flecha verde), no ${esc(mv.san)}. Volverá pronto.</p>`;
  }
  renderReview();
}


/* ---------- TEST GENERAL: posiciones mezcladas de distintas líneas ---------- */
let X: any = null;
function mixedPositions(courseId?: string, limit = 50, learnedOnly = false) {
  const pool: any[] = [];
  for (const course of D.courses) {
    if (courseId && course.id !== courseId) continue;
    for (const line of courseLines(course)) {
      if (learnedOnly && lineState(line.id).stage === 'nueva') continue;
      for (let ply = 0; ply < line.moves.length; ply++) {
        if (!isUserPly(ply, course.color)) continue;
        const rec = progress.srs[`${course.id}:${line.id}:${ply}`];
        pool.push({ course, line, ply, weight: 1 + (rec?.lapses ?? 0) * 3 + (rec && rec.due <= Date.now() ? 2 : 0) });
      }
    }
  }
  // Salteadas y no secuenciales: baraja ponderada por fallos/vencimiento.
  for (const item of pool) item.k = Math.random() ** (1 / item.weight);
  pool.sort((a, b) => b.k - a.k);
  return pool.slice(0, limit);
}
function startMixedTest(courseId?: string, limit = 50, learnedOnly = false) {
  const items = mixedPositions(courseId, limit, learnedOnly);
  if (!items.length) return;
  X = { items, index: 0, counters: { error: 0, duda: 0, correcto: 0 }, selected: null,
        feedback: '', arrow: null, last: null, marks: {}, banner: '', busy: false,
        courseId: courseId ?? null, limit, learnedOnly, started: Date.now() };
  view = { name: 'mixed' }; tab = 'aperturas';
  setupMixed();
}
function setupMixed() {
  if (!X) return;
  if (X.index >= X.items.length) return finishMixed();
  const item = X.items[X.index];
  X.game = new Chess(); X.last = null; X.selected = null; X.arrow = null; X.feedback = ''; X.marks = {};
  for (let i = 0; i < item.ply; i++) { const mv = X.game.move(item.line.moves[i]); X.last = { from: mv.from, to: mv.to }; }
  X.busy = false;
  // Cambio de línea: aviso en la zona reservada bajo el tablero, sin
  // pantalla intermedia: el ejercicio siguiente se ve ya y se juega ya.
  if (X.index === 0 || X.items[X.index - 1].line.id !== item.line.id) {
    X.banner = `Ahora: ${item.course.name}, ${item.line.title}`;
    X.bannerKind = 'info';
  } else X.banner = '';
  renderMixed();
}
function mixedCounters() {
  const c = X.counters;
  return `<div class="counters"><span><b>${Math.max(0, X.items.length - X.index - (X.feedback ? 1 : 0))}</b>POR HACER</span>
    <span class="bad"><b>${c.error}</b>ERROR</span><span class="warn"><b>${c.duda}</b>DUDA</span>
    <span class="ok"><b>${c.correcto}</b>CORRECTO</span></div>`;
}
function renderMixed() {
  if (!X) return;
  const item = X.items[X.index];
  if (!item) return finishMixed();
  const targets = X.selected ? X.game.moves({ square: X.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`<div class="lesson">
  <div class="lesson-top">
    <button class="iconbtn" data-action="exit-ask" aria-label="Salir">✕</button>
    <div class="lesson-title">${esc(item.course.name)} · ${esc(item.line.title)}</div>
  </div>
  <div class="lesson-progress"><i style="width:${Math.round(100 * X.index / X.items.length)}%"></i></div>
  <p class="small center lesson-sub">Test general · posición ${X.index + 1} de ${X.items.length}</p>
  <div class="boardwrap lesson-board" id="board">${boardHTML(X.game.fen(), { orientation: item.course.color, selected: X.selected, targets, lastMove: X.last, arrow: X.arrow, marks: X.marks, interactive: !X.feedback && !X.busy })}</div>
  <div class="phrasezone">${X.feedback ? `<div class="feedback">${X.feedback}</div>`
    : `<p class="lesson-phrase">${X.banner ? esc(X.banner) : '¿Cuál es la jugada de esta línea?'}</p>`}</div>
  ${mixedCounters()}
  ${exitConfirmHTML()}
  </div>
  <div class="actionbar">${X.feedback ? '<span class="small">Siguiente…</span>'
    : '<button class="btn" data-action="mixed-hint">💡 Pista</button>'}</div>`, 'keep', true);
  persistResume();
}
function mixedMove(from: string, to: string) {
  if (!X || X.feedback || X.busy) return;
  const item = X.items[X.index];
  const probe = new Chess(X.game.fen());
  let mv: any; try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  const expected = item.line.moves[item.ply];
  const ok = mv.san === expected;
  srsAnswer(`${item.course.id}:${item.line.id}:${item.ply}`, X.game.fen(), expected,
    `${item.course.name} · ${item.line.title}`, ok, mv.san);
  if (ok) {
    X.counters.correcto++; X.game.move(mv.san); X.last = { from: mv.from, to: mv.to }; queueAnim(mv);
    X.marks = { [mv.to]: '!' }; X.banner = '¡Buen trabajo!'; X.bannerKind = 'good'; X.selected = null; X.busy = true;
    renderMixed();
    const mine = X, at = X.index;
    setTimeout(() => { if (X === mine && X.index === at) { X.index++; setupMixed(); } }, 900);
  } else {
    X.counters.error++;
    const exp = new Chess(X.game.fen()).move(expected);
    X.arrow = { from: exp.from, to: exp.to }; X.marks = { [mv.to]: '✕' };
    X.banner = '¡Inténtalo de nuevo!'; X.bannerKind = 'bad';
    X.feedback = `<p>❌ Era <b>${esc(expected)}</b> (flecha verde), no ${esc(mv.san)}.</p>`;
    X.busy = true;
    renderMixed();
    const mine = X, at = X.index;
    setTimeout(() => { if (X === mine && X.index === at) { X.index++; setupMixed(); } }, 2100);
  }
}
function finishMixed() {
  if (!X) return;
  clearResume();
  const c = X.counters; const total = X.items.length;
  const done = c.correcto + c.error;
  const precision = done ? Math.round(100 * c.correcto / done) : 0;
  const board = X.game ? `<div class="boardwrap" id="board">${boardHTML(X.game.fen(), { orientation: X.items[total - 1]?.course.color ?? 'w', lastMove: X.last })}</div>
    <p class="small center">Posición final del test</p>` : '';
  const fen = X.game?.fen();
  render(`${header('Test general', 'Posiciones mezcladas de tus líneas')}
  <div class="card center celebrate"><div class="shield">🏅</div><h2>¡Buen trabajo!</h2>
    <p>${total}/${total} posiciones · precisión ${precision}%</p>
    <div class="counters"><span><b>0</b>POR HACER</span><span class="bad"><b>${c.error}</b>ERROR</span>
    <span class="warn"><b>${c.duda}</b>DUDA</span><span class="ok"><b>${c.correcto}</b>CORRECTO</span></div></div>
  ${board}
  <div class="row center"><button class="btn primary" data-action="mixed-again">🎲 Otro test</button>
  ${fen ? `<button class="btn" data-action="analysis-current" data-fen="${fen}">🔎 Analizar posición</button>` : ''}
  <button class="btn" data-action="tab" data-tab="hoy">Terminar</button></div>`);
}

/* Confirmación al salir a mitad de ejercicio */
let confirmExit = false;
function exitConfirmHTML() {
  return confirmExit ? `<div class="exitconfirm" role="alertdialog" aria-label="Confirmar salida">
    <div class="card center"><h3>¿Seguro que quieres salir?</h3>
    <p>Tu progreso en este ejercicio no se guardará.</p>
    <div class="row center"><button class="btn" data-action="exit-cancel">Continuar</button>
    <button class="btn primary" data-action="exit-confirm">Salir</button></div></div></div>` : '';
}


/* ---------- ¿QUÉ APERTURA ES? ----------
   Dos direcciones sobre el árbol de líneas del catálogo:
   libre: el alumno prueba las jugadas que quiera dentro de la apertura;
   si sigue en el árbol el rival responde una continuación válida, y al
   final de la línea elegida dice su nombre entre varias opciones.
   inverso: la app nombra una apertura/variante y el alumno la juega. */
let Q: any = null;
function quizCoursePool() { return D.courses; }
function startNameQuiz(mode: 'free' | 'reverse', scopeCourseId?: string, keep?: any) {
  const course = scopeCourseId ? courseById(scopeCourseId)
    : quizCoursePool()[Math.floor(Math.random() * quizCoursePool().length)];
  if (!course) return;
  const lines = courseLines(course);
  const line = mode === 'reverse' ? lines[Math.floor(Math.random() * lines.length)] : null;
  Q = { mode, scopeCourseId: scopeCourseId ?? null, course, color: course.color, line,
    history: [], game: new Chess(), selected: null, last: null, arrow: null, marks: {},
    feedback: '', phase: 'play', options: [], chosen: -1, errors: 0, busy: false,
    counters: keep?.counters ?? { error: 0, duda: 0, correcto: 0 },
    round: keep?.round ?? 1 };
  view = { name: 'namequiz' }; tab = 'aperturas'; confirmExit = false;
  quizAdvance();
}
function restoreNameQuiz(r: any) {
  const course = courseById(r.courseId); if (!course) return;
  const lines = courseLines(course);
  Q = { mode: r.mode, scopeCourseId: r.scopeCourseId ?? null, course, color: course.color,
    line: r.lineId ? lines.find((l: any) => l.id === r.lineId) ?? null : null,
    history: [...(r.history ?? [])], game: new Chess(), selected: null, last: null,
    arrow: null, marks: {}, feedback: '', phase: r.phase ?? 'play',
    options: r.options ?? [], chosen: r.chosen ?? -1, errors: r.errors ?? 0, busy: false,
    counters: r.counters ?? { error: 0, duda: 0, correcto: 0 }, round: r.round ?? 1 };
  for (const san of Q.history) { const mv = Q.game.move(san); Q.last = { from: mv.from, to: mv.to }; }
  view = { name: 'namequiz' }; tab = 'aperturas'; confirmExit = false;
  if (Q.phase === 'play') quizAdvance(); else renderNameQuiz();
}
function quizCandidates() { return candidatesFor(courseLines(Q.course), Q.history); }
function quizFinalLine() {
  const cands = quizCandidates();
  return cands.find((l: any) => l.moves.length === Q.history.length) ?? cands[0] ?? Q.line;
}
function quizAdvance() {
  if (!Q) return;
  const ply = Q.history.length;
  if (Q.mode === 'reverse' && ply >= Q.line.moves.length) return quizDone();
  if (Q.mode === 'free' && !hasUserMove(courseLines(Q.course), Q.history, Q.color)
      && !pickReply(courseLines(Q.course), Q.history)) return quizAsk();
  if (!isUserPly(ply, Q.color)) {
    // Respuesta del rival: en libre, una continuación válida del árbol;
    // en inverso, la de la línea nombrada.
    const san = Q.mode === 'reverse' ? Q.line.moves[ply]
      : pickReply(courseLines(Q.course), Q.history);
    if (!san) return Q.mode === 'free' ? quizAsk() : quizDone();
    Q.busy = true; renderNameQuiz();
    const mine = Q, at = Q.history.length;
    setTimeout(() => {
      if (Q !== mine || Q.history.length !== at || Q.phase !== 'play') return;
      const mv = Q.game.move(san); Q.last = { from: mv.from, to: mv.to }; queueAnim(mv);
      Q.history.push(san); Q.busy = false; Q.arrow = null;
      quizAdvance();
    }, 520);
    return;
  }
  renderNameQuiz();
}
function quizAsk() {
  if (!Q) return;
  Q.line = quizFinalLine();
  Q.phase = 'quiz'; Q.chosen = -1; Q.busy = false; Q.selected = null; Q.arrow = null;
  if (!Q.options.length) Q.options = quizOptions(Q.course, Q.line, quizCoursePool());
  Q.feedback = '';
  renderNameQuiz();
}
function quizDone() {
  if (!Q) return;
  Q.phase = 'done'; Q.busy = false; Q.selected = null; Q.arrow = null;
  Q.feedback = Q.errors === 0
    ? `✅ Línea completa sin desviaciones: ${lineLabel(Q.course, Q.line)}.`
    : `✅ Línea completa: ${lineLabel(Q.course, Q.line)} (${Q.errors} desviación${Q.errors === 1 ? '' : 'es'} corregida${Q.errors === 1 ? '' : 's'}).`;
  renderNameQuiz();
}
function quizMove(from: string, to: string) {
  if (!Q || Q.busy || Q.phase !== 'play') return;
  const ply = Q.history.length;
  if (!isUserPly(ply, Q.color)) return;
  let mv: any;
  try { mv = new Chess(Q.game.fen()).move({ from, to, promotion: 'q' }); } catch { return; }
  if (Q.mode === 'free') {
    if (!allowedMoves(courseLines(Q.course), Q.history).includes(mv.san)) {
      Q.feedback = `Esa jugada sale de las líneas de ${Q.course.name}. Prueba otra.`;
      Q.marks = { [mv.to]: '?' }; renderNameQuiz(); return;
    }
  } else if (mv.san !== Q.line.moves[ply]) {
    Q.errors++; Q.counters.error++;
    Q.feedback = 'Esa no es la jugada de esta línea. Prueba otra.';
    Q.marks = { [mv.to]: '?' };
    if (Q.errors >= 2) {
      const exp = new Chess(Q.game.fen()).move(Q.line.moves[ply]);
      Q.arrow = { from: exp.from, to: exp.to };
    }
    renderNameQuiz(); return;
  }
  Q.feedback = ''; Q.marks = { [mv.to]: '!' }; Q.arrow = null;
  const played = Q.game.move(mv.san); Q.last = { from: played.from, to: played.to };
  queueAnim(played); Q.history.push(mv.san); Q.selected = null;
  quizAdvance();
}
function quizBack() {
  if (!Q || Q.busy) return;
  // Deshace la última jugada del alumno (y la respuesta del rival).
  let idx = -1;
  for (let i = Q.history.length - 1; i >= 0; i--) if (isUserPly(i, Q.color)) { idx = i; break; }
  if (idx < 0) return;
  Q.history = Q.history.slice(0, idx);
  Q.game = new Chess(); Q.last = null;
  for (const san of Q.history) { const mv = Q.game.move(san); Q.last = { from: mv.from, to: mv.to }; }
  Q.phase = 'play'; Q.options = []; Q.chosen = -1; Q.feedback = ''; Q.arrow = null; Q.marks = {};
  if (Q.mode === 'free') Q.line = null;
  quizAdvance();
}
function quizHint() {
  if (!Q || Q.phase !== 'play') return;
  Q.counters.duda++;
  if (Q.mode === 'reverse') {
    const exp = new Chess(Q.game.fen()).move(Q.line.moves[Q.history.length]);
    Q.arrow = { from: exp.from, to: exp.to };
    Q.feedback = 'La flecha marca la jugada de la línea.';
  } else {
    const opts = allowedMoves(courseLines(Q.course), Q.history);
    Q.feedback = `En el árbol ahora: ${opts.join(' · ')}`;
  }
  renderNameQuiz();
}
function quizAnswer(idx: number) {
  if (!Q || Q.phase !== 'quiz' || Q.chosen >= 0) return;
  Q.chosen = idx;
  const correct = lineLabel(Q.course, Q.line);
  if (Q.options[idx] === correct) { Q.counters.correcto++; Q.feedback = `✅ Exacto: ${correct}.`; }
  else { Q.counters.error++; Q.feedback = `❌ Era ${correct}.`; }
  renderNameQuiz();
}
function quizNext() {
  if (!Q) return;
  const keep = { counters: Q.counters, round: Q.round + 1 };
  startNameQuiz(Q.mode, Q.scopeCourseId ?? undefined, keep);
}
function renderNameQuiz() {
  if (!Q) return;
  const targets = Q.selected ? Q.game.moves({ square: Q.selected as never, verbose: true }).map((m: any) => m.to) : [];
  const cands = Q.mode === 'free' ? quizCandidates().length : 1;
  const title = Q.mode === 'reverse'
    ? `Juégala: ${lineLabel(Q.course, Q.line)}`
    : `¿Qué apertura es? · ${Q.course.name}`;
  const sub = Q.mode === 'reverse'
    ? `Ronda ${Q.round} · juegas con ${Q.color === 'w' ? 'blancas' : 'negras'} · jugada ${Math.floor(Q.history.length / 2) + 1}`
    : `Ronda ${Q.round} · juegas con ${Q.color === 'w' ? 'blancas' : 'negras'} · ${cands} línea${cands === 1 ? '' : 's'} posible${cands === 1 ? '' : 's'}`;
  const phrase = Q.feedback
    || (Q.phase === 'quiz' ? 'Fin de la línea. ¿Cómo se llama?'
      : Q.mode === 'free' ? 'Prueba la línea que quieras dentro de esta apertura.'
      : 'Juega las jugadas de esta línea; el rival responde.');
  const correct = Q.line ? lineLabel(Q.course, Q.line) : '';
  const options = Q.phase === 'quiz' ? `<div class="quiz-options">${Q.options.map((o: string, i: number) =>
    `<button class="btn quiz-option ${Q.chosen >= 0 && o === correct ? 'right' : ''} ${Q.chosen === i && o !== correct ? 'wrong' : ''}"
      data-action="namequiz-answer" data-i="${i}" ${Q.chosen >= 0 ? 'disabled' : ''}>${esc(o)}</button>`).join('')}</div>` : '';
  const done = Q.phase === 'done' || (Q.phase === 'quiz' && Q.chosen >= 0);
  render(`<div class="lesson quiz-lesson${Q.phase === 'quiz' ? ' quiz-ask' : ''}">
  <div class="lesson-top">
    <button class="iconbtn" data-action="exit-ask" aria-label="Salir">✕</button>
    <div class="lesson-title">${esc(title)}</div>
    <span class="small">${Q.color === 'w' ? '⚪' : '⚫'}</span>
  </div>
  <div class="lesson-progress"><i style="width:${Math.min(100, Math.round(100 * Q.history.length / 28))}%"></i></div>
  <p class="small center lesson-sub">${esc(sub)}</p>
  <div class="boardwrap lesson-board" id="board">${boardHTML(Q.game.fen(), { orientation: Q.color, selected: Q.selected, targets, lastMove: Q.last, arrow: Q.arrow, marks: Q.marks, interactive: Q.phase === 'play' && !Q.busy })}</div>
  <div class="phrasezone"><p class="lesson-phrase">${esc(phrase)}</p></div>
  ${options}
  <div class="counters-slot"><div class="counters">
    <span><b>${Q.round}</b>RONDA</span><span class="bad"><b>${Q.counters.error}</b>ERROR</span>
    <span class="warn"><b>${Q.counters.duda}</b>DUDA</span><span class="ok"><b>${Q.counters.correcto}</b>CORRECTO</span></div></div>
  ${exitConfirmHTML()}
  </div>
  <div class="actionbar">
    <button class="iconbtn" data-action="namequiz-back" aria-label="Volver atrás una jugada" ${Q.busy || !Q.history.some((_: string, i: number) => isUserPly(i, Q.color)) || done ? 'disabled' : ''}>◀</button>
    ${done ? `<button class="btn" data-action="analysis-current" data-fen="${Q.game.fen()}">🔎 Analizar</button>
             <button class="btn primary" data-action="namequiz-next">Siguiente ronda →</button>`
      : Q.phase === 'quiz' ? `<span class="small">Elige el nombre</span>`
      : `<button class="btn" data-action="namequiz-hint">💡 Pista</button>
         <button class="btn" data-action="namequiz-switch">${Q.mode === 'free' ? '🎯 Al revés' : '❓ Al revés'}</button>`}
  </div>`, 'keep', true);
  persistResume();
}

/* ---------- INVESTIGAR: probar jugadas fuera de la línea ---------- */
let Z: any = null;
/* Investigar es un árbol: cada jugada crea un nodo; atrás/adelante navegan
   sin perder ramas, y desde cualquier nodo se puede seguir otra línea. */
function exploreNode(fen: string, last: any, note: string, arrow: any, parent: number, san = '') {
  return { fen, last, note, arrow, parent, san, children: [] as number[], lastChild: -1 };
}
function exploreGo(idx: number) {
  if (!Z || idx < 0 || idx >= Z.nodes.length) return;
  const parent = Z.nodes[Z.cur];
  if (parent && Z.nodes[idx].parent === Z.cur) parent.lastChild = idx;
  Z.cur = idx;
  const n = Z.nodes[idx];
  Z.game = new Chess(n.fen); Z.last = n.last; Z.note = n.note; Z.arrow = n.arrow; Z.selected = null;
  renderExplore();
}
function startExplore(fen?: string, color?: string, title?: string) {
  const baseFen = fen ?? T?.game.fen() ?? new Chess().fen();
  Z = { game: new Chess(baseFen), startFen: baseFen, selected: null, last: T?.last ?? null,
        color: color ?? T?.course.color ?? 'w',
        title: title ?? (T ? `${T.course.name} · ${T.line.title}` : 'Investigar'),
        note: 'Mueve cualquier pieza, también del rival.', arrow: null, busy: false, back: T ? 'train' : 'tab',
        nodes: [exploreNode(baseFen, T?.last ?? null, 'Mueve cualquier pieza, también del rival.', null, -1)], cur: 0 };
  view = { name: 'explore' }; tab = 'aperturas';
  renderExplore();
}
function renderExplore() {
  if (!Z) return;
  const targets = Z.selected ? Z.game.moves({ square: Z.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`<div class="lesson explore-lesson">
  <div class="lesson-top"><button class="iconbtn" data-action="explore-back" aria-label="Volver">←</button>
  <div class="lesson-title">🔍 ${esc(Z.title)}</div><span class="small">${Z.game.turn() === 'w' ? 'Blancas' : 'Negras'}</span></div>
  <div class="boardwrap lesson-board" id="board">${boardHTML(Z.game.fen(), { orientation: Z.color, selected: Z.selected, targets, lastMove: Z.last, arrow: Z.arrow, interactive: !Z.busy })}</div>
  <div class="phrasezone"><p class="explore-note">${esc(Z.note)}</p></div>
  </div>
  <div class="actionbar">
    <button class="iconbtn" data-action="explore-undo" aria-label="Volver atrás una jugada" ${Z.cur <= 0 || Z.busy ? 'disabled' : ''}>◀</button>
    <button class="iconbtn" data-action="explore-redo" aria-label="Adelante" ${Z.nodes[Z.cur].lastChild < 0 || Z.busy ? 'disabled' : ''}>▶</button>
    <button class="btn" data-action="explore-reset">↺ Inicial</button>
    <button class="btn" data-action="analysis-current" data-fen="${Z.game.fen()}">🔎 Análisis</button>
    <button class="btn primary" data-action="explore-back">Volver a la línea</button>
  </div>`, 'keep', true);
}
async function exploreMove(from: string, to: string) {
  if (!Z || Z.busy) return;
  const beforeFen = Z.game.fen();
  const mover = Z.game.turn();
  let mv: any;
  try { mv = new Chess(beforeFen).move({ from, to, promotion: 'q' }); } catch { return; }
  const existing = Z.nodes[Z.cur].children.find((i: number) => Z.nodes[i].san === mv.san);
  if (existing !== undefined) { exploreGo(existing); return; }
  const fromNode = Z.cur;
  Z.busy = true; Z.note = 'Valorando…'; Z.selected = null; renderExplore();
  try {
    const [best, after] = await Promise.all([
      engine.analyze(beforeFen, LESSON_NODES, 20),
      (() => { const g = new Chess(beforeFen); g.move(mv.san); return engine.analyze(g.fen(), LESSON_NODES, 20); })(),
    ]);
    if (!Z) return;
    const bestSan = new Chess(beforeFen).move({ from: best.bestmove.slice(0, 2), to: best.bestmove.slice(2, 4), promotion: best.bestmove[4] || 'q' }).san;
    const bestEval = studentCp(best.scoreCp, best.mate, mover, Z.color);
    const g2 = new Chess(beforeFen); g2.move(mv.san);
    const myEval = studentCp(after.scoreCp, after.mate, g2.turn(), Z.color);
    const moverSign = mover === Z.color ? 1 : -1;
    const loss = moverSign * (bestEval.cp - myEval.cp);
    const q = mv.san === bestSan ? 'la mejor' : qualityOf(Math.max(0, loss));
    const reply = after.bestmove ? new Chess(g2.fen()).move({ from: after.bestmove.slice(0, 2), to: after.bestmove.slice(2, 4), promotion: after.bestmove[4] || 'q' }).san : '';
    const g3 = new Chess(beforeFen); g3.move(mv.san);
    const arrow = reply ? (() => { const r = new Chess(g3.fen()).move(reply); return { from: r.from, to: r.to }; })() : null;
    const note = explainMove(beforeFen, mv.san, {
      quality: q, lossCp: Math.max(0, Math.round(loss)),
      evalLabel: myEval.label, bestSan, bestLabel: bestEval.label, replySan: reply,
    });
    Z.nodes.push(exploreNode(g3.fen(), { from: mv.from, to: mv.to }, note, arrow, fromNode, mv.san));
    Z.nodes[fromNode].children.push(Z.nodes.length - 1);
    Z.busy = false; exploreGo(Z.nodes.length - 1); queueAnim(mv); renderExplore(); return;
  } catch {
    if (!Z) return;
    const g3 = new Chess(beforeFen); g3.move(mv.san);
    const note = explainMove(beforeFen, mv.san) + ' Motor no disponible para valorarla.';
    Z.nodes.push(exploreNode(g3.fen(), { from: mv.from, to: mv.to }, note, null, fromNode, mv.san));
    Z.nodes[fromNode].children.push(Z.nodes.length - 1);
    Z.busy = false; exploreGo(Z.nodes.length - 1); queueAnim(mv); renderExplore(); return;
  }
}

/* ---------- PUZZLES ---------- */
let P: any = null; let puzzleTheme = 'all';
let puzzleBank: any[] | null = null; let puzzleBankPromise: Promise<any[]> | null = null;
/* El banco se guarda en crudo (tuplas ligeras): convertir los 10.000
   puzzles con chess.js al entrar colgaba la app varios segundos. Solo se
   convierte el puzzle que se abre, una vez, y queda cacheado en el objeto. */
function loadPuzzleBank(): Promise<any[]> {
  if (puzzleBank) return Promise.resolve(puzzleBank);
  if (puzzleBankPromise) return puzzleBankPromise;
  puzzleBankPromise = (async () => {
    try {
      const r = await fetch('./puzzles.json');
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      puzzleBank = j.puzzles.map(([id, fen, moves, rating, theme]: any[]) =>
        ({ id, title: theme, rating, theme, rawFen: fen, rawMoves: moves }));
    } catch { puzzleBank = D.puzzles; }
    return puzzleBank!;
  })();
  return puzzleBankPromise;
}
function hydratePuzzle(p: any) {
  if (!p || p.solution) return p;
  const g = new Chess(p.rawFen); const uci = p.rawMoves.split(' ');
  const rival = g.move({ from: uci[0].slice(0,2), to: uci[0].slice(2,4), promotion: uci[0][4] || 'q' });
  const solution: string[] = [];
  for (const u of uci.slice(1)) solution.push(g.move({ from: u.slice(0,2), to: u.slice(2,4), promotion: u[4] || 'q' }).san);
  const g2 = new Chess(p.rawFen); g2.move(rival.san);
  p.fen = g2.fen(); p.solution = solution;
  p.idea = `Tema: ${p.theme}. Solución única de la base abierta de Lichess.`;
  return p;
}
function puzzlePool() { return puzzleBank ?? D.puzzles; }
function viewPuzzles() {
  const failed = Object.values(progress.srs).filter((r:any)=>r.key.startsWith('puzzle:') && r.lapses>0).length;
  const chips = (pool: any[]) => ['all', ...new Set(pool.map((p: any) => p.theme))]
    .map(t => `<button class="chip ${puzzleTheme === t ? 'on' : ''}" data-action="ptheme" data-v="${t}">${t === 'all' ? 'Todos' : t}</button>`).join('');
  render(`${header('Puzzles', `Tu rating: ${progress.stats.puzzleRating} · resueltos ${progress.stats.puzzlesSolved}/${progress.stats.puzzlesTried}`)}
  <div class="row"><button class="btn primary" data-action="puzzle-random">🎲 Puzzle aleatorio</button>
  ${failed?`<button class="btn" data-action="puzzle-failed">↻ Repetir fallados (${failed})</button>`:''}</div>
  <p class="small" id="puzzle-count">${puzzleBank ? `${puzzleBank.length.toLocaleString('es')} puzzles de Lichess (CC0), 1-3 jugadas, solución única.` : 'Cargando banco de puzzles…'}</p>
  <div class="row chips chips-scroll" id="puzzle-themes">${chips(puzzlePool())}</div>`);
  if (!puzzleBank) loadPuzzleBank().then(pool => {
    // Se rellena en el sitio, sin repintar la pantalla ni mover el scroll.
    const c = document.getElementById('puzzle-count');
    const th = document.getElementById('puzzle-themes');
    if (c) c.textContent = `${pool.length.toLocaleString('es')} puzzles de Lichess (CC0), 1-3 jugadas, solución única.`;
    if (th) th.innerHTML = chips(pool);
  });
}
let lastPuzzleId = '';
/* SRS de puzzles, dentro de Puzzles: los fallados reaparecen con mucha
   más frecuencia (vencidos primero, más peso cuantos más fallos), los
   nuevos salen con normalidad cerca de su rating y los ya dominados
   casi no se repiten. Nunca se mezcla con la sesión de aperturas. */
function pickPuzzle(cands: any[], failedOnly: boolean) {
  const now = Date.now();
  const rec = (p: any) => progress.srs['puzzle:' + p.id];
  let list = cands.filter((p: any) => p.id !== lastPuzzleId);
  if (!list.length) list = cands;
  if (failedOnly) {
    const f = list.filter((p: any) => (rec(p)?.lapses ?? 0) > 0);
    if (f.length) list = f;
  }
  const weight = (p: any) => {
    const r = rec(p);
    const near = Math.abs(p.rating - progress.stats.puzzleRating) <= 350 ? 2 : 1;
    if (!r) return 10 * near;                                   // nuevo
    if (r.lapses > 0 && r.due <= now) return 120 + r.lapses * 30; // fallado y vencido: primero
    if (r.lapses > 0) return 30;                                // fallado, aún no vencido
    if (r.due <= now) return 15;                                // resuelto, toca repaso
    return 1;                                                   // dominado: casi nunca
  };
  let total = 0; const ws = list.map((p: any) => { const w = weight(p); total += w; return w; });
  let x = Math.random() * total;
  for (let i = 0; i < list.length; i++) { x -= ws[i]; if (x <= 0) return list[i]; }
  return list[list.length - 1];
}
async function startRandomPuzzle(failedOnly=false) {
  const pool = await loadPuzzleBank();
  const cands = pool.filter((p:any)=>puzzleTheme==='all'||p.theme===puzzleTheme);
  const p = pickPuzzle(cands.length ? cands : pool, failedOnly);
  if (p) startPuzzle(p.id);
}
function startPuzzle(id: string) {
  const p = hydratePuzzle(puzzlePool().find((x: any) => x.id === id) ?? D.puzzles.find((x:any)=>x.id===id));
  if (!p) { loadPuzzleBank().then(()=>startPuzzle(id)); return; }
  lastPuzzleId = p.id;
  P = { p, game: new Chess(p.fen), step: 0, selected: null, feedback: '', arrow: null, tried: false, last: null, failed: false, showSolution: false };
  view = { name: 'puzzle' }; renderPuzzle();
}
function renderPuzzle() {
  if (!P) return;
  const color = P.game.turn();
  const targets = P.selected ? P.game.moves({ square: P.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Puzzle', `${P.p.title} · ${P.p.rating} · ${P.p.theme}`)}
  <button class="btn ghost" data-action="tab" data-tab="puzzles">← Puzzles</button>
  <div class="boardwrap lesson-board" id="board">${boardHTML(P.game.fen(), { orientation: P.p.fen.includes(' w ') ? 'w' : 'b', selected: P.selected, targets, arrow: P.arrow, lastMove: P.last, interactive: !P.feedback && P.step < P.p.solution.length })}</div>
  ${P.feedback ? `<div class="phrasezone"><div class="feedback">${P.feedback}</div></div>`
    : `<p class="turn">Juegan ${color === 'w' ? 'blancas' : 'negras'}: encuentra la mejor jugada</p>`}
  <div class="actionbar">${P.feedback
    ? `<button class="btn primary" data-action="puzzle-random">🎲 Siguiente puzzle</button>${P.failed && !P.showSolution ? '<button class="btn" data-action="puzzle-full-solution">Ver solución completa</button>' : ''}<button class="btn" data-action="analysis-current" data-fen="${P.game.fen()}">🔎 Analizar posición</button>`
    : `<button class="btn" data-action="puzzle-hint">💡 Pista</button><button class="btn" data-action="puzzle-solution">Ver solución</button>`}</div>`, 'keep', true);
  if (!P.feedback) persistResume(); else clearResume();
}
function puzzleMove(from: string, to: string) {
  if (!P || P.feedback) return;
  const probe = new Chess(P.game.fen());
  let mv: any; try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  const expected = P.p.solution[P.step];
  const accepted = [expected, ...(P.step === 0 ? (P.p.accept ?? []) : [])];
  if (!P.tried) { P.tried = true; progress.stats.puzzlesTried++; }
  if (accepted.includes(mv.san) || probe.isCheckmate()) {
    P.game.move(mv.san); P.last = { from: mv.from, to: mv.to }; queueAnim(mv); P.selected = null; P.step++;
    if (P.step >= P.p.solution.length || P.game.isCheckmate()) {
      progress.stats.puzzlesSolved++;
      progress.stats.puzzleRating += Math.max(4, Math.round((P.p.rating - progress.stats.puzzleRating) / 25) + 8);
      markToday(); srsAnswer('puzzle:'+P.p.id, P.p.fen, P.p.solution[0], 'Puzzle '+P.p.theme, true); save();
      P.feedback = `<p>✅ Resuelto. <b>Idea:</b> ${esc(P.p.idea)}</p>`;
    } else {
      const reply = P.p.solution[P.step];
      setTimeout(() => { if (!P) return; const rm = P.game.move(reply); P.last = { from: rm.from, to: rm.to }; queueAnim(rm); P.step++; renderPuzzle(); }, 600);
    }
  } else {
    progress.stats.puzzleRating = Math.max(400, progress.stats.puzzleRating - 8); srsAnswer('puzzle:'+P.p.id, P.p.fen, P.p.solution[0], 'Puzzle '+P.p.theme, false, mv.san); save();
    P.failed = true;
    // Al fallar: el movimiento correcto, claro bajo el tablero. Si la
    // solución tiene varios, el primero; la completa, con su botón.
    P.feedback = P.step === 0
      ? `<p>❌ ${esc(mv.san)} no es. El primer movimiento correcto era <b>${esc(P.p.solution[0])}</b>.</p><p>🧠 <b>Idea:</b> ${esc(P.p.idea)}</p>`
      : `<p>❌ ${esc(mv.san)} no es. La jugada correcta aquí era <b>${esc(expected)}</b> (la solución empezaba con <b>${esc(P.p.solution[0])}</b>).</p><p>🧠 <b>Idea:</b> ${esc(P.p.idea)}</p>`;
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
  <button class="btn" data-action="endgame-hint">💡 Mejor jugada</button>
  ${status ? `<button class="btn primary" data-action="analysis-current" data-fen="${E.game.fen()}">🔎 Analizar posición final</button>` : ''}</div>
  <p class="small center">Motor: ${ENGINE_INFO}. En finales defiende con nivel reducido para que sea jugable.</p>`);
  if (!status) persistResume(); else clearResume();
}
async function maybeEngineMove() {
  if (!E || E.game.turn() === E.e.color || E.game.isGameOver()) return;
  E.thinking = true;
  try {
    const a = await engine.analyze(E.game.fen(), 40000, 12);
    if (!E) return;
    const mv = E.game.move({ from: a.bestmove.slice(0, 2), to: a.bestmove.slice(2, 4), promotion: a.bestmove[4] || 'q' });
    E.last = { from: mv.from, to: mv.to }; queueAnim(mv);
  } catch { /* motor no disponible */ }
  E.thinking = false; markToday(); renderEndgame();
}

/* ---------- ANÁLISIS LIBRE ---------- */
let A: any = null;
function startAnalysis(fen?: string) {
  engine.cancel();
  A = { game: new Chess(fen), selected: null, arrow: null, orientation: 'w', last: null,
        lines: [], depth: 0, nodes: 0, running: false, token: 0, error: '' };
  view = { name: 'analysis' }; renderAnalysis();
  if (progress.settings.engineAuto) runEngine();
}
function evalWhite(line: any, turn: string) {
  // Evaluación siempre desde blancas para la barra.
  if (line.mate !== null) return { mate: turn === 'w' ? line.mate : -line.mate, cp: null as number | null };
  return { mate: null as number | null, cp: turn === 'w' ? line.scoreCp : -line.scoreCp };
}
function evalLabel(line: any, turn: string) {
  const e = evalWhite(line, turn);
  if (e.mate !== null) return (e.mate > 0 ? '#' : '-#') + Math.abs(e.mate);
  const v = (e.cp ?? 0) / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}
function pvSans(fen: string, pv: string[], max = 10) {
  const g = new Chess(fen); const out: string[] = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }).san); } catch { break; }
  }
  return out;
}
function analysisLinesHTML() {
  if (!A) return '';
  if (A.error) return `<p>❌ ${esc(A.error)}</p>`;
  if (!A.lines.length) return `<p class="small">${A.running ? 'Stockfish calculando las 5 mejores líneas (MultiPV)…' : 'Motor apagado. Enciéndelo o pulsa Analizar.'}</p>`;
  const turn = A.game.turn();
  return A.lines.map((l: any, i: number) => {
    const sans = pvSans(A.game.fen(), l.pv, 10);
    return `<div class="pvline ${i === 0 ? 'best' : ''}"><b class="eval">${evalLabel(l, turn)}</b>
      <span><b>${esc(sans[0] ?? '')}</b> <span class="small">${esc(sans.slice(1).join(' '))}</span></span></div>`;
  }).join('') + `<p class="small">Profundidad ${A.depth} · ${(A.nodes || progress.settings.engineNodes).toLocaleString('es-ES')} nodos · MultiPV ${A.lines.length}${A.running ? ' · calculando…' : ''} · misma posición y configuración = mismo resultado.</p>`;
}
function evalBarHTML() {
  const top = A?.lines?.[0];
  let whitePct = 50, label = '0.00';
  if (top) {
    const e = evalWhite(top, A.game.turn());
    label = evalLabel(top, A.game.turn());
    whitePct = e.mate !== null ? (e.mate > 0 ? 100 : 0)
      : Math.round(100 / (1 + Math.exp(-(e.cp ?? 0) / 350)));
  }
  const flip = A.orientation === 'b';
  return `<div class="evalbar" title="Ventaja: ${label} (blancas)"><div class="evalwhite" style="height:${whitePct}%;${flip ? 'top:0;bottom:auto' : ''}"></div><span>${label}</span></div>`;
}
function renderAnalysis() {
  if (!A) return;
  const targets = A.selected ? A.game.moves({ square: A.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Análisis', ENGINE_INFO)}
  <button class="btn ghost" data-action="tab" data-tab="hoy">← Hoy</button>
  <div class="analysiswrap">${evalBarHTML()}
    <div class="boardwrap" id="board">${boardHTML(A.game.fen(), { orientation: A.orientation, selected: A.selected, targets, arrow: A.arrow, lastMove: A.last, interactive: true })}</div>
  </div>
  <div class="card" id="engine-lines">${analysisLinesHTML()}</div>
  <div class="row">
    <button class="btn ${progress.settings.engineAuto ? 'primary' : ''}" data-action="engine-toggle">${progress.settings.engineAuto ? '🟢 Motor automático' : '⚪ Motor apagado'}</button>
    <button class="btn" data-action="analyze">🔎 Analizar ahora</button>
    ${[300000, 600000, 1200000].map(n => `<button class="chip ${progress.settings.engineNodes === n ? 'on' : ''}" data-action="engine-nodes" data-n="${n}">${n / 1000}k nodos</button>`).join('')}
  </div>
  <div class="row">
    <button class="btn" data-action="undo">↩ Deshacer</button>
    <button class="btn" data-action="flip">⇅ Girar</button>
    <button class="btn" data-action="analysis">↺ Inicial</button>
  </div>
  <p class="small mono">${esc(A.game.pgn() || 'Sin jugadas todavía')} · ${esc(A.game.fen())}</p>
  <p class="small">El motor recalcula solo en cada jugada si está encendido, con 5 líneas ordenadas de mejor a peor. Cancela el cálculo anterior al mover.</p>`);
}
async function runEngine() {
  if (!A) return;
  const token = ++A.token;
  const fen = A.game.fen();
  A.running = true; A.error = '';
  const paint = () => {
    const el = document.getElementById('engine-lines');
    if (el && A && token === A.token) el.innerHTML = analysisLinesHTML();
    const bar = document.querySelector('.evalbar');
    if (bar && A && token === A.token) bar.outerHTML = evalBarHTML();
  };
  paint();
  try {
    const r = await engine.analyze(fen, progress.settings.engineNodes, 20, 5, (lines, depth) => {
      if (!A || token !== A.token) return;
      A.lines = lines; A.depth = depth;
      const top = lines[0];
      if (top?.pv?.length) A.arrow = { from: top.pv[0].slice(0, 2), to: top.pv[0].slice(2, 4) };
      paint();
    });
    if (!A || token !== A.token) return;
    A.lines = r.lines; A.depth = r.depth; A.nodes = r.nodes; A.running = false;
    if (r.bestmove) A.arrow = { from: r.bestmove.slice(0, 2), to: r.bestmove.slice(2, 4) };
    renderAnalysis();
  } catch {
    if (!A || token !== A.token) return;
    A.running = false; A.error = 'El motor no pudo cargar. Revisa la conexión la primera vez (luego funciona offline).';
    paint();
  }
}
function afterAnalysisMove() {
  engine.cancel();
  A.arrow = null; A.lines = []; A.depth = 0; A.nodes = 0;
  renderAnalysis();
  if (progress.settings.engineAuto) runEngine();
}

/* ---------- LICHESS ---------- */
let lichessBusy = false, lichessMsg = '', lichessPct = 0, lichessAbort: AbortController | null = null, engineSampleMsg = '', engineSampleCancel = false;
function catalogMatch(name: string, color: string) {
  const n = name.toLowerCase();
  return D.catalog.find((c: any) => c.color === color && c.name.toLowerCase().split(' ').some((w: string) => w.length > 4 && n.includes(w)));
}
function speedChipsHTML() {
  const on = progress.settings.lichessSpeeds ?? LICHESS_SPEEDS;
  return `<div class="row chips" aria-label="Ritmos">${LICHESS_SPEEDS.map(sp =>
    `<button class="chip ${on.includes(sp) ? 'on' : ''}" data-action="lichess-speed" data-v="${sp}">${SPEED_LABEL[sp]}</button>`).join('')}</div>`;
}
function bySpeedLine(bySpeed: any) {
  const parts = LICHESS_SPEEDS.filter(sp => bySpeed?.[sp])
    .map(sp => `${SPEED_LABEL[sp]} ${bySpeed[sp].games} · ${bySpeed[sp].scorePct}%`);
  return parts.length ? `<p class="small">${parts.join(' &nbsp;·&nbsp; ')}</p>` : '';
}
function lichessHTML() {
  const a: LichessAnalysis | null = loadAnalysis();
  let results = '';
  if (a) {
    const playedNames = new Set(a.openings.map(o => o.name.toLowerCase()));
    const fresh = D.catalog.filter((c: any) => ![...playedNames].some(n => c.name.toLowerCase().split(' ').some((w: string) => w.length > 4 && n.includes(w))));
    const freshW = fresh.filter((c: any) => c.color === 'w').slice(0, 4);
    const freshB = fresh.filter((c: any) => c.color === 'b').slice(0, 4);
    const table = (rows: any[]) => `<div class="tablewrap"><table class="stats"><tr><th>Apertura</th><th class="num">Partidas</th><th class="num">+ = −</th><th class="num">Puntos</th></tr>
      ${rows.map(o => { const c = catalogMatch(o.name, o.color); return `<tr><td>${o.color === 'w' ? '⚪' : '⚫'} ${esc(o.name)} <span class="small">${esc(o.eco)}</span>${c?.course ? ` <button class="chip" data-action="course" data-id="${c.course}">Entrenar</button>` : ''}</td>
      <td class="num">${o.games}${o.pctOfColor !== undefined ? ` <span class="small">(${o.pctOfColor}%)</span>` : ''}${o.bySpeed ? `<br><span class="small">${LICHESS_SPEEDS.filter(sp => o.bySpeed[sp]).map(sp => `${SPEED_LABEL[sp]} ${o.bySpeed[sp].games}`).join(' · ')}</span>` : ''}</td><td class="num">${o.wins} ${o.draws} ${o.losses}</td><td class="num"><b>${o.scorePct}%</b></td></tr>`; }).join('')}</table></div>`;
    const best = [...a.openings].filter(o => o.games >= 5).sort((x, y) => y.scorePct - x.scorePct)[0];
    const worstO = a.improve[0];
    results = `
    <section class="summary">
      <h4>🧭 Resumen en claro</h4>
      <p>De <b>${esc(a.user)}</b> he analizado <b>${a.total} partidas</b> (importadas el ${new Date(a.importedAt).toLocaleDateString('es-ES')}).</p>
      <div class="grid2">
        <div class="card stat"><b>${a.byColor.w.scorePct}%</b><span>con blancas · ${a.byColor.w.games} partidas</span></div>
        <div class="card stat"><b>${a.byColor.b.scorePct}%</b><span>con negras · ${a.byColor.b.games} partidas</span></div>
      </div>
      ${bySpeedLine(a.bySpeed)}
      ${best ? `<p>✅ <b>Lo que mejor te va:</b> ${esc(best.name)} (${best.scorePct}% en ${best.games} partidas).</p>` : ''}
      ${worstO ? `<p>📉 <b>Lo primero a mejorar:</b> ${esc(worstO.name)} (${worstO.scorePct}% en ${worstO.games} partidas). Es donde más puntos se te escapan.</p>` : ''}
      ${a.deviations.length ? `<p>🧭 <b>Desvíos de tus líneas:</b> en ${a.deviations.reduce((n, d) => n + d.count, 0)} partidas te saliste de lo entrenado. Abajo tienes el detalle jugada a jugada.</p>` : ''}
      <p>🌱 <b>Para ampliar repertorio:</b> con blancas, ${freshW.map((c: any) => esc(c.name)).join(', ') || '—'}; con negras, ${freshB.map((c: any) => esc(c.name)).join(', ') || '—'}.</p>
      <p class="small"><b>Plan:</b> primero repasa guiado lo que ya juegas y peor rinde, practícalo de memoria y deja que el repaso espaciado fije tus fallos. Después añade una apertura nueva por color y guárdala en ⭐ Mis aperturas.</p>
    </section>
    <details open><summary>📉 A mejorar (juegas mucho y rindes peor)</summary>
      ${a.improve.length ? table(a.improve) : '<p class="small">Sin aperturas con 5+ partidas todavía.</p>'}</details>
    <details><summary>♟ Todas tus aperturas más jugadas</summary>${table(a.openings.slice(0, 10))}</details>
    ${a.deviations.length ? `<details><summary>🧭 Dónde te sales de las líneas entrenadas</summary><div class="list">${a.deviations.map(d =>
      `<div class="card"><b>${esc(d.course)}</b> · ${esc(d.line)}<span class="small"> — en la jugada ${Math.floor(d.ply / 2) + 1} jugaste <b>${esc(d.played)}</b> en vez de <b>${esc(d.expected)}</b> (${d.count} vez/veces)</span></div>`).join('')}</div></details>` : ''}
    <div class="row"><button class="btn" data-action="lichess-engine">🔎 Revisar errores de apertura con Stockfish (muestra)</button>
    <button class="btn ghost" data-action="lichess-clear">Borrar datos importados</button></div>
    ${engineSampleMsg ? `<div class="feedback">${engineSampleMsg}</div>` : ''}`;
  }
  return `<div class="card">
    <p class="small">Importa tus partidas públicas de Lichess <b>desde aquí, tú mismo</b>: sin contraseña, solo tu usuario. Se descargan <b>todas</b> tus partidas rated de los ritmos marcados y se analizan en este dispositivo. Si ya importaste, solo baja las nuevas.</p>
    ${speedChipsHTML()}
    <label class="small">Tu usuario de Lichess
      <input class="search" id="lichess-user" value="${esc(progress.lichessUser)}" placeholder="usuario" autocomplete="off"></label>
    <div class="row"><button class="btn primary" data-action="lichess-import" ${lichessBusy ? 'disabled' : ''}>⬇ Importar todas y analizar</button>
    ${lichessBusy ? '<button class="btn" data-action="lichess-cancel">Cancelar</button>' : ''}</div>
    ${lichessBusy ? `<div class="progressbar"><i style="width:${lichessPct}%"></i></div>` : ''}
    ${lichessMsg ? `<p class="small" id="lichess-msg">${esc(lichessMsg)}</p>` : ''}
    ${results}
  </div>`;
}


function repertoireHTML() {
  const r = repertoire as any;
  const row = (x:any) => `<div class="row between rep-row"><span>${x.color==='w'?'⚪':'⚫'} ${esc(x.label)} <span class="small">${x.games} partidas${x.scorePct!=null?` · ${x.scorePct}%`:''}</span></span>
    <button class="btn" data-action="course" data-id="${x.courseId}">Entrenar</button></div>`;
  return `<p class="small center">Lichess ${esc(r.user)} · ${r.games} partidas analizadas</p>
  <div class="card"><p class="small"><b>A pulir</b> — donde más pierdes:</p>${r.improve.map(row).join('')}
  <p class="small"><b>Te va bien</b> — mantener:</p>${r.keep.map(row).join('')}
  <p class="small"><b>Nuevas</b> — apenas las juegas:</p>${r.new.map(row).join('')}</div>`;
}

/* ---------- MÁS: índice + una pantalla por zona ---------- */
let masSection = '';
function viewMas(section = '') {
  masSection = section;
  view = { name: section ? 'mas' : 'tab' }; tab = 'mas';
  const s = progress.stats;
  const acc = s.correct + s.wrong ? Math.round(100 * s.correct / (s.correct + s.wrong)) : null;
  const worst = Object.values(progress.srs).filter((r: any) => !r.key.startsWith('puzzle:')).sort((a: any, b: any) => b.lapses - a.lapses).slice(0, 8);
  const back = `<button class="btn ghost" data-action="mas-back">← Más</button>`;
  if (!section) {
    const entries: [string, string, string][] = [
      ['estadisticas', '📊 Estadísticas', `Racha ${streak()} · ${s.linesDone.length} líneas · rating puzzles ${s.puzzleRating}`],
      ['fallos', '🎯 Donde más fallas', worst.length ? `${worst.length} posiciones con más errores` : 'Aún sin errores registrados'],
      ['repertorio', '♟ Tu repertorio', 'A pulir, mantener y nuevas, desde tus partidas'],
      ['lichess', '⬇ Lichess', progress.lichessUser ? `Usuario ${esc(progress.lichessUser)} · importar y analizar` : 'Importar tus partidas y analizarlas'],
      ['datos', '💾 Tus datos', 'Exportar o importar tu progreso'],
      ['acerca', 'ℹ️ Acerca de', 'Versión, motor y licencias'],
    ];
    render(`${header('Más', 'Estadísticas, datos y Lichess')}
    <div class="list">${entries.map(([id, label, sub]) =>
      `<button class="card link menu-entry" data-action="mas-open" data-section="${id}"><span class="menu-label">${label}</span><span>${sub}</span><span class="menu-arrow">›</span></button>`).join('')}</div>`);
    return;
  }
  if (section === 'estadisticas') {
    render(`${header('Estadísticas', '')}${back}
    <section class="grid2">
      <div class="card stat"><b>${streak()}</b><span>racha (días)</span></div>
      <div class="card stat"><b>${acc === null ? '—' : acc + '%'}</b><span>precisión cursos</span></div>
      <div class="card stat"><b>${s.linesDone.length}</b><span>líneas completadas</span></div>
      <div class="card stat"><b>${s.puzzleRating}</b><span>rating puzzles</span></div>
    </section>`);
  } else if (section === 'fallos') {
    render(`${header('Donde más fallas', 'Posiciones con más errores')}${back}
    ${worst.length ? `<div class="list">${worst.map((r: any) => `<div class="card"><b>${esc(r.label)}</b><span class="small"> · fallada ${r.lapses} vez/veces · jugada correcta ${esc(r.expected)}${r.lastError ? ` · tu error típico ${esc(r.lastError)}` : ''}</span></div>`).join('')}</div>`
      : '<p class="small">Aún no hay errores registrados. Entrena una línea y aparecerán aquí.</p>'}`);
  } else if (section === 'repertorio') {
    render(`${header('Tu repertorio', '')}${back}${repertoireHTML()}`);
  } else if (section === 'lichess') {
    render(`${header('Lichess', 'Tus partidas (opcional)')}${back}${lichessHTML()}`);
  } else if (section === 'datos') {
    render(`${header('Tus datos', '')}${back}
    <div class="card">
      <p class="small">El progreso vive solo en este dispositivo. Exporta una copia para cambiar de móvil o por seguridad.</p>
      <div class="row">
        <button class="btn" data-action="export">⬇ Exportar progreso</button>
        <label class="btn file">⬆ Importar<input type="file" id="import-file" accept="application/json" hidden></label>
      </div>
      <p class="small" id="data-msg"></p>
    </div>`);
    const file = document.getElementById('import-file') as HTMLInputElement;
    file.addEventListener('change', async () => {
      const f = file.files?.[0]; if (!f) return;
      const ok = importProgress(await f.text());
      (document.getElementById('data-msg')!).textContent = ok ? '✅ Progreso importado.' : '❌ Archivo no válido.';
      if (ok) setTimeout(() => viewMas('datos'), 800);
    });
  } else {
    render(`${header('Acerca de', '')}${back}
    <div class="card small">
      <p><b>Chess Cross</b> v1.8.1 · PWA instalable y offline.</p>
      <p>Motor: ${ENGINE_INFO}. Stockfish es software libre GPL-3.0; el texto de la licencia va en <span class="mono">engine/GPL-3.0.txt</span> y el código fuente está en github.com/nmrugg/stockfish.js y github.com/official-stockfish/Stockfish.</p>
      <p>Reglas: chess.js (BSD-2-Clause). Piezas: conjunto cburnett de Colin M.L. Burnett (SVG de Lichess), usado bajo licencia BSD. Tablero, cursos y explicaciones: propios. Sin marca ni contenidos de Lotus Chess.</p>
    </div>`);
  }
}

/* ---------- SESIÓN GUIADA ----------
   Una sesión es de UNA apertura: aprender una línea nueva o seguir donde
   iba en sus aperturas/repertorio primero; después, repasos solo de
   posiciones ya aprendidas de esa apertura; y en sesiones largas, test
   mezclado solo dentro de esa apertura. Nada de posiciones sueltas que
   no conoce, nada de puzzles (van aparte, en Puzzles) ni de finales.
   El test general mezclado de Hoy es una opción aparte, no la sesión. */
function sessionFocusCourseIds(): string[] {
  const ids: string[] = [];
  const add = (id?: string) => { if (id && courseById(id) && !ids.includes(id)) ids.push(id); };
  for (const id of progress.myOpenings) add(D.catalog.find((c: any) => c.id === id)?.course ?? id);
  const rep = repertoire as any;
  for (const x of [...(rep.improve ?? []), ...(rep.keep ?? []), ...(rep.new ?? [])]) add(x.courseId);
  for (const c of D.courses) if (courseLines(c).some((l: any) => lineState(l.id).stage !== 'nueva')) add(c.id);
  for (const c of D.courses) add(c.id);
  return ids;
}
function startSession(minutes: number) {
  const focus = sessionFocusCourseIds();
  // Línea a aprender/continuar: primero una empezada (guiada/práctica) de
  // sus aperturas; si no, la primera línea nueva en orden de repertorio.
  let pick: { course: any; line: any } | null = null;
  for (const pass of ['continue', 'new'] as const) {
    for (const id of focus) {
      const course = courseById(id);
      const line = courseLines(course).find((l: any) => pass === 'continue'
        ? ['guiada', 'practica'].includes(lineState(l.id).stage)
        : lineState(l.id).stage === 'nueva');
      if (line) { pick = { course, line }; break; }
    }
    if (pick) break;
  }
  if (!pick) { const course = courseById(focus[0]); pick = { course, line: courseLines(course)[0] }; }
  const { course, line } = pick;
  const queue: any[] = [{ type: 'line', courseId: course.id, lineId: line.id }];
  // Repasos vencidos solo de esa apertura y de líneas ya aprendidas.
  const learned = new Set(courseLines(course).filter((l: any) => lineState(l.id).stage !== 'nueva').map((l: any) => l.id));
  const due = openingDueReviews().filter(r => {
    const [cid, lid] = r.key.split(':');
    return cid === course.id && learned.has(lid);
  });
  queue.push(...due.slice(0, minutes === 5 ? 4 : minutes === 10 ? 8 : 14)
    .map(rec => ({ type: 'review', rec })));
  // Test mezclado solo dentro de esta apertura, con líneas aprendidas.
  if (minutes >= 10 && learned.size >= 1)
    queue.push({ type: 'mixed', courseId: course.id, limit: minutes === 10 ? 10 : 20 });
  runQueueItem(queue.shift(), queue, minutes);
}
function runQueueItem(item: any, queue: any[], minutes?: number) {
  if (!item) { view = { name: 'tab' }; tab = 'hoy'; viewHoy(); return; }
  if (item.type === 'review') startReview(item.rec, queue);
  else if (item.type === 'mixed') startMixedTest(item.courseId, item.limit ?? 10, true);
  else startLine(item.courseId, item.lineId, queue, minutes);
}

/* ---------- EVENTOS ---------- */
app.addEventListener('click', async (e) => {
  const sqEl = (e.target as HTMLElement).closest('[data-square]') as HTMLElement | null;
  if (sqEl) { handleSquare(sqEl.dataset.square!); return; }
  const el = (e.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
  if (!el) return;
  const a = el.dataset.action!;
  if (a === 'tab') { scrollByKey[viewKey()] = window.scrollY; tab = el.dataset.tab!; view = { name: 'tab' }; T = R = P = E = A = B = X = Q = null; confirmExit = false; engine.cancel();
    ({ hoy: viewHoy, aperturas: viewAperturas, puzzles: viewPuzzles, finales: viewFinales, mas: viewMas } as any)[tab]();
    window.scrollTo(0, scrollByKey[viewKey()] ?? 0); }
  else if (a === 'my-toggle') { toggleMyOpening(el.dataset.id!);
    if (view.name === 'course') viewCourse(el.dataset.id!);
    else if (tab === 'aperturas' && view.name === 'tab') viewAperturas();
    else if (tab === 'hoy' && view.name === 'tab') viewHoy(); }
  else if (a === 'book-open') startBook(el.dataset.course!, el.dataset.line!);
  else if (a === 'book-prev' && B) bookGo(B.ply - 1);
  else if (a === 'book-next' && B) bookGo(B.ply + 1);
  else if (a === 'alt-accept' && T?.pendingAlt) {
    const alt = T!.pendingAlt; T.pendingAlt = null;
    T.line = { ...T.line, moves: [...T.line.moves.slice(0, T.ply), alt.san, ...alt.continuation],
               alternatives: {}, title: T.line.title + ' · vía ' + alt.san };
    const mv = T.game.move(alt.san); T.last = { from: mv.from, to: mv.to }; queueAnim(mv); T.ply++; T.selected = null; T.arrow = null; T.guidedMsg = '';
    T.chunkEnds = chunkEnds(T.line, T.course.color);
    if (T.chunk >= T.chunkEnds.length) T.chunk = T.chunkEnds.length - 1;
    const plyNow = T.ply; T.hardPlies = T.hardPlies.filter(h => h < plyNow);
    if (T.phase === 'hard') { T.hardIndex++; if (T.hardIndex < T.hardPlies.length) setupHardPosition(); else if (T.mode === 'guided') startFinal(); else finishLine(); }
    else advanceOpponent(); }
  else if (a === 'alt-decline' && T) {
    T.pendingAlt = null;
    if (T.phase === 'learn') {
      const exp = new Chess(T.game.fen()).move(T.line.moves[T.ply]);
      T.arrow = { from: exp.from, to: exp.to };
    }
    renderTrain(); }
  else if (a === 'mas-open') viewMas(el.dataset.section!);
  else if (a === 'mas-back') viewMas();
  else if (a === 'resume') doResume();
  else if (a === 'mastery') { masteryOpen = masteryOpen === el.dataset.key ? '' : el.dataset.key!;
    if (view.name === 'course') viewCourse(view.id); }
  else if (a === 'train-back') trainBack();
  else if (a === 'train-forward') trainForward();
  else if (a === 'train-live' && T) { T.viewPly = null; renderTrain(); }
  else if (a === 'explore') startExplore();
  else if (a === 'explore-undo' && Z && !Z.busy) exploreGo(Z.nodes[Z.cur].parent);
  else if (a === 'explore-redo' && Z && !Z.busy) exploreGo(Z.nodes[Z.cur].lastChild);
  else if (a === 'explore-reset' && Z) exploreGo(0);
  else if (a === 'explore-back') { const back = Z?.back; Z = null; if (back === 'train' && T) { view = { name: 'train' }; renderTrain(); } else { view = { name: 'tab' }; tab = 'aperturas'; viewAperturas(); } }
  else if (a === 'session') startSession(+el.dataset.min!);
  else if (a === 'mixed-test') { confirmExit = false; startMixedTest(el.dataset.course); }
  else if (a === 'mixed-again' && X) { confirmExit = false; startMixedTest(X.courseId ?? undefined, X.limit ?? 50, !!X.learnedOnly); }
  else if (a === 'namequiz-free') startNameQuiz('free', el.dataset.course);
  else if (a === 'namequiz-reverse') startNameQuiz('reverse', el.dataset.course);
  else if (a === 'namequiz-answer') quizAnswer(+el.dataset.i!);
  else if (a === 'namequiz-next') quizNext();
  else if (a === 'namequiz-back') quizBack();
  else if (a === 'namequiz-hint') quizHint();
  else if (a === 'namequiz-switch' && Q) startNameQuiz(Q.mode === 'free' ? 'reverse' : 'free', Q.scopeCourseId ?? undefined, { counters: Q.counters, round: Q.round });
  else if (a === 'mixed-next' && X && !X.busy) { X.index++; setupMixed(); }
  else if (a === 'mixed-hint' && X) { X.counters.duda++; const it = X.items[X.index]; const exp = new Chess(X.game.fen()).move(it.line.moves[it.ply]); X.arrow = { from: exp.from, to: exp.to }; renderMixed(); }
  else if (a === 'new-lines') { const course = courseById(el.dataset.course!); const nextLine = courseLines(course).find((l: any) => lineState(l.id).stage === 'nueva'); if (nextLine) startLine(course.id, nextLine.id, [], undefined, 'guided'); else startMixedTest(course.id); }
  else if (a === 'exit-ask') { confirmExit = true; if (view.name === 'train') renderTrain(); else if (view.name === 'book') renderBook(); else if (view.name === 'mixed') renderMixed(); else if (view.name === 'namequiz') renderNameQuiz(); }
  else if (a === 'exit-cancel') { confirmExit = false; if (view.name === 'train') renderTrain(); else if (view.name === 'book') renderBook(); else if (view.name === 'mixed') renderMixed(); else if (view.name === 'namequiz') renderNameQuiz(); }
  else if (a === 'exit-confirm') { confirmExit = false; const cid = T?.course.id ?? B?.course.id ?? X?.courseId ?? Q?.scopeCourseId ?? Q?.course.id; T = B = X = Q = null; engine.cancel(); if (cid) viewCourse(cid); else { view = { name: 'tab' }; tab = 'hoy'; viewHoy(); } }
  else if (a === 'catcolor') { catalogColor = el.dataset.v!; viewAperturas(); }
  else if (a === 'add-opening') { showCatalog = true; catalogColor = el.dataset.color!; viewAperturas();
    const catEl = document.getElementById('catalogo'); if (catEl && typeof catEl.scrollIntoView === 'function') catEl.scrollIntoView({ behavior: 'smooth' }); }
  else if (a === 'course-tab' && view.name === 'course') { courseTab = el.dataset.v!; viewCourse(view.id); }
  else if (a === 'analysis-current') startAnalysis(el.dataset.fen);
  else if (a === 'opening') {
    const c = D.catalog.find((x: any) => x.id === el.dataset.id);
    if (c.course) viewCourse(c.course);
    else render(`${header(c.name, `${c.eco} · ${c.level}`)}<button class="btn ghost" data-action="tab" data-tab="aperturas">← Aperturas</button>
      <div class="boardwrap">${boardHTML(fenAfter(c.moves), { orientation: c.color })}</div>
      <p class="intro">${esc(c.idea)}</p><p class="small">Curso jugable en la siguiente fase. De momento: Italiana y Caro-Kann completas.</p>`);
  }
  else if (a === 'course') viewCourse(el.dataset.id!);
  else if (a === 'train') startLine(el.dataset.course!, el.dataset.line!, [], undefined, el.dataset.mode as any);
  else if (a === 'retry' && T) { T.feedback = ''; T.arrow = null; renderTrain(); }
  else if (a === 'hint' && T) {
    T.counters.duda++;
    const exp = new Chess(T.game.fen()).move(T.line.moves[T.ply]);
    T.arrow = { from: exp.from, to: exp.to }; renderTrain();
  }
  else if (a === 'idea' && T) {
    T.counters.duda++;
    const note = noteFor(T.line, T.ply);
    T.feedback = `<p>${esc(briefText(T.line.id, T.ply) || note || T.line.goal)}</p>`;
    renderTrain();
  }
  else if (a === 'next-in-queue') { const n = (window as any).__next; runQueueItem(n, (window as any).__queue ?? []); }
  else if (a === 'review-next' && R) { const q = R.queue; R = null; runQueueItem(q.shift(), q); }
  else if (a === 'ptheme') { puzzleTheme = el.dataset.v!; viewPuzzles(); }
  else if (a === 'puzzle') startPuzzle(el.dataset.id!);
  else if (a === 'puzzle-random') startRandomPuzzle();
  else if (a === 'puzzle-failed') startRandomPuzzle(true);
  else if (a === 'puzzle-hint' && P) {
    const exp = new Chess(P.game.fen()).move(P.p.solution[P.step]);
    P.arrow = { from: exp.from, to: exp.to }; renderPuzzle();
  }
  else if (a === 'puzzle-solution' && P) {
    if (!P.tried) { P.tried = true; progress.stats.puzzlesTried++; }
    P.failed = true; P.showSolution = true;
    srsAnswer('puzzle:'+P.p.id, P.p.fen, P.p.solution[0], 'Puzzle '+P.p.theme, false); save();
    P.feedback = `<p>Solución: <b>${P.p.solution.join(' ')}</b></p><p>🧠 ${esc(P.p.idea)}</p>`; renderPuzzle();
  }
  else if (a === 'puzzle-full-solution' && P) {
    P.showSolution = true;
    P.feedback = `<p>Solución completa: <b>${P.p.solution.join(' ')}</b></p><p>🧠 ${esc(P.p.idea)}</p>`; renderPuzzle();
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
  else if (a === 'undo' && A) { const um = A.game.undo(); if (um) { A.last = { from: um.to, to: um.from }; queueAnim({ ...um, from: um.to, to: um.from }); } afterAnalysisMove(); }
  else if (a === 'flip' && A) { A.orientation = A.orientation === 'w' ? 'b' : 'w'; renderAnalysis(); }
  else if (a === 'engine-toggle' && A) { progress.settings.engineAuto = !progress.settings.engineAuto; save(); if (progress.settings.engineAuto) runEngine(); else { engine.cancel(); A.running = false; } renderAnalysis(); }
  else if (a === 'engine-nodes' && A) { progress.settings.engineNodes = +el.dataset.n!; save(); renderAnalysis(); if (progress.settings.engineAuto) runEngine(); }
  else if (a === 'analyze' && A) { engine.cancel(); runEngine(); }
  else if (a === 'lichess-speed') {
    const sp = el.dataset.v!;
    const cur = progress.settings.lichessSpeeds ?? [...LICHESS_SPEEDS];
    progress.settings.lichessSpeeds = cur.includes(sp)
      ? (cur.length > 1 ? cur.filter(x => x !== sp) : cur)
      : LICHESS_SPEEDS.filter(x => cur.includes(x) || x === sp);
    save(); viewMas('lichess');
  }
  else if (a === 'lichess-import') {
    const user = (document.getElementById('lichess-user') as HTMLInputElement).value.trim();
    progress.lichessUser = user; save();
    lichessBusy = true; lichessPct = 2; lichessMsg = 'Conectando con Lichess…'; viewMas('lichess');
    lichessAbort = new AbortController();
    try {
      const speeds = LICHESS_SPEEDS.filter(sp => (progress.settings.lichessSpeeds ?? LICHESS_SPEEDS).includes(sp));
      const r = await fetchAllLichessGames(user, (n, info) => {
        lichessPct = Math.min(95, 2 + Math.round(93 * n / Math.max(300, info.total || n)));
        lichessMsg = info.resumed ? `Actualizando… ${n} nuevas` : `Descargando todas tus partidas… ${n}`;
        const m = document.getElementById('lichess-msg'); if (m) m.textContent = lichessMsg;
        const bar = document.querySelector('.progressbar i') as HTMLElement | null; if (bar) bar.style.width = lichessPct + '%';
      }, lichessAbort.signal, speeds);
      const chosen = r.games.filter(g => speeds.includes(g.speed as LichessSpeed));
      lichessMsg = `Analizando ${chosen.length} partidas en tu dispositivo…`; viewMas('lichess');
      const analysis = analyzeGames(user, chosen, D.courses);
      saveAnalysis(analysis); markToday();
      const mb = (r.bytesApprox / 1048576).toFixed(1);
      lichessMsg = `✅ ${chosen.length} partidas importadas (${mb} MB en este dispositivo${r.trimmed ? `, guardadas ${r.stored} por espacio` : ''}).`;
    } catch (err: any) {
      lichessMsg = err?.name === 'AbortError'
        ? 'Importación cancelada. Lo descargado queda guardado y se reanuda donde iba.'
        : '❌ ' + (err?.message ?? 'No se pudo importar. Revisa tu conexión y el usuario.');
    }
    lichessBusy = false; lichessPct = 0; lichessAbort = null; viewMas('lichess');
  }
  else if (a === 'lichess-cancel') { lichessAbort?.abort(); }
  else if (a === 'lichess-clear') { void clearAllAsync(); engineSampleMsg = ''; lichessMsg = 'Datos importados borrados de este dispositivo.'; viewMas('lichess'); }
  else if (a === 'lichess-engine') {
    const a2 = loadAnalysis(); if (!a2 || !a2.games.length) { engineSampleMsg = 'Primero importa tus partidas.'; viewMas('lichess'); return; }
    engineSampleCancel = false;
    const positions = openingPositions(a2.games, 8);
    const findings: string[] = [];
    for (let i = 0; i < positions.length; i++) {
      if (engineSampleCancel) break;
      engineSampleMsg = `Stockfish revisando posición ${i + 1} de ${positions.length}… <button class="chip" data-action="lichess-engine-cancel">Cancelar</button>`;
      viewMas('lichess');
      try {
        const before = await engine.analyze(positions[i].fen, 30000, 16);
        const g = new Chess(positions[i].fen);
        const bestSan = g.move({ from: before.bestmove.slice(0, 2), to: before.bestmove.slice(2, 4), promotion: before.bestmove[4] || 'q' }).san;
        if (bestSan !== positions[i].played) {
          const g2 = new Chess(positions[i].fen); g2.move(positions[i].played);
          const after = await engine.analyze(g2.fen(), 30000, 16);
          const drop = before.scoreCp !== null && after.scoreCp !== null ? Math.round((before.scoreCp + after.scoreCp) / 10) / 10 : null;
          findings.push(`<p>En una partida jugaste <b>${esc(positions[i].played)}</b>; Stockfish prefiere <b>${esc(bestSan)}</b>${drop !== null && drop > 0.3 ? ` (pierdes unos ${drop} peones de evaluación)` : ''}.</p>`);
        } else findings.push(`<p>✅ <b>${esc(positions[i].played)}</b> coincide con la mejor jugada del motor.</p>`);
      } catch { findings.push('<p>No se pudo analizar una posición.</p>'); }
    }
    engineSampleMsg = `<p><b>Muestra de apertura revisada con Stockfish</b> (posición hacia la jugada 7 de tus partidas recientes):</p>` + findings.join('');
    viewMas('lichess');
  }
  else if (a === 'lichess-engine-cancel') { engineSampleCancel = true; }
  else if (a === 'export') {
    const blob = new Blob([exportProgress()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = 'chess-cross-progreso.json'; link.click();
    URL.revokeObjectURL(url);
  }
});

function handleSquare(sq: string) {
  const ctx = view.name === 'explore' ? Z : view.name === 'namequiz' ? Q : view.name === 'mixed' ? X : view.name === 'train' ? T : view.name === 'review' ? R : view.name === 'puzzle' ? P : view.name === 'endgame' ? E : view.name === 'analysis' ? A : null;
  if (!ctx) return;
  const game: Chess = ctx.game;
  if (ctx.selected && ctx.selected !== sq) {
    const from = ctx.selected;
    const legal = game.moves({ square: from as never, verbose: true }).some((m: any) => m.to === sq);
    if (legal) {
      ctx.selected = null;
      if (view.name === 'explore') exploreMove(from, sq);
      else if (view.name === 'namequiz') quizMove(from, sq);
      else if (view.name === 'mixed') mixedMove(from, sq);
      else if (view.name === 'train') trainMove(from, sq);
      else if (view.name === 'review') reviewMove(from, sq);
      else if (view.name === 'puzzle') puzzleMove(from, sq);
      else if (view.name === 'endgame') {
        if (E.thinking || game.turn() !== E.e.color) return;
        const mv = game.move({ from, to: sq, promotion: 'q' }); E.last = { from: mv.from, to: mv.to }; queueAnim(mv);
        renderEndgame(); maybeEngineMove();
      } else if (view.name === 'analysis') {
        const am = game.move({ from, to: sq, promotion: 'q' }); A.last = { from: am.from, to: am.to }; queueAnim(am); afterAnalysisMove();
      }
      return;
    }
  }
  const piece = game.get(sq as never);
  ctx.selected = piece && piece.color === game.turn() ? sq : null;
  ({ explore: renderExplore, namequiz: renderNameQuiz, mixed: renderMixed, train: renderTrain, review: renderReview, puzzle: renderPuzzle, endgame: renderEndgame, analysis: renderAnalysis } as any)[view.name]?.();
}

viewHoy();
// Precarga del banco de puzzles en reposo: al entrar en Puzzles ya está
// en memoria y la pantalla abre al instante.
const idle = (window as any).requestIdleCallback as ((cb: () => void, o?: any) => void) | undefined;
if (idle) idle(() => { loadPuzzleBank(); }, { timeout: 4000 });
else setTimeout(() => { loadPuzzleBank(); }, 1500);
