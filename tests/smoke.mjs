// Smoke test: ejecuta el bundle real de dist/ en jsdom y simula toques.
import { JSDOM } from 'jsdom';
import { readFileSync, readdirSync } from 'node:fs';
import { Chess } from 'chess.js';
const DATA = JSON.parse(readFileSync(new URL('../src/data.json', import.meta.url), 'utf8'));
const EXTRA = JSON.parse(readFileSync(new URL('../src/openings-extra.json', import.meta.url), 'utf8'));
DATA.courses.push(...EXTRA.courses);
const itMain = DATA.courses[0].sections.flatMap(x=>x.lines).find(l=>l.id==='it-main');
const userMoves = (()=>{ const g=new Chess(); const out=[]; itMain.moves.forEach((san,i)=>{ const mv=g.move(san); if(i%2===0) out.push([mv.from,mv.to]); }); return out; })();

const jsFile = readdirSync(new URL('../dist/assets/', import.meta.url)).find(f => f.endsWith('.js'));
const bundle = readFileSync(new URL(`../dist/assets/${jsFile}`, import.meta.url), 'utf8');
const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', {
  url: 'http://localhost/chess-cross/', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
window.eval(bundle);
const doc = window.document;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
let fails = 0;
const check = (name, cond) => { console.log(cond ? '✓' : '✗', name); if (!cond) fails++; };

check('Hoy carga con sesión guiada', doc.body.textContent.includes('Entrenamiento de hoy'));
click(doc.querySelector('[data-tab="aperturas"]'));
check('Aperturas Blancas/Negras con tarjetas grandes y + Añadir apertura',
  doc.body.textContent.includes('Con blancas') && doc.body.textContent.includes('Con negras') &&
  doc.querySelectorAll('[data-action="add-opening"]').length === 2 &&
  doc.body.textContent.includes('Añadir apertura'));
click(doc.querySelector('[data-action="add-opening"]'));
check('Catálogo de blancas con mini-tableros tras + Añadir', doc.querySelectorAll('.card.opening').length >= 20 && doc.querySelectorAll('.board.mini').length >= 10);
check('Piezas SVG cburnett en mini-tableros', !!doc.querySelector('img.piece-img[src*="piece/"]'));
click([...doc.querySelectorAll('.card.opening')].find(e => e.textContent.includes('Italiana')));
check('Curso Italiana con método Aprender/Practicar', doc.body.textContent.includes('Aprender') && doc.body.textContent.includes('Practicar'));
check('Rangos Inicial→Leyenda y pestañas Curso/Trampas/Variantes',
  ['Inicial','Principiante','Novato','Aprendiz','Hábil','Graduado','Experto','Maestro','Gran Maestro','Leyenda'].every(r => doc.body.textContent.includes(r)) &&
  !!doc.querySelector('[data-action="course-tab"][data-v="trampas"]') &&
  !!doc.querySelector('[data-action="course-tab"][data-v="variantes"]') &&
  doc.body.textContent.includes('Camino futuro'));
click(doc.querySelector('[data-action="course-tab"][data-v="variantes"]'));
check('Variantes con mini-tableros', doc.querySelectorAll('.card.line-entry.variant .line-board .board.mini').length >= 4 && !!doc.querySelector('.line-entry .line-body .row .btn'));
click(doc.querySelector('[data-action="course-tab"][data-v="trampas"]'));
check('Trampas con líneas castigo', doc.querySelectorAll('.card.line-entry.trap').length === 2 && doc.body.textContent.includes('Evans'));
click(doc.querySelector('[data-action="course-tab"][data-v="curso"]'));

// Aprender por tramos: flecha + explicación breve, sin textos meta
click(doc.querySelector('[data-action="train"][data-mode="guided"]'));
check('Lección inmersiva: tablero grande, progreso fino, evaluación, sin nav ni textos meta',
  !doc.body.textContent.includes('Aprender guiado') && !doc.body.textContent.includes('La jugada es') &&
  !doc.querySelector('[data-action="guided-next"]') && !!doc.querySelector('.arrows') &&
  !!doc.querySelector('.lesson-board') && !!doc.querySelector('.lesson-progress') &&
  doc.body.textContent.includes('Evaluación') && !doc.querySelector('nav.bottom') && !!doc.querySelector('.actionbar') && !!doc.querySelector('[data-action="explore"]') && !!doc.querySelector('[data-action="train-back"]'));
check('Lección: sin banner que ocupe espacio; contadores reservados bajo el tablero',
  !doc.querySelector('.banner') && !doc.querySelector('.banner-slot') && !!doc.querySelector('.counters-slot'));
check('Lección: la frase va justo bajo el tablero, antes que los contadores (v1.7.1)',
  (() => { const b=doc.querySelector('#board'), f=doc.querySelector('.phrasezone'), c=doc.querySelector('.counters-slot');
    return b && f && c && (b.compareDocumentPosition(f) & 4) && (f.compareDocumentPosition(c) & 4); })());
check('Guardado automático del ejercicio a medias', !!JSON.parse(window.localStorage.getItem('chess-cross-progress-v1')).resume);
click(doc.querySelector('[data-square="d2"]'));
click(doc.querySelector('[data-square="d4"]'));
await sleep(300);
check('Jugada fuera del repertorio: mensaje exacto, sin castigo',
  doc.body.textContent.includes('Esta jugada no forma parte de esta apertura. Elige otra'));
let saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1') ?? '{"srs":{}}');
check('Fallo al aprender NO entra en SRS', !Object.values(saved.srs ?? {}).some(r => r.lapses >= 1));
const play = async (from, to) => { click(doc.querySelector(`[data-square="${from}"]`)); click(doc.querySelector(`[data-square="${to}"]`)); await sleep(650); };
await play('e2', 'e4');
const e4imgs = doc.querySelectorAll('[data-sq="e4"] img.piece-img');
check('Movimiento sin parpadeo: una sola pieza, sin clon ni ocultación',
  e4imgs.length === 1 && !doc.querySelector('.anim-piece') &&
  e4imgs[0].style.visibility !== 'hidden' && doc.querySelectorAll('#board img.piece-img').length === 32);
check('Resaltado salida/llegada del rival (e7→e5)', doc.querySelector('.sq.last-from')?.dataset.sq === 'e7' && doc.querySelector('.sq.last-to')?.dataset.sq === 'e5');
check('Sin estrellitas sobre el tablero tras jugada clave', !doc.querySelector('.sparkles') && !doc.body.textContent.includes('✨'));
click(doc.querySelector('[data-square="e4"]')); click(doc.querySelector('[data-square="d5"]'));
check('Tocar el tablero sin jugar no saca estrellitas', !doc.querySelector('.sparkles'));
// Volver atrás jugada a jugada y regresar al punto actual sin perder progreso
click(doc.querySelector('[data-action="train-back"]'));
check('Atrás en la línea: se ve la posición anterior (1. e4)', doc.body.textContent.includes('1. e4') && !!doc.querySelector('[data-action="train-forward"]'));
click(doc.querySelector('[data-action="train-back"]'));
check('Atrás otra vez: posición inicial', doc.body.textContent.includes('Posición inicial') && doc.querySelector('[data-action="train-back"]').disabled);
click(doc.querySelector('[data-action="train-forward"]'));
click(doc.querySelector('[data-action="train-live"]'));
check('Al punto actual: sigue la lección donde iba', !!doc.querySelector('[data-action="explore"]') && doc.querySelector('.sq.last-to')?.dataset.sq === 'e5');
// Investigar: tablero a tamaño normal (no pequeñito), texto justo
// debajo y barra de acción fija; volver a la línea sin perder el punto.
click(doc.querySelector('[data-action="explore"]'));
check('Investigar: tablero normal, nota bajo el tablero y botones fijos (v1.8)',
  !!doc.querySelector('.explore-lesson #board .board:not(.mini)') &&
  !!doc.querySelector('.actionbar [data-action="explore-undo"]') &&
  (() => { const b=doc.querySelector('#board'), n=doc.querySelector('.explore-note');
    return b && n && (b.compareDocumentPosition(n) & 4); })() &&
  doc.body.textContent.includes('Mueve cualquier pieza'));
click(doc.querySelector('.actionbar [data-action="explore-back"]'));
check('Investigar: volver a la línea en el mismo punto', !!doc.querySelector('[data-action="explore"]') && doc.querySelector('.sq.last-to')?.dataset.sq === 'e5');
// Tramos de 4: aprender -> repetir acumulado, hasta la línea completa (cortada en teoría)
const playRange = async (from, to) => { for (let i = from; i < to; i++) await play(userMoves[i][0], userMoves[i][1]); };
await playRange(1, 4);
check('Tras el tramo, repetición sin flecha con su frase', !doc.querySelector('.arrows') && doc.body.textContent.includes('Juega la jugada que aprendiste'));
await playRange(0, 4);
check('Segundo tramo con flecha', !!doc.querySelector('.arrows'));
await playRange(4, 8); await playRange(0, 8);
await playRange(8, userMoves.length); await playRange(0, userMoves.length);
check('Última vez con contadores POR HACER/ERROR/DUDA/CORRECTO',
  doc.body.textContent.includes('¡Última vez!') && doc.body.textContent.includes('POR HACER') &&
  doc.body.textContent.includes('ERROR') && doc.body.textContent.includes('DUDA') &&
  doc.body.textContent.includes('CORRECTO') && !!doc.querySelector('.counters'));
await playRange(0, userMoves.length);
check('¡Buen trabajo! con estrellas, contadores y ofrece practicar',
  doc.body.textContent.includes('¡Buen trabajo!') && !!doc.querySelector('.stars') &&
  !!doc.querySelector('.counters') && doc.body.textContent.includes('Practicarla ahora'));
check('Resumen final de línea: evaluación, ventaja y plan a medio plazo',
  doc.body.textContent.includes('Resumen de la línea') && doc.body.textContent.includes('Evaluación final') &&
  doc.body.textContent.includes('Tu ventaja') && doc.body.textContent.includes('Plan a medio plazo'));
check('Ceremonia de rango con Lo siguiente y estadísticas',
  doc.body.textContent.includes('Inicial') && doc.body.textContent.includes('Lo siguiente') &&
  doc.body.textContent.includes('NUEVAS') && doc.body.textContent.includes('PRECISIÓN'));
check('Fin de lección conserva el tablero con la posición final', !!doc.querySelector('#board .board:not(.mini)') && doc.body.textContent.includes('Posición final') && !!doc.querySelector('[data-action="analysis-fen"]') && !!doc.querySelector('.sq.last-to'));
check('Resumen con planes de blancas y negras (corte en teoría v1.8)',
  doc.body.textContent.includes('Blancas:') && doc.body.textContent.includes('Negras:'));
saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Estado línea = guiada', Object.values(saved.lineState ?? {}).some(s => s.stage === 'guiada'));

// Modo práctica: de memoria, fallo -> flecha + SRS
click([...doc.querySelectorAll('[data-action="train"]')].find(e => e.textContent.includes('Practicarla ahora')));
check('Práctica sin flecha previa ni textos meta', !doc.querySelector('.arrows') && !doc.body.textContent.includes('Practicar de memoria'));
click(doc.querySelector('[data-square="e2"]'));
click(doc.querySelector('[data-square="e4"]'));
await sleep(700);
check('Práctica: jugada correcta aceptada', doc.querySelector('.sq.last-to')?.dataset.sq === 'e5');
click(doc.querySelector('[data-square="d2"]'));
click(doc.querySelector('[data-square="d4"]'));
await sleep(300);
check('Fallo en práctica muestra flecha y explicación', doc.body.textContent.includes('no es de esta línea') && !!doc.querySelector('.arrows'));
saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Error de práctica guardado en SRS', Object.values(saved.srs).some(r => r.lapses === 1));
click(doc.querySelector('[data-action="retry"]'));
click(doc.querySelector('[data-square="g1"]'));
click(doc.querySelector('[data-square="f3"]'));
await sleep(700);
check('Tras repetir, la línea avanza', doc.querySelector('.sq.last-to')?.dataset.sq === 'c6');
// Completar la práctica: al final, repaso de la jugada difícil
await playRange(2, userMoves.length);
check('Jugadas difíciles: Error anterior con contadores',
  doc.body.textContent.includes('Error anterior') && !!doc.querySelector('.counters') &&
  doc.body.textContent.includes('POR HACER'));
await play('g1', 'f3');
check('Tras la difícil, ¡Buen trabajo! con contadores',
  doc.body.textContent.includes('¡Buen trabajo!') && !!doc.querySelector('.counters'));

// Libro + alternativa válida + Mis aperturas + análisis
click(doc.querySelector('[data-action="course"]'));
check('Camino con nodos, anillo de dominio x/10 y botones de dominio/nuevas líneas',
  !!doc.querySelector('.path .node') && !!doc.querySelector('.mastery') &&
  doc.body.textContent.includes('/10') && doc.body.textContent.includes('Mejora tu dominio') &&
  doc.body.textContent.includes('Aprende nuevas líneas'));
click(doc.querySelector('[data-action="mastery"]'));
check('Dominio: desglose discreto al tocar el anillo', doc.body.textContent.includes('etapa') && doc.body.textContent.includes('limpias'));
click(doc.querySelector('[data-action="my-toggle"]'));
saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Mis aperturas guarda la Italiana', (saved.myOpenings ?? []).includes('italiana'));
click(doc.querySelector('[data-action="book-open"]'));
check('Libro modo lectura con Continuar', !!doc.querySelector('[data-action="book-next"]') && doc.body.textContent.includes('Continuar'));
click(doc.querySelector('[data-action="book-next"]'));
await sleep(400);
check('Libro muestra la jugada y explicación profunda', doc.body.textContent.includes('1. e4') && doc.querySelector('#book-text').textContent.length > 40 && doc.querySelector('.sq.last-to')?.dataset.sq === 'e4');
click(doc.querySelector('[data-sq="e2"]'));
check('En el libro no se mueven piezas', !doc.querySelector('.sq.sel'));
click(doc.querySelector('[data-action="book-prev"]'));
check('Libro vuelve atrás', !!doc.querySelector('[data-action="book-next"]'));
click(doc.querySelector('[data-action="exit-ask"]'));
check('Confirmación al salir a mitad de ejercicio', doc.body.textContent.includes('¿Seguro que quieres salir?') && doc.body.textContent.includes('no se guardará'));
click(doc.querySelector('[data-action="exit-confirm"]'));
click(doc.querySelector('[data-action="train"][data-mode="guided"]'));
await play('e2', 'e4'); await play('g1', 'f3'); await play('f1', 'c4');
// En ply 6 la principal es c3; d3 es alternativa buena -> oferta de cambio
click(doc.querySelector('[data-square="d2"]')); click(doc.querySelector('[data-square="d3"]'));
await sleep(300);
check('Desviación valorada: comparación, flechas roja/verde y elección',
  doc.body.textContent.includes('Jugada de la línea:') && doc.body.textContent.includes('Tu jugada:') &&
  doc.body.textContent.includes('buena') && !!doc.querySelector('[data-action="alt-accept"]') &&
  !!doc.querySelector('[data-action="alt-decline"]') &&
  doc.querySelectorAll('.arrows line').length === 2);
click(doc.querySelector('[data-action="alt-accept"]'));
await sleep(700);
check('Cambio de línea aceptado y rival responde', doc.body.textContent.includes('vía d3'));
click(doc.querySelector('[data-action="exit-ask"]'));
check('Confirmación al salir a mitad de ejercicio', doc.body.textContent.includes('¿Seguro que quieres salir?') && doc.body.textContent.includes('no se guardará'));
click(doc.querySelector('[data-action="exit-confirm"]'));
click(doc.querySelector('[data-tab="hoy"]'));
check('Mis aperturas visible en Hoy', doc.body.textContent.includes('Mis aperturas') && doc.body.textContent.includes('Seguir donde iba'));
click(doc.querySelector('[data-action="analysis"]'));
check('Análisis con barra de evaluación y motor automático', !!doc.querySelector('.evalbar') && doc.body.textContent.includes('Motor automático') && doc.body.textContent.includes('MultiPV'));
click(doc.querySelector('[data-square="e2"]')); click(doc.querySelector('[data-square="e4"]'));
check('Análisis: resaltado salida/llegada e2→e4', doc.querySelector('.sq.last-from')?.dataset.sq === 'e2' && doc.querySelector('.sq.last-to')?.dataset.sq === 'e4');
const tPuzzles = Date.now();
click(doc.querySelector('[data-tab="puzzles"]'));
check('Puzzles: entrar no cuelga la app (<1s, banco en crudo)', Date.now() - tPuzzles < 1000 &&
  !!doc.querySelector('[data-action="puzzle-random"]'));
await sleep(300);
click(doc.querySelector('[data-action="puzzle-random"]'));
await sleep(300);
check('Puzzle aleatorio abierto con tablero y botones flotantes fijos',
  !!doc.querySelector('#board .board') && !!doc.querySelector('.actionbar [data-action="puzzle-hint"]') &&
  !!doc.querySelector('.actionbar [data-action="puzzle-solution"]') && !doc.querySelector('nav.bottom'));
click(doc.querySelector('[data-action="puzzle-solution"]'));
check('Puzzle: solución, tablero se queda y Siguiente en barra flotante (sin scroll)',
  doc.body.textContent.includes('Solución') && !!doc.querySelector('#board .board') &&
  !!doc.querySelector('.actionbar [data-action="puzzle-random"]'));
click(doc.querySelector('.actionbar [data-action="puzzle-random"]'));
await sleep(300);
check('Puzzle: Siguiente abre otro puzzle directamente', !!doc.querySelector('#board .board') &&
  !!doc.querySelector('.actionbar [data-action="puzzle-hint"]'));
click(doc.querySelector('[data-action="tab"][data-tab="puzzles"]'));
click(doc.querySelector('[data-tab="finales"]'));
check('6 finales listados', doc.querySelectorAll('.card.opening').length === 6);
click(doc.querySelector('[data-tab="mas"]'));
check('Más: índice por pantallas, sin batiburrillo',
  ['estadisticas','fallos','repertorio','lichess','datos','acerca']
    .every(x => !!doc.querySelector(`[data-action="mas-open"][data-section="${x}"]`)) &&
  !doc.querySelector('[data-action="lichess-import"]') &&
  !doc.body.textContent.includes('Exportar progreso'));
click(doc.querySelector('[data-action="mas-open"][data-section="fallos"]'));
check('Más › Donde más fallas en su pantalla, con volver',
  doc.body.textContent.includes('Donde más fallas') && !!doc.querySelector('[data-action="mas-back"]') &&
  !doc.querySelector('[data-action="lichess-import"]'));
click(doc.querySelector('[data-action="mas-back"]'));
click(doc.querySelector('[data-action="mas-open"][data-section="repertorio"]'));
check('Más › Tu repertorio en su pantalla', doc.body.textContent.includes('A pulir') &&
  doc.body.textContent.includes('Virtual_Chess4'));
click(doc.querySelector('[data-action="mas-back"]'));
click(doc.querySelector('[data-action="mas-open"][data-section="datos"]'));
check('Más › Tus datos: exportar/importar', doc.body.textContent.includes('Exportar progreso') &&
  !!doc.querySelector('#import-file'));
click(doc.querySelector('[data-action="mas-back"]'));
click(doc.querySelector('[data-action="mas-open"][data-section="acerca"]'));
check('Más › Acerca de con versión', doc.body.textContent.includes('v1.8.1'));
click(doc.querySelector('[data-action="mas-back"]'));
click(doc.querySelector('[data-action="mas-open"][data-section="estadisticas"]'));
check('Más › Estadísticas en su pantalla', doc.body.textContent.includes('precisión cursos') &&
  doc.body.textContent.includes('rating puzzles'));
click(doc.querySelector('[data-action="mas-back"]'));
click(doc.querySelector('[data-action="mas-open"][data-section="lichess"]'));
check('Más › Lichess: importación real en su pantalla',
  doc.body.textContent.includes('Importar todas y analizar') &&
  !!doc.querySelector('[data-action="lichess-import"]'));

check('Lichess incluye bullet por defecto, con selector de ritmos',
  !!doc.querySelector('[data-action="lichess-speed"][data-v="bullet"].on') &&
  !!doc.querySelector('[data-action="lichess-speed"][data-v="blitz"].on') &&
  doc.body.textContent.includes('Bullet'));
click(doc.querySelector('[data-action="lichess-speed"][data-v="bullet"]'));
check('Selector de ritmos: bullet se puede desmarcar',
  !doc.querySelector('[data-action="lichess-speed"][data-v="bullet"].on'));
click(doc.querySelector('[data-action="lichess-speed"][data-v="bullet"]'));
check('Selector de ritmos: bullet vuelve a estar marcado',
  !!doc.querySelector('[data-action="lichess-speed"][data-v="bullet"].on'));

// Investigar: explicación en prosa
click(doc.querySelector('[data-tab="aperturas"]'));
click([...doc.querySelectorAll('.card.opening')].find(e => e.textContent.includes('Italiana')));
click(doc.querySelector('[data-action="train"][data-mode="guided"]'));
click(doc.querySelector('[data-action="explore"]'));
check('Investigar abre con tablero', !!doc.querySelector('#board .board') && !!doc.querySelector('[data-action="explore-reset"]'));
click(doc.querySelector('[data-square="e2"]')); click(doc.querySelector('[data-square="e4"]'));
await sleep(500);
check('Investigar explica en prosa (centro, no solo números)',
  doc.body.textContent.includes('ocupa el centro'));
click(doc.querySelector('[data-square="e7"]')); click(doc.querySelector('[data-square="e5"]'));
await sleep(500);
check('Investigar: la respuesta rival también se explica',
  doc.querySelector('.explore-note').textContent.length > 30);
click(doc.querySelector('[data-action="explore-undo"]'));
check('Investigar: atrás una jugada', doc.querySelector('.explore-note').textContent.includes('centro'));
click(doc.querySelector('[data-action="explore-undo"]'));
check('Investigar: atrás hasta el inicio', doc.body.textContent.includes('Mueve cualquier pieza'));
click(doc.querySelector('[data-action="explore-redo"]'));
check('Investigar: adelante recupera la rama', doc.querySelector('.explore-note').textContent.includes('centro'));
// Otra rama desde aquí sin perder la anterior
click(doc.querySelector('[data-square="c7"]')); click(doc.querySelector('[data-square="c5"]'));
await sleep(500);
check('Investigar: rama nueva desde un nodo anterior', doc.querySelector('.explore-note').textContent.length > 20);
click(doc.querySelector('[data-action="explore-undo"]'));
click(doc.querySelector('[data-square="e7"]')); click(doc.querySelector('[data-square="e5"]'));
await sleep(300);
check('Investigar: la rama anterior se recupera al repetir la jugada', doc.querySelector('.explore-note').textContent.length > 30);
click(doc.querySelector('[data-action="explore-back"]'));
click(doc.querySelector('[data-action="exit-ask"]'));
click(doc.querySelector('[data-action="exit-confirm"]'));

// Test general mezclado desde Hoy
click(doc.querySelector('[data-tab="hoy"]'));
check('Botón de test general en Hoy', !!doc.querySelector('[data-action="mixed-test"]'));
click(doc.querySelector('[data-action="mixed-test"]'));
check('Test general: empieza directo en el tablero, sin pantalla ni Continuar, aviso discreto bajo el tablero',
  !!doc.querySelector('#board .board') && doc.body.textContent.includes('Ahora:') &&
  !doc.querySelector('[data-action="mixed-continue"]') && !doc.querySelector('.banner') &&
  ![...doc.querySelectorAll('button')].some(b => b.textContent.includes('Continuar')));
check('Test general: línea visible, contadores y tablero',
  !!doc.querySelector('.lesson-title') && doc.body.textContent.includes('POR HACER') &&
  doc.body.textContent.includes('Test general'));
check('Test: frase justo bajo el tablero, contadores después (v1.7.1)',
  (() => { const f=doc.querySelector('.phrasezone'), c=doc.querySelector('.counters');
    return f && c && (f.compareDocumentPosition(c) & 4); })());
click(doc.querySelector('[data-action="mixed-hint"]'));
check('Test general: pista cuenta como DUDA y muestra flecha sin salir del ejercicio',
  !!doc.querySelector('.arrows') && doc.body.textContent.includes('DUDA') && !!doc.querySelector('#board .board'));
// Recorrido posición a posición: acierto, error y pista sin pantalla
// intermedia, tablero siempre presente y sin banners que desplacen.
{
  const linesById = {};
  for (const c of DATA.courses) for (const sec of c.sections) for (const l of sec.lines) linesById[l.id] = l;
  const expectedMove = () => {
    const r = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1')).resume;
    const it = r.items[r.index]; const line = linesById[it.lineId];
    const g = new Chess(); let mv;
    for (let i = 0; i <= it.ply; i++) mv = g.move(line.moves[i]);
    return mv;
  };
  const boardTop = () => doc.querySelector('#board')?.offsetTop;
  const tops = new Set();
  const assertBoard = (label) => {
    tops.add(boardTop());
    check(`Test ${label}: tablero presente, sin banner ni Continuar`,
      !!doc.querySelector('#board .board') && !doc.querySelector('.banner') &&
      ![...doc.querySelectorAll('button')].some(b => b.textContent.includes('Continuar')));
  };
  assertBoard('inicio');
  // Posición actual (con pista ya pedida): acierto
  let mv = expectedMove();
  click(doc.querySelector(`[data-square="${mv.from}"]`)); click(doc.querySelector(`[data-square="${mv.to}"]`));
  assertBoard('tras acierto');
  await sleep(1100); assertBoard('siguiente tras acierto');
  // Error: otra jugada legal distinta de la esperada
  mv = expectedMove();
  const r2 = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1')).resume;
  const it2 = r2.items[r2.index]; const g2 = new Chess();
  for (let i = 0; i < it2.ply; i++) g2.move(linesById[it2.lineId].moves[i]);
  const wrong = g2.moves({ verbose: true }).find(m => m.san !== linesById[it2.lineId].moves[it2.ply]);
  click(doc.querySelector(`[data-square="${wrong.from}"]`)); click(doc.querySelector(`[data-square="${wrong.to}"]`));
  assertBoard('tras error');
  await sleep(2300); assertBoard('siguiente tras error');
  // Pista y acierto
  click(doc.querySelector('[data-action="mixed-hint"]'));
  assertBoard('tras pista');
  mv = expectedMove();
  click(doc.querySelector(`[data-square="${mv.from}"]`)); click(doc.querySelector(`[data-square="${mv.to}"]`));
  await sleep(1100); assertBoard('siguiente tras pista+acierto');
  check('Test: offsetTop del tablero constante en todo el recorrido', tops.size === 1);
}
click(doc.querySelector('[data-action="exit-ask"]'));
check('Test general: confirmación al salir', doc.body.textContent.includes('¿Seguro que quieres salir?'));
click(doc.querySelector('[data-action="exit-cancel"]'));
check('Cancelar salida vuelve al test', doc.body.textContent.includes('Test general') && !doc.body.textContent.includes('¿Seguro que quieres salir?'));


// ¿Qué apertura es? libre dentro de la Italiana + quiz + inverso
click(doc.querySelector('[data-action="exit-ask"]'));
click(doc.querySelector('[data-action="exit-confirm"]'));
click(doc.querySelector('[data-tab="aperturas"]'));
click([...doc.querySelectorAll('.card.opening')].find(e => e.textContent.includes('Italiana')));
check('Curso ofrece ¿Qué apertura es? y Juégala por su nombre',
  !!doc.querySelector('[data-action="namequiz-free"]') && !!doc.querySelector('[data-action="namequiz-reverse"]'));
click(doc.querySelector('[data-action="namequiz-free"]'));
check('Libre: tablero directo, sin pantalla intermedia, apertura y color visibles',
  !!doc.querySelector('#board .board') && doc.body.textContent.includes('¿Qué apertura es?') &&
  doc.body.textContent.includes('Apertura Italiana') && doc.body.textContent.includes('líneas posibles') &&
  !doc.querySelector('nav.bottom') && !!doc.querySelector('.actionbar'));
{
  const ital = DATA.courses.find(c => c.id === 'italiana');
  const lines = ital.sections.flatMap(x => x.lines);
  const resume = () => JSON.parse(window.localStorage.getItem('chess-cross-progress-v1')).resume;
  const boardTop = () => doc.querySelector('#board')?.offsetTop;
  const top0 = boardTop();
  // Jugada fuera del árbol: rechazada con aviso discreto, tablero quieto
  click(doc.querySelector('[data-square="d2"]')); click(doc.querySelector('[data-square="d4"]'));
  await sleep(200);
  check('Libre: jugada fuera del árbol rechazada sin mover el tablero',
    doc.body.textContent.includes('sale de las líneas de Apertura Italiana') &&
    boardTop() === top0 && resume().history.length === 0);
  const playSan = async (san) => {
    const g = new Chess(); for (const m of resume().history) g.move(m);
    const mv = g.move(san);
    click(doc.querySelector(`[data-square="${mv.from}"]`));
    click(doc.querySelector(`[data-square="${mv.to}"]`));
    await sleep(650);
  };
  const playFreeLine = async () => {
    for (let guard = 0; guard < 40; guard++) {
      if (doc.querySelectorAll('[data-action="namequiz-answer"]').length) return;
      const h = resume().history;
      if (h.length % 2 === 1) { await sleep(650); continue; } // rival pensando (blancas)
      const cands = lines.filter(l => h.every((m, i) => l.moves[i] === m));
      const allowed = [...new Set(cands.filter(l => l.moves.length > h.length).map(l => l.moves[h.length]))];
      if (!allowed.length) { await sleep(650); continue; }
      await playSan(allowed[0]);
    }
  };
  const correctLabel = () => {
    const h = resume().history;
    const line = lines.find(l => l.moves.length === h.length && h.every((m, i) => l.moves[i] === m))
      ?? lines.find(l => h.every((m, i) => l.moves[i] === m));
    return `Apertura Italiana · ${line.title}`;
  };
  await playFreeLine();
  check('Quiz: frase y opciones justo bajo el tablero, contadores al final (v1.7.1)',
    (() => { const f=doc.querySelector('.phrasezone'), o=doc.querySelector('.quiz-options'), c=doc.querySelector('.counters-slot');
      return f && o && c && (f.compareDocumentPosition(o) & 4) && (o.compareDocumentPosition(c) & 4); })());
  check('Libre: al final de la línea, quiz de nombre con 4 opciones y tablero final',
    doc.querySelectorAll('[data-action="namequiz-answer"]').length === 4 &&
    doc.body.textContent.includes('¿Cómo se llama?') && !!doc.querySelector('#board .board') &&
    boardTop() === top0);
  const wrongOpt = [...doc.querySelectorAll('[data-action="namequiz-answer"]')]
    .find(b => b.textContent.trim() !== correctLabel());
  click(wrongOpt);
  check('Quiz fallado: dice el nombre correcto y ofrece siguiente ronda sin menú',
    doc.body.textContent.includes('❌ Era ' + correctLabel()) &&
    !!doc.querySelector('[data-action="namequiz-next"]') && !!doc.querySelector('#board .board'));
  click(doc.querySelector('[data-action="namequiz-next"]'));
  await sleep(200);
  check('Siguiente ronda directa en el tablero', doc.body.textContent.includes('Ronda 2') &&
    !!doc.querySelector('#board .board') && !doc.querySelector('[data-action="namequiz-answer"]'));
  await playFreeLine();
  const rightOpt = [...doc.querySelectorAll('[data-action="namequiz-answer"]')]
    .find(b => b.textContent.trim() === correctLabel());
  click(rightOpt);
  check('Quiz acertado: feedback inmediato', doc.body.textContent.includes('✅ Exacto: ' + correctLabel()));
  click(doc.querySelector('[data-action="namequiz-next"]'));
  await sleep(200);
  // Al revés: la app nombra la línea y hay que jugarla
  click(doc.querySelector('[data-action="namequiz-switch"]'));
  await sleep(200);
  check('Inverso: la app nombra la apertura/variante a jugar',
    doc.body.textContent.includes('Juégala: Apertura Italiana'));
  const target = lines.find(l => l.id === resume().lineId);
  const g0 = new Chess();
  const wrongFirst = g0.moves().find(san => san !== target.moves[0]);
  await playSan(wrongFirst);
  check('Inverso: desviación rechazada con aviso, sin avanzar',
    doc.body.textContent.includes('Esa no es la jugada de esta línea') && resume().history.length === 0);
  await playSan(target.moves[0]);
  check('Inverso: jugada correcta y el rival responde según la línea',
    resume().history.length === 2 && resume().history[1] === target.moves[1]);
  click(doc.querySelector('[data-action="namequiz-back"]'));
  await sleep(200);
  check('Inverso: volver atrás deshace jugada y respuesta', resume().history.length === 0);
  click(doc.querySelector('[data-action="namequiz-hint"]'));
  check('Inverso: pista con flecha', !!doc.querySelector('.arrows'));
  for (let ply = 0; ply < target.moves.length; ply += 2) await playSan(target.moves[ply]);
  check('Inverso: línea completa con tablero final y siguiente ronda',
    doc.body.textContent.includes('Línea completa') && !!doc.querySelector('#board .board') &&
    !!doc.querySelector('[data-action="namequiz-next"]'));
  click(doc.querySelector('[data-action="exit-ask"]'));
  check('¿Qué apertura es?: confirmación al salir', doc.body.textContent.includes('¿Seguro que quieres salir?'));
  click(doc.querySelector('[data-action="exit-cancel"]'));
  check('Cancelar salida vuelve al modo', doc.body.textContent.includes('Juégala:'));
}

{
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const v16 = css.slice(css.indexOf('v1.6'));
  check('Textos: sin scroll interno ni recorte de título/frase (v1.6)',
    v16.includes('.phrasezone{height:auto') && v16.includes('overflow:visible') &&
    v16.includes('.lesson-title{height:auto') && !v16.includes('overflow-y:auto'));
  const v171 = css.slice(css.indexOf('v1.7.1'));
  check('Textos pegados al tablero: sin zona reservada ni márgenes grandes (v1.7.1)',
    v171.includes('.phrasezone{min-height:0') && v171.includes('.lesson-phrase{margin:6px') &&
    v171.includes('.feedback,.deviation,.book{margin:6px'));
  check('Textos: tablero dimensionado por alto (libro/investigar/quiz)',
    v16.includes('.book-lesson .boardwrap.lesson-board') &&
    v16.includes('.quiz-ask .boardwrap.lesson-board') && v16.includes('100dvh'));
}
{
  // Sesión 5/10/20: UNA apertura. Empieza aprendiendo/siguiendo una línea
  // de Mis aperturas, nunca con puzzles fallados ni posiciones sueltas;
  // después, repasos solo de esa apertura. Repaso sin giro + Continuar fijo.
  const dom2 = new JSDOM('<!doctype html><body><div id="app"></div></body>', {
    url: 'http://localhost/chess-cross/', runScripts: 'dangerously', pretendToBeVisual: true });
  const w2 = dom2.window;
  const fenB = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'; // mueven negras, esperado ...d6
  const rec = (key, label, lapses=2) => ({ key, fen: fenB, expected: 'd6', label, ease: 2.5, interval: 0, due: Date.now() - 1000, reps: 0, lapses, lastError: 'e6' });
  w2.localStorage.setItem('chess-cross-progress-v1', JSON.stringify({
    version: 1, days: [], lichessUser: '', myOpenings: ['caro-kann'],
    lineState: { 'ck-advance': { stage: 'guiada', guidedDone: 1, practiceRuns: 0, cleanRuns: 0 }, 'ck-classical': { stage: 'dominada', guidedDone: 1, practiceRuns: 2, cleanRuns: 2 } },
    stats: { correct: 0, wrong: 0, puzzlesSolved: 0, puzzlesTried: 0, puzzleRating: 1500, endgamesDone: [], linesDone: [] },
    srs: {
      'puzzle:p01': rec('puzzle:p01', 'Puzzle mate', 5),
      'italiana:it-main:0': rec('italiana:it-main:0', 'Italiana repaso ajeno'),
      'caro-kann:ck-classical:1': rec('caro-kann:ck-classical:1', 'Caro-Kann repaso propio'),
    } }));
  w2.eval(bundle);
  const d2 = w2.document;
  const click2 = (el) => el.dispatchEvent(new w2.MouseEvent('click', { bubbles: true }));
  check('Hoy: test general aparte de la sesión', d2.body.textContent.includes('aparte de la sesión'));
  click2(d2.querySelector('[data-action="session"][data-min="5"]'));
  await sleep(800);
  check('Sesión: empieza siguiendo línea de su apertura, sin puzzle ni repaso suelto',
    d2.body.textContent.includes('Caro-Kann') && d2.body.textContent.includes('Variación del Avance') &&
    !d2.body.textContent.includes('Puzzle mate') && !d2.body.textContent.includes('Repaso espaciado'));
  // Juega la línea entera (negras) para llegar al repaso de la sesión.
  const ckAdv = DATA.courses[1].sections.flatMap(x=>x.lines).find(l=>l.id==='ck-advance');
  const g2 = new Chess(); const userMoves2 = [];
  ckAdv.moves.forEach((san,i)=>{ const mv=g2.move(san); if(i%2===1) userMoves2.push([mv.from,mv.to]); });
  for (const [from,to] of userMoves2) {
    click2(d2.querySelector(`[data-square="${from}"]`));
    click2(d2.querySelector(`[data-square="${to}"]`));
    await sleep(700);
  }
  await sleep(800);
  check('Sesión: tras la línea, Siguiente ejercicio (repaso de la misma apertura)',
    !!d2.querySelector('[data-action="next-in-queue"]'));
  click2(d2.querySelector('[data-action="next-in-queue"]'));
  await sleep(300);
  const orient0 = d2.querySelector('#board .board')?.dataset.orientation;
  check('Sesión: repaso solo de esa apertura (ni puzzle ni Italiana), orientado a negras',
    d2.body.textContent.includes('Caro-Kann repaso propio') &&
    !d2.body.textContent.includes('Puzzle mate') && !d2.body.textContent.includes('Italiana repaso') &&
    orient0 === 'b' && !!d2.querySelector('.actionbar .btn[disabled]'));
  click2(d2.querySelector('[data-square="d7"]')); click2(d2.querySelector('[data-square="d6"]'));
  await sleep(300);
  const orient1 = d2.querySelector('#board .board')?.dataset.orientation;
  check('Repaso: tras acertar el tablero NO se gira y Continuar está en la barra flotante',
    orient1 === 'b' && d2.body.textContent.includes('Correcta') &&
    d2.querySelector('.actionbar [data-action="review-next"]')?.textContent.includes('Continuar') &&
    !d2.querySelector('nav.bottom'));
}
{
  // Puzzles: el fallado reaparece con prioridad dentro de Puzzles y al
  // fallar dice el primer movimiento correcto + solución completa.
  const dom3 = new JSDOM('<!doctype html><body><div id="app"></div></body>', {
    url: 'http://localhost/chess-cross/', runScripts: 'dangerously', pretendToBeVisual: true });
  const w3 = dom3.window;
  w3.localStorage.setItem('chess-cross-progress-v1', JSON.stringify({
    version: 1, days: [], lichessUser: '', lineState: {}, myOpenings: [],
    stats: { correct: 0, wrong: 0, puzzlesSolved: 0, puzzlesTried: 0, puzzleRating: 1500, endgamesDone: [], linesDone: [] },
    srs: {
      'puzzle:p09': { key: 'puzzle:p09', fen: 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', expected: 'Nc7+', label: 'Puzzle horquilla', ease: 2.0, interval: 0, due: Date.now() - 1000, reps: 0, lapses: 3 },
      'puzzle:p19': { key: 'puzzle:p19', fen: '4k3/8/8/1N6/2q5/8/8/4K3 w - - 0 1', expected: 'Nd6+', label: 'Puzzle horquilla', ease: 2.6, interval: 30, due: Date.now() + 30*86400000, reps: 3, lapses: 0 },
    } }));
  w3.eval(bundle);
  const d3 = w3.document;
  const click3 = (el) => el.dispatchEvent(new w3.MouseEvent('click', { bubbles: true }));
  click3(d3.querySelector('[data-tab="puzzles"]'));
  await sleep(400);
  click3(d3.querySelector('[data-action="ptheme"][data-v="horquilla"]'));
  click3(d3.querySelector('[data-action="puzzle-random"]'));
  await sleep(400);
  check('Puzzles: el fallado vencido reaparece con prioridad en su tema',
    d3.body.textContent.includes('Horquilla real'));
  click3(d3.querySelector('[data-square="b5"]')); click3(d3.querySelector('[data-square="a3"]'));
  await sleep(300);
  check('Puzzle fallado: dice el primer movimiento correcto y ofrece solución completa',
    d3.body.textContent.includes('El primer movimiento correcto era') &&
    d3.body.textContent.includes('Nc7+') &&
    !!d3.querySelector('.actionbar [data-action="puzzle-full-solution"]') &&
    !!d3.querySelector('.actionbar [data-action="puzzle-random"]'));
  click3(d3.querySelector('[data-action="puzzle-full-solution"]'));
  check('Puzzle fallado: solución completa visible bajo el tablero',
    d3.body.textContent.includes('Solución completa') && d3.body.textContent.includes('Nxa8') &&
    !!d3.querySelector('#board .board'));
}
console.log(fails ? `${fails} fallos` : '✓ Smoke test completo OK');
process.exit(fails ? 1 : 0);
