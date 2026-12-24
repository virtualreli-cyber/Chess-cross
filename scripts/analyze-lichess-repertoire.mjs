#!/usr/bin/env node
// Analiza las partidas públicas de un usuario de Lichess y genera un
// repertorio recomendado en JSON, mapeado a los ids de src/data.json
// (catalog/courses) cuando la apertura existe allí.
//
// Uso:
//   node scripts/analyze-lichess-repertoire.mjs <usuario-lichess> [--out salida.json]
//
// Cuando Israel dé su usuario de Lichess, ejecutarlo así (sin contraseña
// ni OAuth: solo se leen partidas públicas por la API NDJSON):
//   cd ~/workspace/goals/pwa-personal-de-entrenamiento-de-ajedrez/app
//   node scripts/analyze-lichess-repertoire.mjs <usuario-de-Israel> --out /tmp/repertorio-israel.json
// y revisar ese JSON antes de decidir qué entra en la app. No guardar en
// el repo datos de usuarios de terceros usados solo para probar.
//
// Opciones:
//   --out <ruta>     Escribe el JSON en esa ruta (por defecto: stdout).
//   --max <n>        Limita a las n partidas más recientes (para probar).
//   --since <fecha>  Solo partidas desde esa fecha ISO o epoch ms.
//   --speeds <lista> Ritmos separados por comas. Por defecto todos los
//                    rated estándar: ultraBullet,bullet,blitz,rapid,
//                    classical,correspondence (bullet incluido).
//   --min-games <n>  Mínimo de partidas para fiabilizar una apertura
//                    (por defecto se adapta al volumen descargado).
//
// Sin usuario no se inventa nada: el script falla con este mensaje de uso.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const ALL_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
const OPENING_PLIES = 24; // semijugadas reproducidas con chess.js por partida
const MIN_PREFIX = 4; // semijugadas seguidas para asignar una línea conocida

const USAGE = `Uso: node scripts/analyze-lichess-repertoire.mjs <usuario-lichess> [--out salida.json] [--max n] [--since fecha] [--speeds lista] [--min-games n]
Falta el usuario de Lichess: sin él no hay datos que analizar y no se inventa ninguno.`;

function parseArgs(argv) {
  const opts = { user: null, out: null, max: null, since: null, speeds: ALL_SPEEDS, minGames: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const need = () => {
      if (i + 1 >= argv.length) throw new Error(`Falta el valor de ${a}.\n${USAGE}`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
    else if (a === '--out') opts.out = need();
    else if (a === '--max') opts.max = Number(need());
    else if (a === '--min-games') opts.minGames = Number(need());
    else if (a === '--speeds') opts.speeds = need().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--since') {
      const v = need();
      opts.since = /^\d+$/.test(v) ? Number(v) : Date.parse(v);
      if (!Number.isFinite(opts.since)) throw new Error(`--since no es una fecha válida: ${v}`);
    } else if (a.startsWith('--')) throw new Error(`Opción desconocida: ${a}\n${USAGE}`);
    else if (!opts.user) opts.user = a;
    else throw new Error(`Argumento de más: ${a}\n${USAGE}`);
  }
  if (!opts.user) throw new Error(USAGE);
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(opts.user))
    throw new Error(`«${opts.user}» no parece un nombre de usuario de Lichess válido.`);
  if (opts.max != null && (!Number.isInteger(opts.max) || opts.max <= 0))
    throw new Error('--max debe ser un entero positivo.');
  if (opts.minGames != null && (!Number.isInteger(opts.minGames) || opts.minGames <= 0))
    throw new Error('--min-games debe ser un entero positivo.');
  const bad = opts.speeds.filter(s => !ALL_SPEEDS.includes(s));
  if (!opts.speeds.length || bad.length)
    throw new Error(`--speeds solo admite: ${ALL_SPEEDS.join(',')}`);
  return opts;
}

// ---------- catálogo / cursos de la app ----------

const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(await readFile(join(here, '..', 'src', 'data.json'), 'utf8'));
const catalog = data.catalog ?? [];
const courses = data.courses ?? [];
const catalogById = new Map(catalog.map(c => [c.id, c]));
const courseById = new Map(courses.map(c => [c.id, c]));

// Líneas conocidas contra las que medir desvíos: catálogo + líneas de curso.
const knownLines = [
  ...catalog.map(c => ({
    kind: 'catalog', catalogId: c.id, courseId: c.course ?? null, lineId: null,
    name: c.name, color: c.color, moves: c.moves ?? [],
  })),
  ...courses.flatMap(course => (course.sections ?? []).flatMap(s => (s.lines ?? []).map(line => ({
    kind: 'course', catalogId: course.id, courseId: course.id, lineId: line.id,
    name: `${course.name} · ${line.title}`, color: course.color, moves: line.moves ?? [],
  })))),
].filter(l => l.moves.length >= MIN_PREFIX);

// Nombre Lichess (inglés) -> id de catálogo. Orden: lo específico primero.
const NAME_PATTERNS = [
  ['india-dama', /queen'?s indian/], ['india-rey', /king'?s indian/],
  ['nimzoindia', /nimzo-indian/], ['grunfeld', /gr[uü]nfeld/], ['benoni', /benoni/],
  ['eslava', /slav/], ['caro-kann', /caro-kann/], ['siciliana', /sicilian/],
  ['francesa', /french/], ['escandinava', /scandinavian/], ['pirc', /\bpirc\b/],
  ['alekhine', /alekhine/], ['holandesa', /dutch/], ['petrov', /petrov|russian game/],
  ['italiana', /italian game|giuoco|evans gambit|two knights/],
  ['ruy-lopez', /ruy lopez|spanish/], ['escocesa', /scotch/], ['vienesa', /vienna/],
  ['gambito-rey', /king'?s gambit/], ['londres', /london/], ['catalana', /catalan/],
  ['inglesa', /english opening/], ['reti', /r[eé]ti|zukertort/], ['colle', /colle/],
];
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function mapToCatalog(game) {
  const name = norm(game.opening);
  for (const [id, re] of NAME_PATTERNS) if (re.test(name)) return { catalogId: id, mappedBy: 'name' };
  // Prefijo completo de la secuencia del catálogo (la más larga que encaje).
  let best = null;
  for (const c of catalog) {
    const m = c.moves ?? [];
    if (m.length >= MIN_PREFIX && m.every((mv, i) => game.moves[i] === mv) && (!best || m.length > best.moves.length))
      best = c;
  }
  if (best) return { catalogId: best.id, mappedBy: 'moves' };
  return { catalogId: null, mappedBy: null };
}

// ---------- descarga NDJSON ----------

async function downloadGames(opts) {
  const params = new URLSearchParams({
    rated: 'true', perfType: opts.speeds.join(','),
    opening: 'true', moves: 'true', tags: 'false', clocks: 'false', evals: 'false',
  });
  if (opts.max != null) params.set('max', String(opts.max));
  if (opts.since != null) params.set('since', String(opts.since));
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(opts.user)}?${params}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/x-ndjson', 'User-Agent': 'ChessCross-repertoire-script (personal training PWA)' },
  });
  if (res.status === 404) throw new Error(`No existe el usuario «${opts.user}» en Lichess. Revisa el nombre.`);
  if (res.status === 429) throw new Error('Lichess ha limitado las peticiones (429). Espera un minuto y reinténtalo; no se reintenta en bucle.');
  if (!res.ok || !res.body) throw new Error(`Lichess respondió ${res.status}. Reinténtalo en un momento.`);

  const games = [];
  let excluded = 0;
  const decoder = new TextDecoder();
  let buf = '';
  const pushLine = line => {
    if (!line.trim()) return;
    let g; try { g = JSON.parse(line); } catch { excluded++; return; }
    const white = g.players?.white, black = g.players?.black;
    const isWhite = white?.user?.name?.toLowerCase() === opts.user.toLowerCase();
    const isBlack = black?.user?.name?.toLowerCase() === opts.user.toLowerCase();
    // Solo estándar rated terminadas: variantes y abortadas no dicen nada
    // del repertorio de aperturas.
    if ((!isWhite && !isBlack) || g.variant !== 'standard' || !g.rated
      || ['aborted', 'noStart', 'created', 'started'].includes(g.status)) { excluded++; return; }
    games.push({
      id: g.id, color: isWhite ? 'w' : 'b',
      result: !g.winner ? 0.5 : (g.winner === 'white') === isWhite ? 1 : 0,
      eco: g.opening?.eco ?? '', opening: g.opening?.name ?? 'Sin clasificar',
      speed: g.speed ?? '', rating: (isWhite ? white : black)?.rating ?? 0,
      oppRating: (isWhite ? black : white)?.rating ?? 0,
      moves: String(g.moves ?? '').split(' ').filter(Boolean),
      createdAt: g.createdAt ?? 0,
    });
    if (games.length % 1000 === 0) console.error(`…${games.length} partidas descargadas`);
  };
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { pushLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  pushLine(buf);
  return { games, excluded };
}

// ---------- utilidades de agregación ----------

const r1 = n => Math.round(n * 10) / 10;
const pct = (part, whole) => (whole ? r1(100 * part / whole) : 0);
const family = name => String(name).split(':')[0].trim();

function newAcc(extra = {}) {
  return { games: 0, wins: 0, draws: 0, losses: 0, points: 0, expectedPoints: 0,
    ratingSum: 0, oppRatingSum: 0, lastPlayedAt: 0, bySpeed: {}, exampleGameIds: [], ...extra };
}
function addGame(acc, g) {
  acc.games++; acc.points += g.result;
  if (g.result === 1) acc.wins++; else if (g.result === 0.5) acc.draws++; else acc.losses++;
  if (g.rating && g.oppRating) acc.expectedPoints += 1 / (1 + 10 ** ((g.oppRating - g.rating) / 400));
  acc.ratingSum += g.rating; acc.oppRatingSum += g.oppRating;
  acc.lastPlayedAt = Math.max(acc.lastPlayedAt, g.createdAt);
  const sp = acc.bySpeed[g.speed] ??= { games: 0, points: 0 };
  sp.games++; sp.points += g.result;
  if (acc.exampleGameIds.length < 3) acc.exampleGameIds.push(g.id);
}
function finishAcc(acc, colorGames) {
  const { points, expectedPoints: expected, ratingSum, oppRatingSum, bySpeed, ...rest } = acc;
  return {
    ...rest,
    scorePct: pct(points, acc.games),
    lossPct: pct(acc.losses, acc.games),
    ...(colorGames ? { pctOfColor: pct(acc.games, colorGames) } : {}),
    avgRating: acc.games ? Math.round(ratingSum / acc.games) : 0,
    avgOppRating: acc.games ? Math.round(oppRatingSum / acc.games) : 0,
    expectedScorePct: pct(expected, acc.games),
    scoreVsExpectedPct: r1(pct(points, acc.games) - pct(expected, acc.games)),
    lastPlayedAt: acc.lastPlayedAt ? new Date(acc.lastPlayedAt).toISOString() : null,
    bySpeed: Object.fromEntries(Object.entries(bySpeed)
      .map(([k, v]) => [k, { games: v.games, scorePct: pct(v.points, v.games) }])),
  };
}
const majority = counts => [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
const majorityCatalog = (counts, total) => {
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= Math.max(1, total * 0.3) ? top[0] : null;
};

// ---------- análisis ----------

function analyze(opts, games, excluded) {
  const byColorGames = { w: games.filter(g => g.color === 'w').length, b: games.filter(g => g.color === 'b').length };
  const minGames = opts.minGames ?? (games.length >= 1000 ? 20 : games.length >= 300 ? 10 : games.length >= 80 ? 5 : 3);

  const openings = new Map();      // color|familia -> acc
  const variants = new Map();      // color|nombre completo -> acc
  const facedLines = new Map();    // color|primeras 6 semijugadas -> acc
  const oppChoices = new Map();    // lo que le juegan: 1ª jugada rival según su color
  const catalogUse = new Map();    // colorUsuario|catalogId -> acc
  const deviations = { user: new Map(), opponent: new Map() };
  let invalidMoveGames = 0, matchedKnownLine = 0;

  for (const g of games) {
    const { catalogId } = mapToCatalog(g);
    g.catalogId = catalogId;
    const get = (map, key, extra) => {
      if (!map.has(key)) map.set(key, newAcc(extra));
      return map.get(key);
    };
    const op = get(openings, `${g.color}|${family(g.opening)}`,
      { name: family(g.opening), eco: g.eco, color: g.color, catalogCounts: new Map() });
    if (catalogId) op.catalogCounts.set(catalogId, (op.catalogCounts.get(catalogId) ?? 0) + 1);
    addGame(op, g);
    addGame(get(variants, `${g.color}|${g.opening}`, { name: g.opening, eco: g.eco, color: g.color }), g);
    if (g.moves.length >= 4) {
      const line = get(facedLines, `${g.color}|${g.moves.slice(0, 6).join(' ')}`,
        { color: g.color, moves: g.moves.slice(0, 6), openingCounts: new Map(), catalogCounts: new Map() });
      line.openingCounts.set(family(g.opening), (line.openingCounts.get(family(g.opening)) ?? 0) + 1);
      if (catalogId) line.catalogCounts.set(catalogId, (line.catalogCounts.get(catalogId) ?? 0) + 1);
      addGame(line, g);
    }
    // Lo que le juega el rival: con negras, la 1ª jugada blanca; con
    // blancas, la respuesta negra a su primera jugada.
    const oppKey = g.color === 'b' ? `b|vs ${g.moves[0] ?? '?'}` : `w|${g.moves[0] ?? '?'} vs ${g.moves[1] ?? '?'}`;
    addGame(get(oppChoices, oppKey, { color: g.color, choice: oppKey.split('|')[1] }), g);
    if (catalogId) addGame(get(catalogUse, `${g.color}|${catalogId}`, { catalogId, color: g.color }), g);

    // Reproducir la apertura con chess.js: valida el SAN y da el FEN
    // exacto donde se produce un desvío de una línea conocida.
    const chess = new Chess();
    const fens = [chess.fen()];
    let validPlies = 0;
    for (const mv of g.moves.slice(0, OPENING_PLIES)) {
      try { chess.move(mv); } catch { break; }
      validPlies++; fens.push(chess.fen());
    }
    if (validPlies < Math.min(g.moves.length, OPENING_PLIES)) invalidMoveGames++;

    // Línea conocida que más sigue (empate: curso antes que catálogo,
    // y línea de su color antes que del rival).
    let best = null;
    for (const line of knownLines) {
      let common = 0;
      while (common < Math.min(line.moves.length, validPlies) && line.moves[common] === g.moves[common]) common++;
      const rank = [common, line.kind === 'course' ? 1 : 0, line.color === g.color ? 1 : 0];
      const better = !best || rank[0] !== best.rank[0] ? rank[0] > (best?.rank[0] ?? -1)
        : rank[1] !== best.rank[1] ? rank[1] > best.rank[1] : rank[2] > best.rank[2];
      if (better) best = { line, common, rank };
    }
    if (best && best.common >= MIN_PREFIX) {
      matchedKnownLine++;
      const ply = best.common;
      if (ply < best.line.moves.length && ply < validPlies) {
        const byUser = (ply % 2 === 0) === (g.color === 'w');
        const key = `${best.line.courseId ?? best.line.catalogId}|${best.line.lineId ?? ''}|${ply}|${g.moves[ply]}`;
        const dev = get(byUser ? deviations.user : deviations.opponent, key, {
          catalogId: best.line.catalogId, courseId: best.line.courseId, lineId: best.line.lineId,
          line: best.line.name, lineColor: best.line.color, userColor: g.color,
          ply, moveNumber: Math.floor(ply / 2) + 1, played: g.moves[ply],
          expected: best.line.moves[ply], fenBefore: fens[ply],
        });
        addGame(dev, g);
      }
    }
  }

  const finishOpening = acc => {
    const { catalogCounts, ...rest } = acc;
    const catalogId = majorityCatalog(catalogCounts, acc.games);
    return {
      ...finishAcc(rest, byColorGames[acc.color]),
      catalogId, courseId: catalogId ? (catalogById.get(catalogId)?.course ?? null) : null,
    };
  };
  const allOpenings = [...openings.values()].map(finishOpening);
  const openingsByColor = {};
  for (const color of ['w', 'b']) {
    const list = allOpenings.filter(o => o.color === color);
    openingsByColor[color === 'w' ? 'white' : 'black'] = {
      games: byColorGames[color],
      mostPlayed: [...list].sort((a, b) => b.games - a.games).slice(0, 10),
      leastPlayed: [...list].sort((a, b) => a.games - b.games || a.scorePct - b.scorePct).slice(0, 10),
      all: [...list].sort((a, b) => b.games - a.games),
    };
  }

  // Aperturas/líneas que le juegan y donde pierde (muestra mínima).
  const reliable = list => list.filter(o => o.games >= minGames);
  const losingOpenings = reliable(allOpenings)
    .filter(o => o.scorePct < 50)
    .sort((a, b) => b.losses - a.losses || a.scorePct - b.scorePct).slice(0, 10);
  const losingLines = reliable([...facedLines.values()].map(acc => {
    const { openingCounts, catalogCounts, ...rest } = acc;
    const catalogId = majorityCatalog(catalogCounts, acc.games);
    return { ...finishAcc(rest, byColorGames[acc.color]), opening: majority(openingCounts),
      catalogId, courseId: catalogId ? (catalogById.get(catalogId)?.course ?? null) : null };
  })).filter(o => o.scorePct < 50)
    .sort((a, b) => b.losses - a.losses || a.scorePct - b.scorePct).slice(0, 10);
  if (!losingLines.length) {
    const relaxed = Math.max(3, Math.ceil(minGames / 2));
    losingLines.push(...[...facedLines.values()]
      .filter(acc => acc.games >= relaxed && acc.games < minGames)
      .map(acc => {
        const { openingCounts, catalogCounts, ...rest } = acc;
        const catalogId = majorityCatalog(catalogCounts, acc.games);
        return { ...finishAcc(rest, byColorGames[acc.color]), opening: majority(openingCounts),
          catalogId, courseId: catalogId ? (catalogById.get(catalogId)?.course ?? null) : null };
      })
      .filter(o => o.scorePct < 50)
      .sort((a, b) => b.losses - a.losses || a.scorePct - b.scorePct).slice(0, 10));
  }
  const opponentChoices = [...oppChoices.values()]
    .map(acc => finishAcc(acc, byColorGames[acc.color]))
    .sort((a, b) => b.games - a.games);

  const finishDevs = map => [...map.values()]
    .map(acc => finishAcc(acc))
    .sort((a, b) => b.games - a.games).slice(0, 15);

  // Cobertura del catálogo con cada color (incluye ceros: huecos reales).
  const catalogCoverage = {};
  for (const color of ['w', 'b']) {
    catalogCoverage[color === 'w' ? 'white' : 'black'] = catalog
      .filter(c => c.color === color)
      .map(c => {
        const acc = catalogUse.get(`${color}|${c.id}`);
        return { catalogId: c.id, name: c.name, eco: c.eco, courseId: c.course ?? null,
          ...(acc ? finishAcc(acc, byColorGames[color])
            : { games: 0, wins: 0, draws: 0, losses: 0, scorePct: 0, pctOfColor: 0, bySpeed: {}, exampleGameIds: [] }) };
      })
      .sort((a, b) => b.games - a.games);
  }

  // ---------- repertorio recomendado ----------
  const courseLineIds = courseId => (courseById.get(courseId)?.sections ?? [])
    .flatMap(s => (s.lines ?? []).map(l => l.id));
  const deviatedLineIds = courseId => [...deviations.user.values()]
    .filter(d => d.courseId === courseId && d.lineId)
    .sort((a, b) => b.games - a.games).map(d => d.lineId);

  const improve = reliable(allOpenings)
    .filter(o => o.scorePct < 55)
    .sort((a, b) => (b.pctOfColor * Math.max(0, 55 - b.scorePct)) - (a.pctOfColor * Math.max(0, 55 - a.scorePct)))
    .slice(0, 8)
    .map(o => ({
      action: 'mejorar', opening: o.name, eco: o.eco, color: o.color,
      catalogId: o.catalogId, courseId: o.courseId,
      suggestedLineIds: o.courseId ? [...new Set([...deviatedLineIds(o.courseId), ...courseLineIds(o.courseId)])].slice(0, 4) : [],
      evidence: { games: o.games, pctOfColor: o.pctOfColor, wins: o.wins, draws: o.draws, losses: o.losses,
        scorePct: o.scorePct, scoreVsExpectedPct: o.scoreVsExpectedPct, bySpeed: o.bySpeed },
      reason: `La juega mucho (${o.games} partidas, ${o.pctOfColor}% con ${o.color === 'w' ? 'blancas' : 'negras'}) y rinde ${o.scorePct}%.`,
    }));

  const keep = reliable(allOpenings)
    .filter(o => o.scorePct >= 55)
    .sort((a, b) => b.games - a.games).slice(0, 6)
    .map(o => ({
      action: 'mantener', opening: o.name, eco: o.eco, color: o.color,
      catalogId: o.catalogId, courseId: o.courseId,
      evidence: { games: o.games, pctOfColor: o.pctOfColor, scorePct: o.scorePct, scoreVsExpectedPct: o.scoreVsExpectedPct },
      reason: `Funciona: ${o.scorePct}% en ${o.games} partidas. No tocar salvo desvíos concretos.`,
    }));

  const learnWhereLoses = losingOpenings.slice(0, 8).map(o => ({
    action: 'aprender-contra', opening: o.name, eco: o.eco, color: o.color,
    catalogId: o.catalogId, courseId: o.courseId,
    suggestedLineIds: o.courseId ? [...new Set([...deviatedLineIds(o.courseId), ...courseLineIds(o.courseId)])].slice(0, 4) : [],
    evidence: { games: o.games, wins: o.wins, draws: o.draws, losses: o.losses,
      scorePct: o.scorePct, lossPct: o.lossPct, scoreVsExpectedPct: o.scoreVsExpectedPct },
    reason: `Se la juegan / la sufre con ${o.color === 'w' ? 'blancas' : 'negras'}: ${o.losses} derrotas en ${o.games} partidas (${o.scorePct}%).`,
  }));

  // Nuevas: del catálogo, apenas jugadas con ese color. Con negras se
  // priorizan las que responden a la primera jugada que más le castiga;
  // con curso en la app van antes porque ya se pueden entrenar.
  const worstVsFirstMove = opponentChoices
    .filter(o => o.color === 'b' && o.games >= minGames && o.scorePct < 50)
    .sort((a, b) => a.scorePct - b.scorePct)[0]?.choice.replace('vs ', '');
  const newSuggested = {};
  for (const color of ['w', 'b']) {
    const candidates = catalogCoverage[color === 'w' ? 'white' : 'black']
      .filter(c => c.pctOfColor < 2 && c.games < minGames)
      .map(c => {
        const entry = catalogById.get(c.catalogId);
        const addressesGap = color === 'b' && worstVsFirstMove && entry.moves?.[0] === worstVsFirstMove;
        return { ...c, entry, addressesGap,
          rank: (c.courseId ? 2 : 0) + (addressesGap ? 2 : 0) - c.pctOfColor / 10 };
      })
      .sort((a, b) => b.rank - a.rank);
    const picked = [];
    for (const cand of candidates) { // diversificar primera jugada
      if (picked.length >= 3) break;
      if (!picked.some(p => p.entry.moves?.[0] === cand.entry.moves?.[0])) picked.push(cand);
    }
    for (const cand of candidates) {
      if (picked.length >= 3) break;
      if (!picked.includes(cand)) picked.push(cand);
    }
    newSuggested[color === 'w' ? 'white' : 'black'] = picked.map(c => ({
      action: 'nueva-sugerida', opening: c.name, eco: c.eco, color,
      catalogId: c.catalogId, courseId: c.courseId,
      suggestedLineIds: c.courseId ? courseLineIds(c.courseId).slice(0, 4) : [],
      moves: c.entry.moves,
      evidence: { games: c.games, pctOfColor: c.pctOfColor },
      reason: [
        `Apenas la juega con ${color === 'w' ? 'blancas' : 'negras'} (${c.games} partidas, ${c.pctOfColor}%).`,
        c.courseId ? 'Ya tiene curso en la app: se puede entrenar sin crear material.' : null,
        c.addressesGap ? `Responde a ${worstVsFirstMove}, la primera jugada contra la que peor rinde con negras.` : null,
      ].filter(Boolean).join(' '),
    }));
  }

  const totalAcc = newAcc(); games.forEach(g => addGame(totalAcc, g));
  const dates = games.map(g => g.createdAt).filter(Boolean);
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    user: opts.user,
    source: {
      api: 'https://lichess.org/api/games/user/<usuario> (NDJSON público, sin contraseña)',
      rated: true, variant: 'standard', perfTypes: opts.speeds,
      max: opts.max, since: opts.since ? new Date(opts.since).toISOString() : null,
      excludedGames: excluded,
    },
    totals: {
      ...finishAcc(totalAcc),
      byColor: { white: byColorGames.w, black: byColorGames.b },
      dateRange: dates.length ? {
        from: new Date(dates.reduce((a, b) => Math.min(a, b), Infinity)).toISOString(),
        to: new Date(dates.reduce((a, b) => Math.max(a, b), -Infinity)).toISOString(),
      } : null,
      invalidMoveGames,
      gamesMatchingKnownLine: matchedKnownLine,
      minGamesForReliableOpening: minGames,
    },
    openings: openingsByColor,
    variants: [...variants.values()].map(acc => finishAcc(acc, byColorGames[acc.color]))
      .sort((a, b) => b.games - a.games).slice(0, 30),
    faced: { opponentChoices, losingOpenings, losingLines },
    deviations: {
      note: `Desvío = primera jugada distinta de la línea conocida (catálogo/curso) que más seguía, tras >=${MIN_PREFIX} semijugadas comunes. Heurística: no prueba que quisiera jugar esa línea.`,
      byUser: finishDevs(deviations.user),
      byOpponent: finishDevs(deviations.opponent),
    },
    catalogCoverage,
    repertoire: { improve, learnWhereLoses, keep, newSuggested },
    notes: [
      'scoreVsExpectedPct compara el resultado con el esperado por diferencia de Elo: negativo = rinde peor de lo que toca en esa apertura.',
      `Las listas de mejorar/perder exigen >=${minGames} partidas por apertura; con menos muestra serían ruido.`,
      'catalogId/courseId son null cuando la apertura no existe en src/data.json: ahí haría falta crear material nuevo, no se inventa un id.',
    ],
  };
}

// ---------- main ----------

let opts;
try { opts = parseArgs(process.argv.slice(2)); }
catch (err) { console.error(err.message); process.exit(2); }

try {
  const { games, excluded } = await downloadGames(opts);
  if (!games.length)
    throw new Error(`No se han encontrado partidas rated estándar de los ritmos pedidos para «${opts.user}». No se genera repertorio sin datos.`);
  console.error(`Analizando ${games.length} partidas de ${opts.user}…`);
  const report = analyze(opts, games, excluded);
  const json = JSON.stringify(report, null, 2);
  if (opts.out) {
    await mkdir(dirname(opts.out) || '.', { recursive: true });
    await writeFile(opts.out, json + '\n');
    console.error(`Repertorio escrito en ${opts.out} (${games.length} partidas, ` +
      `${report.repertoire.improve.length} a mejorar, ${report.repertoire.learnWhereLoses.length} donde pierde).`);
  } else {
    console.log(json);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
