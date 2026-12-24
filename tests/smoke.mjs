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
click([...doc.querySelectorAll('.card.opening')].find(e => e.textContent.includes('Italiana')));
check('Curso Italiana con secciones', doc.body.textContent.includes('Giuoco Pianissimo') && doc.body.textContent.includes('Líneas castigo'));
click(doc.querySelector('[data-action="train"]'));
check('Tablero de entrenamiento con coordenadas', !!doc.querySelector('#board .board') && doc.body.textContent.includes('Tu turno'));
// Jugar e2-e4 (correcta en la línea principal)
click(doc.querySelector('[data-square="e2"]'));
click(doc.querySelector('[data-square="e4"]'));
await sleep(700); // respuesta del rival e5
check('Jugada correcta aceptada y rival responde', doc.body.textContent.includes('Jugada 3 de'));
// Jugar una incorrecta: Nf3 es la esperada; jugar d4
click(doc.querySelector('[data-square="d2"]'));
click(doc.querySelector('[data-square="d4"]'));
check('Fallo muestra flecha y explicación', doc.body.textContent.includes('no es la del repertorio') && !!doc.querySelector('.arrows'));
const saved = JSON.parse(window.localStorage.getItem('chess-cross-progress-v1'));
check('Error guardado en repaso espaciado', Object.values(saved.srs).some(r => r.lapses === 1));
click(doc.querySelector('[data-action="retry"]'));
click(doc.querySelector('[data-square="g1"]'));
click(doc.querySelector('[data-square="f3"]'));
await sleep(700);
check('Tras repetir, la línea avanza', doc.body.textContent.includes('Jugada 5 de'));
click(doc.querySelector('[data-tab="puzzles"]'));
check('20 puzzles listados', doc.querySelectorAll('.card.opening').length === 20);
click(doc.querySelector('[data-action="puzzle"]'));
click(doc.querySelector('[data-square="d1"]'));
click(doc.querySelector('[data-square="d8"]'));
check('Puzzle de mate resuelto', doc.body.textContent.includes('Resuelto'));
click(doc.querySelector('[data-tab="finales"]'));
check('6 finales listados', doc.querySelectorAll('.card.opening').length === 6);
click(doc.querySelector('[data-tab="mas"]'));
check('Más: stats, Lichess y exportar', doc.body.textContent.includes('Posiciones donde más fallas') && doc.body.textContent.includes('Lichess') && doc.body.textContent.includes('Exportar progreso'));

console.log(fails ? `${fails} fallos` : '✓ Smoke test completo OK');
process.exit(fails ? 1 : 0);
