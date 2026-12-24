// Smoke test: ejecuta el bundle real de dist/ en jsdom y simula toques.
import { JSDOM } from 'jsdom';
import { readFileSync, readdirSync } from 'node:fs';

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
check('Catálogo con 24 aperturas y mini-tableros', doc.querySelectorAll('.card.opening').length === 24 && doc.querySelectorAll('.board.mini').length === 24);
check('Piezas SVG cburnett en mini-tableros', !!doc.querySelector('img.piece-img[src*="piece/"]'));
click([...doc.querySelectorAll('.card.opening')].find(e => e.textContent.includes('Italiana')));
check('Curso Italiana con método Aprender/Practicar', doc.body.textContent.includes('Giuoco Pianissimo') && doc.body.textContent.includes('Aprender') && doc.body.textContent.includes('Practicar'));

// Modo guiado: flecha + explicación, sin castigo
click(doc.querySelector('[data-action="train"][data-mode="guided"]'));
check('Modo guiado claro en UI con flecha', doc.body.textContent.includes('Aprender guiado') && !!doc.querySelector('.arrows') && doc.body.textContent.includes('La jugada es'));
click(doc.querySelector('[data-square="d2"]'));
click(doc.querySelector('[data-square="d4"]'));
check('Fallo guiado sin castigo', doc.body.textContent.includes('sin prisa'));
let saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1') ?? '{"srs":{}}');
check('Fallo guiado NO entra en SRS', !Object.values(saved.srs ?? {}).some(r => r.lapses >= 1));
click(doc.querySelector('[data-square="e2"]'));
click(doc.querySelector('[data-square="e4"]'));
// Sin parpadeo: una sola pieza en destino, deslizándose sobre su propio nodo,
// sin clones .anim-piece ni pieza oculta.
const e4imgs = doc.querySelectorAll('[data-sq="e4"] img.piece-img');
check('Movimiento sin parpadeo: una sola pieza, sin clon ni ocultación',
  e4imgs.length === 1 && e4imgs[0].classList.contains('sliding') &&
  !doc.querySelector('.anim-piece') && e4imgs[0].style.visibility !== 'hidden' &&
  doc.querySelectorAll('#board img.piece-img').length === 32);
await sleep(700);
check('Guiado avanza y rival responde', doc.body.textContent.includes('Paso 3 de'));
check('Resaltado salida/llegada del rival (e7→e5)', doc.querySelector('.sq.last-from')?.dataset.sq === 'e7' && doc.querySelector('.sq.last-to')?.dataset.sq === 'e5');
for (let i = 0; i < 40 && !doc.body.textContent.includes('Practicarla ahora'); i++) {
  const btn = doc.querySelector('[data-action="guided-next"]');
  if (btn) click(btn);
  await sleep(550);
}
check('Línea guiada completada y ofrece practicar', doc.body.textContent.includes('Línea aprendida guiada') && doc.body.textContent.includes('Practicarla ahora'));
check('Fin de lección conserva el tablero con la posición final', !!doc.querySelector('#board .board:not(.mini)') && doc.body.textContent.includes('Posición final') && !!doc.querySelector('[data-action="analysis-fen"]') && !!doc.querySelector('.sq.last-to'));
saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Estado línea = guiada', Object.values(saved.lineState ?? {}).some(s => s.stage === 'guiada'));

// Modo práctica: de memoria, fallo -> flecha + SRS
click([...doc.querySelectorAll('[data-action="train"]')].find(e => e.textContent.includes('Practicarla ahora')));
check('Modo práctica claro sin flecha previa', doc.body.textContent.includes('Practicar de memoria') && !doc.querySelector('.arrows'));
click(doc.querySelector('[data-square="e2"]'));
click(doc.querySelector('[data-square="e4"]'));
await sleep(700);
check('Práctica: jugada correcta aceptada', doc.body.textContent.includes('Jugada 3 de'));
click(doc.querySelector('[data-square="d2"]'));
click(doc.querySelector('[data-square="d4"]'));
check('Fallo en práctica muestra flecha y explicación', doc.body.textContent.includes('no forma parte de esta apertura') && !!doc.querySelector('.arrows'));
saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Error de práctica guardado en SRS', Object.values(saved.srs).some(r => r.lapses === 1));
click(doc.querySelector('[data-action="retry"]'));
click(doc.querySelector('[data-square="g1"]'));
click(doc.querySelector('[data-square="f3"]'));
await sleep(700);
check('Tras repetir, la línea avanza', doc.body.textContent.includes('Jugada 5 de'));

// Libro + alternativa válida + Mis aperturas + análisis
click(doc.querySelector('[data-action="course"]'));
check('Camino con nodos en el curso', !!doc.querySelector('.path .node'));
click(doc.querySelector('[data-action="my-toggle"]'));
saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Mis aperturas guarda la Italiana', (saved.myOpenings ?? []).includes('italiana'));
click(doc.querySelector('[data-action="train"][data-mode="guided"]'));
click(doc.querySelector('[data-action="book-toggle"]'));
await sleep(300);
check('Libro jugada a jugada con texto progresivo', doc.body.textContent.includes('El libro de la línea') && doc.querySelector('#book-text').textContent.length > 10);
click(doc.querySelector('[data-action="book-next"]'));
check('Libro avanza de jugada', doc.body.textContent.includes('1… e5'));
click(doc.querySelector('[data-square="e2"]')); click(doc.querySelector('[data-square="e4"]'));
await sleep(700);
click(doc.querySelector('[data-square="g1"]')); click(doc.querySelector('[data-square="f3"]'));
await sleep(700);
click(doc.querySelector('[data-square="f1"]')); click(doc.querySelector('[data-square="c4"]'));
await sleep(700);
// En ply 6 la principal es c3; d3 es alternativa buena -> oferta de cambio
click(doc.querySelector('[data-square="d2"]')); click(doc.querySelector('[data-square="d3"]'));
check('Alternativa válida valorada y oferta de cambio', doc.body.textContent.includes('es una jugada de esta apertura') && !!doc.querySelector('[data-action="alt-accept"]'));
click(doc.querySelector('[data-action="alt-accept"]'));
await sleep(700);
check('Cambio de línea aceptado y rival responde', doc.body.textContent.includes('vía d3'));
click(doc.querySelector('[data-tab="hoy"]'));
check('Mis aperturas visible en Hoy', doc.body.textContent.includes('Mis aperturas') && doc.body.textContent.includes('Seguir donde iba'));
click(doc.querySelector('[data-action="analysis"]'));
check('Análisis con barra de evaluación y motor automático', !!doc.querySelector('.evalbar') && doc.body.textContent.includes('Motor automático') && doc.body.textContent.includes('MultiPV'));
click(doc.querySelector('[data-square="e2"]')); click(doc.querySelector('[data-square="e4"]'));
check('Análisis: resaltado salida/llegada e2→e4', doc.querySelector('.sq.last-from')?.dataset.sq === 'e2' && doc.querySelector('.sq.last-to')?.dataset.sq === 'e4');
click(doc.querySelector('[data-tab="puzzles"]'));
check('20 puzzles listados', doc.querySelectorAll('.card.opening').length === 20);
click(doc.querySelector('[data-action="puzzle"]'));
click(doc.querySelector('[data-square="d1"]'));
click(doc.querySelector('[data-square="d8"]'));
check('Puzzle de mate resuelto', doc.body.textContent.includes('Resuelto'));
check('Puzzle: tablero se queda y resaltado d1→d8', !!doc.querySelector('#board .board') && doc.querySelector('.sq.last-from')?.dataset.sq === 'd1' && doc.querySelector('.sq.last-to')?.dataset.sq === 'd8');
click(doc.querySelector('[data-tab="finales"]'));
check('6 finales listados', doc.querySelectorAll('.card.opening').length === 6);
click(doc.querySelector('[data-tab="mas"]'));
check('Más: stats, importación Lichess real y exportar',
  doc.body.textContent.includes('Posiciones donde más fallas') &&
  doc.body.textContent.includes('Importar y analizar mis partidas') &&
  !!doc.querySelector('[data-action="lichess-import"]') &&
  doc.body.textContent.includes('Exportar progreso'));

console.log(fails ? `${fails} fallos` : '✓ Smoke test completo OK');
process.exit(fails ? 1 : 0);
