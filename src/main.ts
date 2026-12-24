import { Chess } from 'chess.js';
import data from './data.json';
import book from './book.json';
import { boardHTML, fenAfter, squareXY } from './board';
import { engine, ENGINE_INFO } from './engine';
import { progress, save, streak, dueReviews, srsAnswer, exportProgress, importProgress, markToday, lineState, setLineStage, toggleMyOpening } from './store';
import { fetchLichessGames, analyzeGames, saveAnalysis, loadAnalysis, clearAnalysis, openingPositions, LichessAnalysis } from './lichess';
import './style.css';

const D = data as any;
const app = document.getElementById('app')!;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
let tab = 'hoy';
let view: any = { name: 'tab' }; // {name:'course'|'train'|'review'|'puzzle'|'endgame'|'analysis'|'lichess', ...}

// Precarga y decodifica las 12 piezas una vez: al repintar el tablero tras
// cada jugada, el navegador reutiliza el bitmap y ninguna pieza parpadea.
for (const c of 'wb') for (const t of 'KQRBNP') { const i = new Image(); i.src = `./piece/${c}${t}.svg`; i.decode?.().catch(() => undefined); }

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => undefined);

function header(title: string, sub = '') {
  return `<header class="top"><div class="logo">♞</div><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="streak" title="Racha">🔥 ${streak()}</div></header>`;
}
function nav() {
  const items = [['hoy', '☀', 'Hoy'], ['aperturas', '♟', 'Aperturas'], ['puzzles', '🧩', 'Puzzles'], ['finales', '♜', 'Finales'], ['mas', '📊', 'Más']];
  return `<nav class="bottom">${items.map(([id, icon, label]) =>
    `<button class="${tab === id && view.name === 'tab' ? 'active' : ''}" data-action="tab" data-tab="${id}"><span>${icon}</span>${label}</button>`).join('')}</nav>`;
}
const scrollByKey: Record<string, number> = {};
function viewKey() { return tab + ':' + view.name; }
let lastRenderedKey = '';
function render(html: string, mode: 'keep' | 'restore' | 'top' = 'keep') {
  if (mode === 'keep') scrollByKey[viewKey()] = window.scrollY;
  // La animación de entrada solo al cambiar de vista: si se repite en cada
  // repintado (cada jugada), toda la pantalla parpadea.
  const enter = viewKey() !== lastRenderedKey; lastRenderedKey = viewKey();
  app.innerHTML = `<main${enter ? ' class="view-enter"' : ''}>${html}</main>${nav()}`;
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
function coursePct(course: any) { const ls = courseLines(course); return Math.round(ls.reduce((a: number, l: any) => a + linePct(l), 0) / ls.length); }
function overallPct() { const ls = D.courses.flatMap(courseLines); return Math.round(ls.reduce((a: number, l: any) => a + linePct(l), 0) / ls.length); }
function progressBar(pct: number) { return `<div class="progressbar" role="progressbar" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`; }
function starBtn(id: string) { const on = progress.myOpenings.includes(id); return `<button class="star ${on ? 'on' : ''}" data-action="my-toggle" data-id="${id}" title="${on ? 'Quitar de Mis aperturas' : 'Guardar en Mis aperturas'}">${on ? '★' : '☆'}</button>`; }
function bookText(lineId: string, ply: number): string { return ((book as any)[lineId] ?? [])[ply] ?? ''; }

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
    <div class="hero-progress"><span>Tu camino de aperturas</span><b>${overallPct()}%</b></div>
    ${progressBar(overallPct())}
  </section>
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
  const mine = D.catalog.filter((c: any) => progress.myOpenings.includes(c.id) || (c.course && progress.myOpenings.includes(c.course)));
  render(`${header('Aperturas', '⭐ Mis aperturas y catálogo completo')}
  ${mine.length ? `<h3 class="sec">⭐ Mis aperturas</h3><div class="cards">${mine.map((c: any) => openingCard(c)).join('')}</div>` : '<p class="small">Toca la ☆ de una apertura para guardarla en <b>Mis aperturas</b> y seguirla desde aquí.</p>'}
  <h3 class="sec">Catálogo</h3>
  <input class="search" id="q" type="search" placeholder="Buscar apertura o ECO…" value="${esc(catalogQuery)}">
  <div class="row chips">
    ${[['all', 'Todas'], ['w', 'Con blancas'], ['b', 'Con negras']].map(([v, l]) =>
      `<button class="chip ${catalogColor === v ? 'on' : ''}" data-action="catcolor" data-v="${v}">${l}</button>`).join('')}
  </div>
  <div class="cards">${list.map((c: any) => openingCard(c)).join('') || '<p class="small">Sin resultados.</p>'}</div>`);
  const q = document.getElementById('q') as HTMLInputElement;
  q.addEventListener('input', () => { catalogQuery = q.value; const pos = q.selectionStart; viewAperturas(); const nq = document.getElementById('q') as HTMLInputElement; nq.focus(); nq.setSelectionRange(pos, pos); });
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
function courseById(id: string) { return D.courses.find((c: any) => c.id === id); }
function viewCourse(id: string) {
  view = { name: 'course', id }; tab = 'aperturas';
  const course = courseById(id);
  const pct = coursePct(course);
  let nodeIdx = 0;
  render(`${header(course.name, (course.color === 'w' ? 'Con blancas' : 'Con negras') + ' · ' + pct + '% del camino')}
  <div class="row between"><button class="btn ghost" data-action="tab" data-tab="aperturas">← Aperturas</button>${starBtn(course.id)}</div>
  <p class="intro">${esc(course.intro)}</p>
  ${progressBar(pct)}
  <p class="small">Método: <b>👣 Aprender</b> guiado paso a paso con el libro 📖, después <b>🎯 Practicar</b> de memoria. Si juegas otra jugada válida de la apertura, la app la valora y te ofrece cambiar de línea. Lo que falles vuelve en repaso espaciado.</p>
  ${course.sections.map((sec: any) => `<h3 class="sec">${esc(sec.title)}</h3><p class="small">${esc(sec.goal)}</p>
    <div class="path">${sec.lines.map((l: any) => {
      const st = lineState(l.id); const lp = linePct(l); nodeIdx++;
      const label = { nueva: 'Nueva', guiada: 'Aprendida guiada', practica: 'En práctica', dominada: 'Dominada' }[st.stage];
      const icon = st.stage === 'dominada' ? '🏆' : st.stage === 'practica' ? '🎯' : st.stage === 'guiada' ? '👣' : '🔓';
      return `<div class="pathrow ${nodeIdx % 2 ? 'left' : 'right'}">
        <div class="node ${st.stage}" title="${label}">${icon}</div>
        <div class="card grow">
          <b>${l.kind === 'castigo' ? '⚔️' : '♟'} ${esc(l.title)}</b> <span class="stage ${st.stage}">${label}</span>
          <p class="small">${l.kind === 'castigo' ? 'Línea castigo' : l.kind === 'variacion' ? 'Variación' : 'Línea principal'} · ${esc(l.goal)}</p>
          ${progressBar(lp)}
          <div class="row">
            <button class="btn ${st.stage === 'nueva' ? 'primary' : ''}" data-action="train" data-mode="guided" data-course="${course.id}" data-line="${l.id}">👣 Aprender</button>
            <button class="btn ${st.stage !== 'nueva' ? 'primary' : ''}" data-action="train" data-mode="practice" data-course="${course.id}" data-line="${l.id}">🎯 Practicar</button>
          </div>
        </div></div>`; }).join('')}</div>`).join('')}`, 'restore');
}

/* ---------- ENTRENADOR DE LÍNEAS + REPASOS ---------- */
interface TrainState {
  course: any; line: any; game: Chess; ply: number; selected: string | null;
  feedback: string; arrow: any; last: any; mistakes: number; queue: any[]; sessionMin?: number; started: number; doneCount: number; mode: 'guided' | 'practice'; guidedMsg: string; bookOpen: boolean; pendingAlt: any; bookPly: number;
}
let T: TrainState | null = null;
let R: any = null; // repaso suelto

function noteFor(line: any, ply: number): string {
  const keys = Object.keys(line.notes).map(Number).sort((a, b) => a - b);
  const k = [...keys].reverse().find(k => k <= ply + 1);
  return k !== undefined ? line.notes[String(k)] : '';
}
function startLine(courseId: string, lineId: string, queue: any[] = [], sessionMin?: number, mode?: 'guided' | 'practice') {
  const course = courseById(courseId);
  const line = course.sections.flatMap((s: any) => s.lines).find((l: any) => l.id === lineId);
  const m = mode ?? (lineState(lineId).stage === 'nueva' ? 'guided' : 'practice');
  T = { course, line, game: new Chess(), ply: 0, selected: null, feedback: '', arrow: null, last: null, mistakes: 0, queue, sessionMin, started: Date.now(), doneCount: 0, mode: m, guidedMsg: '', bookOpen: false, pendingAlt: null, bookPly: 0 };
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
      const mv = T.game.move(san); T.last = { from: mv.from, to: mv.to }; queueAnim(mv); T.ply++;
      advanceOpponent();
    }, 520);
  }
  if (T.mode === 'guided' && T.ply < T.line.moves.length && isUserPly(T.ply, T.course.color)) {
    const exp = new Chess(T.game.fen()).move(T.line.moves[T.ply]);
    T.arrow = { from: exp.from, to: exp.to };
  }
  renderTrain();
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
function bookPanel() {
  if (!T || !T.bookOpen) return '';
  const ply = Math.min(T.bookPly, T.line.moves.length - 1);
  const san = T.line.moves[ply];
  const num = Math.floor(ply / 2) + 1;
  const label = (ply % 2 === 0 ? num + '. ' : num + '… ') + san;
  return `<section class="book">
    <div class="row between"><b>📖 El libro de la línea</b>
      <span><button class="chip" data-action="book-prev" ${ply === 0 ? 'disabled' : ''}>←</button>
      <button class="chip" data-action="book-next" ${ply >= T.line.moves.length - 1 ? 'disabled' : ''}>→</button></span></div>
    <p class="bookmove">${esc(label)} <span class="small">(toca el texto para verlo entero)</span></p>
    <p class="booktext" id="book-text"></p>
    <details><summary>Todas las jugadas explicadas</summary>
      <ol class="booklist">${T.line.moves.map((m: string, i: number) =>
        `<li class="${i === ply ? 'on' : ''}"><button class="linklike" data-action="book-go" data-ply="${i}"><b>${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'} ${esc(m)}</b></button> ${esc(bookText(T.line.id, i))}</li>`).join('')}</ol>
    </details></section>`;
}
function renderTrain() {
  if (!T) return;
  const userTurn = T.ply < T.line.moves.length && isUserPly(T.ply, T.course.color);
  const targets = T.selected ? T.game.moves({ square: T.selected as never, verbose: true }).map((m: any) => m.to) : [];
  const guided = T.mode === 'guided';
  const note = userTurn ? noteFor(T.line, T.ply) : '';
  render(`${header(T.course.name, T.line.title)}
  <div class="row between"><button class="btn ghost" data-action="course" data-id="${T.course.id}">← Salir</button>
  <button class="btn bookbtn" data-action="book-toggle" title="Explicación jugada a jugada">📖 Libro</button></div>
  ${bookPanel()}
  <div class="modebanner ${guided ? 'guided' : 'practice'}">${guided ? '👣 Aprender guiado' : '🎯 Practicar de memoria'}
    <span>${guided ? 'Te muestro la jugada y el porqué; tú la reproduces. Sin castigo.' : 'Sin flecha previa: juega lo aprendido. Lo que falles volverá en repaso.'}</span></div>
  <p class="goal">🎯 ${esc(T.line.goal)}</p>
  <div class="boardwrap" id="board">${boardHTML(T.game.fen(), { orientation: T.course.color, selected: T.selected, targets, lastMove: T.last, arrow: T.arrow, interactive: userTurn && !T.feedback && !T.pendingAlt })}</div>
  ${guided && userTurn && !T.feedback ? `<div class="feedback"><p>👣 La jugada es <b>${esc(T.line.moves[T.ply])}</b> (flecha verde). Reprodúcela en el tablero.</p>
    ${bookText(T.line.id, T.ply) ? `<p>🧠 <b>Por qué:</b> ${esc(bookText(T.line.id, T.ply))}</p>` : note ? `<p>🧠 <b>Por qué:</b> ${esc(note)}</p>` : ''}
    ${T.guidedMsg ? `<p>${esc(T.guidedMsg)}</p>` : ''}
    <div class="row"><button class="btn primary" data-action="guided-next">Hacerla por mí y seguir →</button></div></div>` : ''}
  <p class="turn">${T.feedback ? '' : guided && userTurn ? '' : userTurn ? `Tu turno (${T.course.color === 'w' ? 'blancas' : 'negras'}): juega la jugada del repertorio` : 'Responde el rival…'}</p>
  ${T.pendingAlt ? `<div class="feedback alt">
      <p>${T.pendingAlt.quality === 'buena' ? '✅' : T.pendingAlt.quality === 'imprecisión' ? '🟡' : '🟠'} <b>${esc(T.pendingAlt.san)}</b> es una jugada de esta apertura: <b>${esc(T.pendingAlt.quality)}</b>${T.pendingAlt.cp !== undefined ? ` (${T.pendingAlt.cp > 0 ? '+' : ''}${(T.pendingAlt.cp / 100).toFixed(2)} frente a la principal, según Stockfish)` : ''}.</p>
      <p>🧠 ${esc(T.pendingAlt.why)}</p>
      <p>¿Quieres cambiar a esta línea o quedarte con la principal (<b>${esc(T.line.moves[T.ply])}</b>)?</p>
      <div class="row"><button class="btn primary" data-action="alt-accept">Cambiar a ${esc(T.pendingAlt.san)}</button>
      <button class="btn" data-action="alt-decline">Quedarme con la principal</button></div></div>` : ''}
  ${T.feedback ? `<div class="feedback">${T.feedback}<div class="row"><button class="btn primary" data-action="retry">Entendido, repetirla</button></div></div>`
    : guided ? `<p class="small center">Paso ${Math.min(T.ply + 1, T.line.moves.length)} de ${T.line.moves.length}</p>`
    : `<div class="row"><button class="btn" data-action="hint">💡 Pista</button><button class="btn" data-action="idea">🧠 Ver la idea</button><button class="btn" data-action="analysis-fen">🔎 Motor</button></div>
       <p class="small center">Jugada ${Math.min(T.ply + 1, T.line.moves.length)} de ${T.line.moves.length} · errores en esta línea: ${T.mistakes}</p>`}`);
  if (T.bookOpen) typewrite('book-text', bookText(T.line.id, Math.min(T.bookPly, T.line.moves.length - 1)));
}
function trainMove(from: string, to: string) {
  if (!T || T.feedback) return;
  const expectedSan = T.line.moves[T.ply];
  const probe = new Chess(T.game.fen());
  let mv: any;
  try { mv = probe.move({ from, to, promotion: 'q' }); } catch { return; }
  if (mv.san !== expectedSan) {
    const alt = (T.line.alternatives?.[String(T.ply)] ?? []).find((o: any) => o.san === mv.san);
    if (alt) { T.pendingAlt = alt; T.selected = null; renderTrain(); return; }
  }
  if (T.mode === 'guided') {
    if (mv.san === expectedSan) {
      T.game.move(expectedSan); T.last = { from: mv.from, to: mv.to }; queueAnim(mv); T.ply++; T.selected = null; T.arrow = null; T.guidedMsg = '';
      advanceOpponent();
    } else {
      T.guidedMsg = `${mv.san} no forma parte de esta línea${(T.line.alternatives?.[String(T.ply)] ?? []).length ? ' (las alternativas válidas aquí son: ' + T.line.alternatives[String(T.ply)].map((o: any) => o.san).join(', ') + ')' : ''}. La jugada guiada es ${expectedSan} (flecha). Inténtalo otra vez, sin prisa.`;
      T.selected = null; renderTrain();
    }
    return;
  }
  const key = `${T.course.id}:${T.line.id}:${T.ply}`;
  const label = `${T.course.name} · ${T.line.title}`;
  if (mv.san === expectedSan) {
    srsAnswer(key, T.game.fen(), expectedSan, label, true);
    T.game.move(expectedSan); T.last = { from: mv.from, to: mv.to }; queueAnim(mv); T.ply++; T.selected = null; T.arrow = null;
    advanceOpponent();
  } else {
    srsAnswer(key, T.game.fen(), expectedSan, label, false, mv.san);
    T.mistakes++;
    const exp = new Chess(T.game.fen()).move(expectedSan);
    T.arrow = { from: exp.from, to: exp.to }; T.selected = null;
    const note = noteFor(T.line, T.ply);
    T.feedback = `<p>❌ <b>${esc(mv.san)}</b> no forma parte de esta apertura${(T.line.alternatives?.[String(T.ply)] ?? []).length ? ' (válidas aquí: ' + T.line.alternatives[String(T.ply)].map((o: any) => o.san).join(', ') + ')' : ''}, así que no la dejo pasar. La jugada del repertorio es <b>${esc(expectedSan)}</b> (flecha verde).</p>
      ${note ? `<p>🧠 <b>Por qué:</b> ${esc(note)}</p>` : ''}
      <p class="small">Esta posición volverá a salirte en los repasos hasta que salga sola.</p>`;
    renderTrain();
  }
}
function finishLine() {
  if (!T) return;
  if (!progress.stats.linesDone.includes(T.line.id)) progress.stats.linesDone.push(T.line.id);
  const guided = T.mode === 'guided';
  if (guided) setLineStage(T.line.id, 'guiada');
  else setLineStage(T.line.id, T.mistakes === 0 ? 'dominada' : 'practica', T.mistakes === 0);
  markToday(); save();
  const next = T.queue.shift();
  const mistakes = T.mistakes, title = T.line.title;
  const courseId = T.course.id, lineId = T.line.id;
  // El tablero se queda con la posición final para estudiarla; T se conserva
  // para poder analizar esa posición con el motor.
  const board = `<div class="boardwrap" id="board">${boardHTML(T.game.fen(), { orientation: T.course.color, lastMove: T.last })}</div>
    <p class="small center">Posición final de la línea${T.last ? ' · última jugada marcada de su casilla de salida a la de llegada' : ''}. Quédate mirándola el tiempo que quieras.</p>`;
  if (next) {
    (window as any).__next = next;
    render(`${header('Sesión', '')}<div class="card center celebrate"><div class="stars">${mistakes===0?"★★★":mistakes<=2?"★★☆":"★☆☆"}</div><h2>✅ ${esc(title)}</h2>
      <p>${mistakes ? `Con ${mistakes} error(es): esas posiciones ya están en tu repaso espaciado.` : 'Sin errores. Así se sube a 2000.'}</p></div>
      ${board}
      <div class="row center"><button class="btn primary" data-action="next-in-queue">Siguiente ejercicio</button>
      <button class="btn" data-action="analysis-fen">🔎 Analizar posición</button>
      <button class="btn ghost" data-action="tab" data-tab="hoy">Terminar por hoy (puedes seguir libre)</button></div>`);
    return;
  }
  render(`${header(guided ? 'Línea aprendida guiada' : 'Línea completada', '')}<div class="card center celebrate"><div class="stars">${mistakes===0?"★★★":mistakes<=2?"★★☆":"★☆☆"}</div><h2>✅ ${esc(title)}</h2>
    <p>${guided ? 'Ya la has visto paso a paso con su porqué. Ahora toca practicarla de memoria.' : mistakes ? `Con ${mistakes} error(es) que volverán en tus repasos.` : 'Sin errores. Dominada por hoy; volverá espaciada para fijarla.'}</p></div>
    ${board}
    <div class="row center">${guided ? `<button class="btn primary" data-action="train" data-mode="practice" data-course="${courseId}" data-line="${lineId}">🎯 Practicarla ahora</button>` : ''}
    <button class="btn ${guided ? '' : 'primary'}" data-action="course" data-id="${courseId}">Otra línea</button>
    <button class="btn" data-action="analysis-fen">🔎 Analizar posición</button>
    <button class="btn" data-action="tab" data-tab="hoy">Hoy</button></div>`);
}
function startReview(rec: any, queue: any[] = []) {
  R = { rec, game: new Chess(rec.fen), selected: null, feedback: '', arrow: null, queue, last: null };
  view = { name: 'review' }; renderReview();
}
function renderReview() {
  if (!R) return;
  const color = R.game.turn();
  const targets = R.selected ? R.game.moves({ square: R.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Repaso espaciado', R.rec.label)}
  <p class="goal">Posición que fallaste ${R.rec.lapses} vez/veces${R.rec.lastError ? ` (jugaste ${esc(R.rec.lastError)})` : ''}. ¿Cuál es la jugada?</p>
  <div class="boardwrap" id="board">${boardHTML(R.game.fen(), { orientation: color, selected: R.selected, targets, arrow: R.arrow, lastMove: R.last, interactive: !R.feedback })}</div>
  ${R.feedback ? `<div class="feedback">${R.feedback}<div class="row"><button class="btn primary" data-action="review-next">Siguiente</button></div></div>` : ''}`);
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
  P = { p, game: new Chess(p.fen), step: 0, selected: null, feedback: '', arrow: null, tried: false, last: null };
  view = { name: 'puzzle' }; renderPuzzle();
}
function renderPuzzle() {
  if (!P) return;
  const color = P.game.turn();
  const targets = P.selected ? P.game.moves({ square: P.selected as never, verbose: true }).map((m: any) => m.to) : [];
  render(`${header('Puzzle', `${P.p.title} · ${P.p.rating} · ${P.p.theme}`)}
  <button class="btn ghost" data-action="tab" data-tab="puzzles">← Puzzles</button>
  <div class="boardwrap" id="board">${boardHTML(P.game.fen(), { orientation: P.p.fen.includes(' w ') ? 'w' : 'b', selected: P.selected, targets, arrow: P.arrow, lastMove: P.last, interactive: !P.feedback && P.step < P.p.solution.length })}</div>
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
    P.game.move(mv.san); P.last = { from: mv.from, to: mv.to }; queueAnim(mv); P.selected = null; P.step++;
    if (P.step >= P.p.solution.length || P.game.isCheckmate()) {
      progress.stats.puzzlesSolved++;
      progress.stats.puzzleRating += Math.max(4, Math.round((P.p.rating - progress.stats.puzzleRating) / 25) + 8);
      markToday(); save();
      P.feedback = `<p>✅ Resuelto. <b>Idea:</b> ${esc(P.p.idea)}</p>`;
    } else {
      const reply = P.p.solution[P.step];
      setTimeout(() => { if (!P) return; const rm = P.game.move(reply); P.last = { from: rm.from, to: rm.to }; queueAnim(rm); P.step++; renderPuzzle(); }, 600);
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
let lichessBusy = false, lichessMsg = '', lichessPct = 0, engineSampleMsg = '', engineSampleCancel = false;
function catalogMatch(name: string, color: string) {
  const n = name.toLowerCase();
  return D.catalog.find((c: any) => c.color === color && c.name.toLowerCase().split(' ').some((w: string) => w.length > 4 && n.includes(w)));
}
function lichessHTML() {
  const a: LichessAnalysis | null = loadAnalysis();
  let results = '';
  if (a) {
    const playedNames = new Set(a.openings.map(o => o.name.toLowerCase()));
    const fresh = D.catalog.filter((c: any) => ![...playedNames].some(n => c.name.toLowerCase().split(' ').some((w: string) => w.length > 4 && n.includes(w))));
    const freshW = fresh.filter((c: any) => c.color === 'w').slice(0, 4);
    const freshB = fresh.filter((c: any) => c.color === 'b').slice(0, 4);
    const table = (rows: any[]) => `<table class="stats"><tr><th>Apertura</th><th class="num">Partidas</th><th class="num">+ = −</th><th class="num">Puntos</th></tr>
      ${rows.map(o => { const c = catalogMatch(o.name, o.color); return `<tr><td>${o.color === 'w' ? '⚪' : '⚫'} ${esc(o.name)} <span class="small">${esc(o.eco)}</span>${c?.course ? ` <button class="chip" data-action="course" data-id="${c.course}">Entrenar</button>` : ''}</td>
      <td class="num">${o.games}</td><td class="num">${o.wins} ${o.draws} ${o.losses}</td><td class="num"><b>${o.scorePct}%</b></td></tr>`; }).join('')}</table>`;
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
    <p class="small">Importa tus partidas públicas de Lichess <b>desde aquí, tú mismo</b>: sin contraseña, solo tu usuario. Se descargan las últimas 300 partidas rated de blitz, rápidas y clásicas y se analizan en este dispositivo. Nada se sube a ningún servidor nuestro.</p>
    <label class="small">Tu usuario de Lichess
      <input class="search" id="lichess-user" value="${esc(progress.lichessUser)}" placeholder="usuario" autocomplete="off"></label>
    <div class="row"><button class="btn primary" data-action="lichess-import" ${lichessBusy ? 'disabled' : ''}>⬇ Importar y analizar mis partidas</button></div>
    ${lichessBusy ? `<div class="progressbar"><i style="width:${lichessPct}%"></i></div>` : ''}
    ${lichessMsg ? `<p class="small" id="lichess-msg">${esc(lichessMsg)}</p>` : ''}
    ${results}
  </div>`;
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
  ${lichessHTML()}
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
    <p><b>Chess Cross</b> v0.5 · PWA instalable y offline.</p>
    <p>Motor: ${ENGINE_INFO}. Stockfish es software libre GPL-3.0; el texto de la licencia va en <span class="mono">engine/GPL-3.0.txt</span> y el código fuente está en github.com/nmrugg/stockfish.js y github.com/official-stockfish/Stockfish.</p>
    <p>Reglas: chess.js (BSD-2-Clause). Piezas: conjunto cburnett de Colin M.L. Burnett (SVG de Lichess), usado bajo licencia BSD. Tablero, cursos y explicaciones: propios. Sin marca ni contenidos de Lotus Chess.</p>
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
  if (a === 'tab') { scrollByKey[viewKey()] = window.scrollY; tab = el.dataset.tab!; view = { name: 'tab' }; T = R = P = E = A = null; engine.cancel();
    ({ hoy: viewHoy, aperturas: viewAperturas, puzzles: viewPuzzles, finales: viewFinales, mas: viewMas } as any)[tab]();
    window.scrollTo(0, scrollByKey[viewKey()] ?? 0); }
  else if (a === 'my-toggle') { toggleMyOpening(el.dataset.id!);
    if (view.name === 'course') viewCourse(el.dataset.id!);
    else if (tab === 'aperturas' && view.name === 'tab') viewAperturas();
    else if (tab === 'hoy' && view.name === 'tab') viewHoy(); }
  else if (a === 'book-toggle' && T) { T.bookOpen = !T.bookOpen; T.bookPly = Math.min(T.ply, T.line.moves.length - 1); renderTrain(); }
  else if (a === 'book-prev' && T) { T.bookPly = Math.max(0, T.bookPly - 1); renderTrain(); }
  else if (a === 'book-next' && T) { T.bookPly = Math.min(T.line.moves.length - 1, T.bookPly + 1); renderTrain(); }
  else if (a === 'book-go' && T) { T.bookPly = +el.dataset.ply!; renderTrain(); }
  else if (a === 'alt-accept' && T?.pendingAlt) {
    const alt = T.pendingAlt; T.pendingAlt = null;
    T.line = { ...T.line, moves: [...T.line.moves.slice(0, T.ply), alt.san, ...alt.continuation],
               alternatives: {}, title: T.line.title + ' · vía ' + alt.san };
    const mv = T.game.move(alt.san); T.last = { from: mv.from, to: mv.to }; queueAnim(mv); T.ply++; T.selected = null; T.arrow = null; T.guidedMsg = '';
    if (T.mode === 'practice') srsAnswer(`${T.course.id}:${T.line.id}:${T.ply - 1}`, T.game.fen(), alt.san, `${T.course.name} · ${T.line.title}`, true);
    advanceOpponent(); }
  else if (a === 'alt-decline' && T) { T.pendingAlt = null; renderTrain(); advanceOpponent(); }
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
  else if (a === 'train') startLine(el.dataset.course!, el.dataset.line!, [], undefined, el.dataset.mode as any);
  else if (a === 'guided-next' && T) { const exp = T.game.move(T.line.moves[T.ply]); T.last = { from: exp.from, to: exp.to }; queueAnim(exp); T.ply++; T.selected = null; T.arrow = null; T.guidedMsg = ''; advanceOpponent(); }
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
  else if (a === 'undo' && A) { const um = A.game.undo(); if (um) { A.last = { from: um.to, to: um.from }; queueAnim({ ...um, from: um.to, to: um.from }); } afterAnalysisMove(); }
  else if (a === 'flip' && A) { A.orientation = A.orientation === 'w' ? 'b' : 'w'; renderAnalysis(); }
  else if (a === 'engine-toggle' && A) { progress.settings.engineAuto = !progress.settings.engineAuto; save(); if (progress.settings.engineAuto) runEngine(); else { engine.cancel(); A.running = false; } renderAnalysis(); }
  else if (a === 'engine-nodes' && A) { progress.settings.engineNodes = +el.dataset.n!; save(); renderAnalysis(); if (progress.settings.engineAuto) runEngine(); }
  else if (a === 'analyze' && A) { engine.cancel(); runEngine(); }
  else if (a === 'lichess-import') {
    const user = (document.getElementById('lichess-user') as HTMLInputElement).value.trim();
    progress.lichessUser = user; save();
    lichessBusy = true; lichessPct = 2; lichessMsg = 'Conectando con Lichess…'; viewMas();
    try {
      const games = await fetchLichessGames(user, 300, n => {
        lichessPct = Math.min(95, 2 + Math.round(93 * n / 300));
        lichessMsg = `Descargando partidas… ${n}`;
        const m = document.getElementById('lichess-msg'); if (m) m.textContent = lichessMsg;
        const bar = document.querySelector('.progressbar i') as HTMLElement | null; if (bar) bar.style.width = lichessPct + '%';
      });
      lichessMsg = `Analizando ${games.length} partidas en tu dispositivo…`; viewMas();
      const analysis = analyzeGames(user, games, D.courses);
      saveAnalysis(analysis); markToday();
      lichessMsg = `✅ ${games.length} partidas importadas y analizadas. Todo queda en este dispositivo.`;
    } catch (err: any) {
      lichessMsg = '❌ ' + (err?.message ?? 'No se pudo importar. Revisa tu conexión y el usuario.');
    }
    lichessBusy = false; lichessPct = 0; viewMas();
  }
  else if (a === 'lichess-clear') { clearAnalysis(); engineSampleMsg = ''; lichessMsg = 'Datos importados borrados de este dispositivo.'; viewMas(); }
  else if (a === 'lichess-engine') {
    const a2 = loadAnalysis(); if (!a2 || !a2.games.length) { engineSampleMsg = 'Primero importa tus partidas.'; viewMas(); return; }
    engineSampleCancel = false;
    const positions = openingPositions(a2.games, 8);
    const findings: string[] = [];
    for (let i = 0; i < positions.length; i++) {
      if (engineSampleCancel) break;
      engineSampleMsg = `Stockfish revisando posición ${i + 1} de ${positions.length}… <button class="chip" data-action="lichess-engine-cancel">Cancelar</button>`;
      viewMas();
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
    viewMas();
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
  ({ train: renderTrain, review: renderReview, puzzle: renderPuzzle, endgame: renderEndgame, analysis: renderAnalysis } as any)[view.name]?.();
}

viewHoy();
