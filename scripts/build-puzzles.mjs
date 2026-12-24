#!/usr/bin/env node
/**
 * build-puzzles.mjs — genera public/puzzles.json desde la base abierta de
 * puzzles de Lichess (CC0): https://database.lichess.org/lichess_db_puzzle.csv.zst
 *
 * Uso:
 *   node scripts/build-puzzles.mjs                  # descarga en streaming y genera
 *   node scripts/build-puzzles.mjs --count 10000    # nº de puzzles (def. 10000)
 *   node scripts/build-puzzles.mjs --input /tmp/lichess_db_puzzle.csv.zst
 *   node scripts/build-puzzles.mjs --input /tmp/lichess_db_puzzle.csv
 *   node scripts/build-puzzles.mjs --out public/puzzles.json
 *
 * La descarga se procesa en streaming (https + zstd de node:zlib): nunca se
 * guarda el CSV completo (~311 MB comprimido, ~1,18 GB descomprimido) en el
 * repo. Si la conexión a una sola vía va lenta, se puede descargar el .zst
 * por rangos en paralelo a /tmp (p. ej. aria2c -x 16) y pasar --input.
 * Requiere Node >= 22.15 (zlib.createZstdDecompress) y chess.js (dependencia
 * de la app) para validar cada puzzle seleccionado.
 *
 * Formato de salida (compacto, pensado para fetch + parseo directo):
 *   {
 *     "v": 1,
 *     "source": "Lichess puzzle database (CC0) https://database.lichess.org/",
 *     "fields": ["id", "fen", "moves", "rating", "theme"],
 *     "puzzles": [ [id, fen, moves, rating, theme], ... ]
 *   }
 *   - id:     PuzzleId de Lichess (también sirve para enlazar a
 *             https://lichess.org/training/<id>).
 *   - fen:    posición ANTES de la jugada del rival (así viene en Lichess).
 *   - moves:  solución completa en UCI separada por espacios, alternando y
 *             empezando por el rival: moves[0] es la jugada del rival que
 *             crea la posición del puzzle; las jugadas que debe encontrar el
 *             jugador son moves[1], moves[3], moves[5] y las respuestas del
 *             rival moves[2], moves[4]. Para presentarlo: aplicar moves[0]
 *             sobre fen y pedir moves[1] (luego moves[3], moves[5]).
 *   - rating: rating Glicko del puzzle en Lichess.
 *   - theme:  etiqueta corta en español (tema principal; ver THEME_LABELS).
 *
 * Este formato sustituye a los 20 puzzles escritos a mano de src/data.json
 * (objetos {id,title,rating,theme,fen,solution SAN,idea}): aquellos no se
 * incluyen porque su fen ya es la posición del jugador y su solución va en
 * SAN sin jugada inicial del rival; mezclarlos obligaría a dos rutas de
 * código. Quedan en data.json hasta que main.ts pase a leer puzzles.json.
 *
 * Selección (determinista: misma entrada -> misma salida):
 *   - 1-3 jugadas del jugador (2, 4 o 6 semijugadas en Moves).
 *   - Rating 600-2400, repartido en 9 bandas de 200 con cuota casi uniforme.
 *   - Calidad: Popularity >= 88, NbPlays >= 300, RatingDeviation <= 95.
 *     Dentro de cada banda se prefiere mayor popularidad y más partidas,
 *     con topes por tema, por longitud y para la familia mate (<= 45 % de
 *     la banda: sin tope, la popularidad la llevaría a ~50-67 %) para que
 *     haya variedad táctica y no solo mates.
 *   - La unicidad de la solución es la que garantiza el generador de
 *     Lichess (cada puzzle se construye con una única jugada ganadora);
 *     aquí se verifica con chess.js que toda la línea es legal, que los
 *     temas de mate terminan en mate (y mateInN coincide con la longitud)
 *     y que ninguna línea acaba en ahogado.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { Chess } from 'chess.js';

const DEFAULT_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const APP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Filtros de calidad / rango.
const MIN_RATING = 600;
const MAX_RATING = 2400;
const BAND_WIDTH = 200;
const MIN_POPULARITY = 93;
const MIN_PLAYS = 1000;
const MAX_RATING_DEVIATION = 90;
// Candidatos que se retienen por banda antes de la selección fina.
const POOL_PER_BAND = 6000;

// Tema principal: se recorre esta lista en orden y gana la primera etiqueta
// presente en Themes. Lo específico (mate en N, tácticas) va antes que lo
// genérico (pieza colgada, fase de la partida, ventaja).
const THEME_LABELS = [
  // Patrones de mate con nombre propio antes que mateInN: la longitud se
  // deduce de moves, el patrón es el tema que se entrena.
  ['backRankMate', 'última fila'],
  ['smotheredMate', 'mate de la coz'],
  ['operaMate', 'mate de la ópera'],
  ['arabianMate', 'mate árabe'],
  ['anastasiaMate', 'mate de Anastasia'],
  ['bodenMate', 'mate de Boden'],
  ['morphysMate', 'mate de Morphy'],
  ['pillsburysMate', 'mate de Pillsbury'],
  ['vukovicMate', 'mate de Vukovic'],
  ['hookMate', 'mate del gancho'],
  ['epauletteMate', 'charreteras'],
  ['dovetailMate', 'cola de milano'],
  ['swallowstailMate', 'cola de golondrina'],
  ['triangleMate', 'mate triangular'],
  ['cornerMate', 'mate en la esquina'],
  ['balestraMate', 'mate balestra'],
  ['doubleBishopMate', 'mate de alfiles'],
  ['mateIn1', 'mate en 1'],
  ['mateIn2', 'mate en 2'],
  ['mateIn3', 'mate en 3'],
  ['mate', 'mate'],
  ['fork', 'tenedor'],
  ['pin', 'clavada'],
  ['skewer', 'enfilada'],
  ['discoveredCheck', 'jaque descubierto'],
  ['discoveredAttack', 'descubierta'],
  ['doubleCheck', 'doble jaque'],
  ['xRayAttack', 'rayos X'],
  ['sacrifice', 'sacrificio'],
  ['deflection', 'desviación'],
  ['attraction', 'atracción'],
  ['clearance', 'despeje'],
  ['interference', 'interferencia'],
  ['collinearMove', 'colineal'],
  ['intermezzo', 'intermedia'],
  ['quietMove', 'tranquila'],
  ['zugzwang', 'zugzwang'],
  ['defensiveMove', 'defensa'],
  ['capturingDefender', 'capturar defensor'],
  ['trappedPiece', 'pieza atrapada'],
  ['hangingPiece', 'pieza colgada'],
  ['promotion', 'coronación'],
  ['underPromotion', 'subcoronación'],
  ['advancedPawn', 'peón avanzado'],
  ['enPassant', 'al paso'],
  ['castling', 'enroque'],
  ['exposedKing', 'rey expuesto'],
  ['attackingF2F7', 'ataque a f2/f7'],
  ['kingsideAttack', 'ataque flanco rey'],
  ['queensideAttack', 'ataque flanco dama'],
  ['pawnEndgame', 'final de peones'],
  ['rookEndgame', 'final de torres'],
  ['bishopEndgame', 'final de alfiles'],
  ['knightEndgame', 'final de caballos'],
  ['queenEndgame', 'final de damas'],
  ['queenRookEndgame', 'final dama y torre'],
  ['crushing', 'ventaja decisiva'],
  ['advantage', 'ventaja'],
  ['equality', 'igualdad'],
  ['endgame', 'final'],
  ['middlegame', 'medio juego'],
  ['opening', 'apertura'],
];

function parseArgs(argv) {
  const args = { count: 10000, input: null, url: DEFAULT_URL, out: path.join(APP_DIR, 'public', 'puzzles.json') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--count') args.count = Number(argv[++i]);
    else if (a === '--input') args.input = argv[++i];
    else if (a === '--url') args.url = argv[++i];
    else if (a === '--out') args.out = path.resolve(argv[++i]);
    else throw new Error(`Argumento desconocido: ${a}`);
  }
  if (!Number.isInteger(args.count) || args.count < 1) throw new Error('--count debe ser un entero positivo');
  return args;
}

function bandIndex(rating) {
  return Math.min(
    Math.floor((MAX_RATING - MIN_RATING) / BAND_WIDTH) - 1,
    Math.floor((rating - MIN_RATING) / BAND_WIDTH),
  );
}
const BAND_COUNT = Math.floor((MAX_RATING - MIN_RATING) / BAND_WIDTH); // 9

function primaryTheme(themes) {
  const set = new Set(themes);
  for (const [key, label] of THEME_LABELS) if (set.has(key)) return label;
  return 'táctica';
}

// Calidad dentro de la banda: popularidad manda; las partidas desempatan
// (log10 para que un puzzle viral no aplaste a uno mejor valorado).
function score(popularity, nbPlays) {
  return popularity + 4 * Math.log10(nbPlays);
}

async function openInput(args) {
  if (args.input) {
    const raw = createReadStream(args.input);
    return args.input.endsWith('.zst') ? raw.pipe(zlib.createZstdDecompress()) : raw;
  }
  const res = await new Promise((resolve, reject) => {
    https.get(args.url, resolve).on('error', reject);
  });
  if (res.statusCode !== 200) throw new Error(`Descarga fallida: HTTP ${res.statusCode} en ${args.url}`);
  console.error(`Descargando ${args.url} (${(Number(res.headers['content-length']) / 1e6).toFixed(0)} MB, streaming)…`);
  return res.pipe(zlib.createZstdDecompress());
}

/** Lee el CSV en streaming y retiene los mejores candidatos por banda. */
async function collectCandidates(args) {
  const pools = Array.from({ length: BAND_COUNT }, () => []);
  const stats = { scanned: 0, eligible: 0, eligibleByBand: Array(BAND_COUNT).fill(0) };
  const rl = readline.createInterface({ input: await openInput(args), crlfDelay: Infinity });
  let header = null;
  for await (const line of rl) {
    if (!line) continue;
    if (!header) {
      header = line.split(',');
      const expected = ['PuzzleId', 'FEN', 'Moves', 'Rating', 'RatingDeviation', 'Popularity', 'NbPlays', 'Themes'];
      if (!expected.every((name, i) => header[i] === name)) {
        throw new Error(`Cabecera CSV inesperada: ${line}`);
      }
      continue;
    }
    stats.scanned++;
    // Ningún campo de las 8 primeras columnas contiene comas.
    const f = line.split(',');
    if (f.length < 8) continue;
    const [id, fen, moves, ratingS, rdS, popS, playsS, themesS] = f;
    const moveCount = moves.split(' ').length;
    if (moveCount !== 2 && moveCount !== 4 && moveCount !== 6) continue; // 1-3 del jugador
    const rating = Number(ratingS);
    if (!(rating >= MIN_RATING && rating <= MAX_RATING)) continue;
    if (Number(popS) < MIN_POPULARITY) continue;
    if (Number(playsS) < MIN_PLAYS) continue;
    if (Number(rdS) > MAX_RATING_DEVIATION) continue;
    const band = bandIndex(rating);
    stats.eligible++;
    stats.eligibleByBand[band]++;
    const themes = themesS.split(' ');
    pools[band].push({
      id,
      fen,
      moves,
      rating,
      theme: primaryTheme(themes),
      isMate: themes.includes('mate'),
      mateIn: themes.includes('mateIn1') ? 1 : themes.includes('mateIn2') ? 2 : themes.includes('mateIn3') ? 3 : 0,
      playerMoves: moveCount / 2,
      score: score(Number(popS), Number(playsS)),
    });
    // Recorte periódico para no acumular cientos de miles de candidatos.
    if (pools[band].length >= POOL_PER_BAND * 2) {
      pools[band].sort(byScoreThenId);
      pools[band].length = POOL_PER_BAND;
    }
  }
  for (const pool of pools) {
    pool.sort(byScoreThenId);
    if (pool.length > POOL_PER_BAND) pool.length = POOL_PER_BAND;
  }
  return { pools, stats };
}

function byScoreThenId(a, b) {
  return b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Valida un candidato con chess.js. Devuelve la tupla compacta o null.
 * Comprueba: FEN válido, línea UCI completa legal, tras la jugada del rival
 * hay partida (ni mate ni ahogado), el final no es ahogado, y si el tema es
 * mate la línea termina en mate en el nº de jugadas anunciado. Si termina
 * en mate sin venir etiquetado, se reetiqueta como «mate».
 */
function validate(c) {
  let game;
  try {
    game = new Chess(c.fen);
  } catch {
    return null;
  }
  const ucis = c.moves.split(' ');
  for (let i = 0; i < ucis.length; i++) {
    const uci = ucis[i];
    try {
      game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return null;
    }
    if (i === 0 && (game.isCheckmate() || game.isStalemate())) return null;
  }
  if (game.isStalemate()) return null;
  const endsInMate = game.isCheckmate();
  if (c.isMate && !endsInMate) return null;
  if (c.mateIn && c.mateIn !== c.playerMoves) return null;
  const theme = endsInMate && !c.isMate ? 'mate' : c.theme;
  return [c.id, c.fen, c.moves, c.rating, theme];
}

/**
 * Selección por banda: por orden de calidad, con topes de variedad
 * (ningún tema > 25 % de la banda, familia mate <= 45 %, puzzles de
 * 1 jugada <= 35 %). Si los topes dejan la cuota sin cubrir, se relajan en pasadas
 * sucesivas; si aun así falta, se completa con bandas vecinas.
 */
function selectFromPool(pool, quota, taken) {
  const picked = [];
  const themeCount = new Map();
  let oneMove = 0;
  let mates = 0;
  const caps = [
    { theme: Math.ceil(quota * 0.25), oneMove: Math.ceil(quota * 0.35), mates: Math.ceil(quota * 0.45) },
    { theme: Math.ceil(quota * 0.4), oneMove: Math.ceil(quota * 0.55), mates: Math.ceil(quota * 0.6) },
    { theme: Infinity, oneMove: Infinity, mates: Infinity },
  ];
  for (const cap of caps) {
    for (const c of pool) {
      if (picked.length >= quota) break;
      if (taken.has(c.id)) continue;
      if ((themeCount.get(c.theme) ?? 0) >= cap.theme) continue;
      if (c.playerMoves === 1 && oneMove >= cap.oneMove) continue;
      if (c.isMate && mates >= cap.mates) continue;
      const tuple = validate(c);
      taken.add(c.id); // válido o no, no se reintenta
      if (!tuple) continue;
      picked.push(tuple);
      themeCount.set(c.theme, (themeCount.get(c.theme) ?? 0) + 1);
      if (c.playerMoves === 1) oneMove++;
      if (c.isMate) mates++;
    }
    if (picked.length >= quota) break;
  }
  return picked;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { pools, stats } = await collectCandidates(args);
  console.error(`Escaneados ${stats.scanned} puzzles; elegibles ${stats.eligible} ` +
    `(por banda: ${stats.eligibleByBand.join(', ')})`);

  const baseQuota = Math.floor(args.count / BAND_COUNT);
  const quotas = Array.from({ length: BAND_COUNT }, (_, i) => baseQuota + (i < args.count % BAND_COUNT ? 1 : 0));
  const taken = new Set();
  const perBand = pools.map((pool, i) => selectFromPool(pool, quotas[i], taken));

  // Completar desde cualquier banda si alguna no llegó a su cuota.
  let total = perBand.reduce((n, b) => n + b.length, 0);
  if (total < args.count) {
    const rest = pools.flat().sort(byScoreThenId);
    const extra = selectFromPool(rest, args.count - total, taken);
    perBand[BAND_COUNT - 1].push(...extra);
    total += extra.length;
  }
  if (total < args.count) {
    throw new Error(`Solo se pudieron seleccionar ${total} de ${args.count} puzzles con estos filtros`);
  }

  const puzzles = perBand.flat().sort((a, b) => a[3] - b[3] || (a[0] < b[0] ? -1 : 1));
  const out = {
    v: 1,
    source: 'Lichess puzzle database (CC0) https://database.lichess.org/',
    fields: ['id', 'fen', 'moves', 'rating', 'theme'],
    puzzles,
  };
  await mkdir(path.dirname(args.out), { recursive: true });
  const tmp = `${args.out}.tmp`;
  await new Promise((resolve, reject) => {
    const ws = createWriteStream(tmp);
    ws.on('error', reject);
    ws.end(JSON.stringify(out), resolve);
  });
  await rename(tmp, args.out);
  const { size } = await stat(args.out);

  // Resumen para el log (stderr) y para quien regenere el archivo.
  const byTheme = new Map();
  const byLength = [0, 0, 0];
  for (const [, , moves, , theme] of puzzles) {
    byTheme.set(theme, (byTheme.get(theme) ?? 0) + 1);
    byLength[moves.split(' ').length / 2 - 1]++;
  }
  console.error(`Generado ${args.out}: ${puzzles.length} puzzles, ${(size / 1e6).toFixed(2)} MB`);
  console.error(`Por banda (${MIN_RATING}-${MAX_RATING} de ${BAND_WIDTH} en ${BAND_WIDTH}): ${perBand.map((b) => b.length).join(', ')}`);
  console.error(`Jugadas del jugador 1/2/3: ${byLength.join(' / ')}`);
  console.error(`Temas (${byTheme.size}): ${[...byTheme.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(', ')}`);
  console.error(`Rating min/max: ${puzzles[0][3]} / ${puzzles[puzzles.length - 1][3]}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
