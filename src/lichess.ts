// Importación de partidas públicas de Lichess desde la propia app.
// Sin contraseña ni OAuth: solo la API pública NDJSON.
// Todo queda en el dispositivo: partidas y estado en IndexedDB
// (respaldo localStorage con recorte si no hay IndexedDB) y un resumen
// síncrono en localStorage para pintar sin esperar. Nada se sube.
import { Chess } from 'chess.js';
import { hasIndexedDb, openIdb, idbGet, idbGetAll, idbPut, idbPutMany, idbClearStores } from './idb';

export type LichessSpeed = 'bullet' | 'blitz' | 'rapid' | 'classical';
export const LICHESS_SPEEDS: LichessSpeed[] = ['bullet', 'blitz', 'rapid', 'classical'];
export const SPEED_LABEL: Record<string, string> = {
  bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rápidas', classical: 'Clásicas',
};
export interface SpeedStat { games: number; scorePct: number }
export type BySpeed = Partial<Record<LichessSpeed, SpeedStat>>;

export interface LichessGame {
  id: string; color: 'w' | 'b'; result: 1 | 0.5 | 0; // desde el usuario
  eco: string; opening: string; speed: string; rating: number; oppRating: number;
  moves: string[]; // SAN, recortadas a 60 semijugadas
  createdAt: number;
}
export interface OpeningStat {
  key: string; name: string; eco: string; color: 'w' | 'b';
  games: number; wins: number; draws: number; losses: number; scorePct: number;
  pctOfColor: number; // % de sus partidas con ese color (0-100, 1 decimal)
  bySpeed: BySpeed;
}
export interface LineDeviation { ply: number; played: string; expected: string; count: number; }
export interface LineStat {
  courseId: string; course: string; lineId: string; line: string; color: 'w' | 'b';
  gamesMatched: number; // asignadas a esta línea siguiendo >=4 semijugadas
  lineSharePct: number; // % de sus partidas con el color del curso
  scorePct: number;
  lastPlyReachedAvg: number; // semijugadas seguidas de media en las asignadas
  deviations: LineDeviation[]; // del alumno, con conteo, máx. 8
  bySpeed: BySpeed;
}
export interface CourseDeviation extends LineDeviation { lineId: string; line: string; }
export interface CourseStat {
  courseId: string; course: string; color: 'w' | 'b';
  gamesMatched: number; lineSharePct: number; scorePct: number;
  lastPlyReachedAvg: number;
  deviations: CourseDeviation[]; // del alumno en todo el curso, máx. 12
  lines: LineStat[]; // todas las líneas, ordenadas por gamesMatched desc
  bySpeed: BySpeed;
}
export interface LichessAnalysis {
  user: string; importedAt: number; total: number;
  byColor: Record<'w' | 'b', { games: number; scorePct: number }>;
  bySpeed: BySpeed;
  speeds: LichessSpeed[]; // ritmos incluidos en este análisis
  openings: OpeningStat[];
  improve: OpeningStat[]; // juega mucho y rinde peor
  deviations: { course: string; line: string; ply: number; played: string; expected: string; count: number }[];
  courseStats: CourseStat[]; // [] si analyzeGames no recibió cursos
  games: LichessGame[]; // en el resumen guardado: solo una muestra reciente
}
export interface LichessImportState {
  user: string;
  lastCreatedAt: number; // marca de agua: última fecha importada con seguridad
  lastGameId: string;
  total: number; // partidas conocidas tras fusionar
  stored: number; // partidas realmente guardadas (puede ser < total si hubo recorte)
  complete: boolean; // historial completo descargado alguna vez
  resumable: boolean; // lastCreatedAt es seguro para pedir solo desde ahí (since)
  trimmed: boolean; // el respaldo localStorage recortó partidas viejas
  speeds?: LichessSpeed[]; // ritmos que cubre la marca de agua
  backend: 'indexeddb' | 'localstorage';
  updatedAt: number;
}
export interface LichessProgress {
  downloaded: number; // descargadas en esta pasada
  newGames: number; // nuevas (no duplicadas) en esta pasada
  total: number; // total fusionado conocido hasta ahora
  bytesApprox: number; // bytes NDJSON recibidos en esta pasada
  resumed: boolean; // se pidió solo desde la marca anterior
  since: number | null; // epoch ms pedido, o null si descarga completa
}
export interface FetchAllLichessResult {
  games: LichessGame[]; // todas, fusionadas y sin duplicar, recientes primero
  total: number;
  downloaded: number; // descargadas en esta pasada (incluye duplicadas de borde)
  newGames: number;
  bytesApprox: number;
  resumed: boolean;
  since: number | null;
  stored: number; trimmed: boolean; backend: 'indexeddb' | 'localstorage';
  lastCreatedAt: number;
}

const KEY = 'chess-cross-lichess-v1'; // resumen síncrono
const GAMES_KEY = `${KEY}-games`; // respaldo localStorage
const STATE_KEY = `${KEY}-state`;
const DB_NAME = 'chess-cross-lichess';
const SAMPLE = 60; // partidas recientes que guarda el resumen
const CHECKPOINT = 1000; // guardar progreso cada N descargadas
const MIN_PLIES = 4; // semijugadas seguidas para asignar una partida a una línea

const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (part: number, whole: number) => (whole ? r1(100 * part / whole) : 0);
const byRecent = (a: LichessGame, b: LichessGame) => b.createdAt - a.createdAt;
type StoredGame = LichessGame & { owner: string };
type StateRecord = LichessImportState & { key: string };

function ls(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}
async function db(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return null;
  try {
    return await openIdb(DB_NAME, 1, [
      { name: 'games', keyPath: 'id' },
      { name: 'meta', keyPath: 'key' },
    ]);
  } catch { return null; }
}

// ---------- estado y partidas guardadas ----------

async function readState(user?: string): Promise<LichessImportState | null> {
  const d = await db();
  if (d) {
    try {
      let u = user?.trim().toLowerCase();
      if (!u) u = (await idbGet<{ key: string; user: string }>(d, 'meta', 'current'))?.user;
      if (!u) return null;
      const rec = await idbGet<StateRecord>(d, 'meta', `state:${u}`);
      if (!rec) return null;
      const { key: _key, ...state } = rec;
      return state;
    } catch { /* cae al respaldo */ }
  }
  try {
    const raw = ls()?.getItem(STATE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw) as LichessImportState;
    if (user && state.user.toLowerCase() !== user.trim().toLowerCase()) return null;
    return state;
  } catch { return null; }
}

export function loadImportStateAsync(user?: string): Promise<LichessImportState | null> {
  return readState(user).catch(() => null);
}

/** Todas las partidas guardadas (recientes primero). [] si no hay. Nunca lanza. */
export async function loadGamesAsync(user?: string): Promise<LichessGame[]> {
  try {
    const d = await db();
    if (d) {
      let u = user?.trim().toLowerCase();
      if (!u) u = loadAnalysis()?.user.toLowerCase()
        ?? (await idbGet<{ key: string; user: string }>(d, 'meta', 'current'))?.user;
      const all = await idbGetAll<StoredGame>(d, 'games');
      return all
        .filter(g => !u || g.owner === u)
        .map(({ owner: _owner, ...g }) => g)
        .sort(byRecent);
    }
    const raw = ls()?.getItem(GAMES_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw) as { user: string; games: LichessGame[] };
    if (user && saved.user.toLowerCase() !== user.trim().toLowerCase()) return [];
    return (saved.games ?? []).sort(byRecent);
  } catch { return []; }
}

interface PersistInfo { stored: number; trimmed: boolean; backend: 'indexeddb' | 'localstorage'; }

// Guarda partidas nuevas + estado. En IndexedDB solo escribe el lote nuevo;
// en localStorage reescribe el conjunto y recorta las más viejas si no cabe.
async function persist(
  user: string, batch: LichessGame[], all: LichessGame[], state: LichessImportState,
): Promise<PersistInfo> {
  const owner = user.toLowerCase();
  const d = await db();
  if (d) {
    for (let i = 0; i < batch.length; i += 1000)
      await idbPutMany(d, 'games', batch.slice(i, i + 1000).map(g => ({ ...g, owner })));
    const info: PersistInfo = { stored: all.length, trimmed: false, backend: 'indexeddb' };
    await idbPut(d, 'meta', { ...state, ...info, key: `state:${owner}` } satisfies StateRecord);
    await idbPut(d, 'meta', { key: 'current', user: owner });
    return info;
  }
  const store = ls();
  const sorted = [...all].sort(byRecent);
  let kept = sorted;
  let saved = false;
  const caps = [sorted.length];
  for (let c = Math.floor(sorted.length / 2); c >= 50; c = Math.floor(c / 2)) caps.push(c);
  if (caps[caps.length - 1] !== 50) caps.push(50);
  for (const cap of caps) {
    kept = sorted.slice(0, cap);
    try { store?.setItem(GAMES_KEY, JSON.stringify({ user, games: kept })); saved = !!store; break; }
    catch { /* cuota: prueba con menos */ }
  }
  if (!saved) { kept = []; try { store?.removeItem(GAMES_KEY); } catch { /* nada */ } }
  const info: PersistInfo = { stored: kept.length, trimmed: kept.length < sorted.length, backend: 'localstorage' };
  try { store?.setItem(STATE_KEY, JSON.stringify({ ...state, ...info })); } catch { /* resumen manda */ }
  return info;
}

// ---------- descarga NDJSON ----------

function abortError(): Error {
  const e = new Error('Importación cancelada.');
  e.name = 'AbortError';
  return e;
}

interface StreamResult { downloaded: number; bytesApprox: number; ascOrder: boolean; }

async function streamGames(
  user: string,
  opts: {
    max?: number; since?: number; sort?: 'asc' | 'desc'; signal?: AbortSignal;
    speeds?: LichessSpeed[];
    onGame: (g: LichessGame, downloaded: number, bytesApprox: number) => void | Promise<void>;
  },
): Promise<StreamResult> {
  const u = user.trim();
  if (!u) throw new Error('Escribe tu usuario de Lichess.');
  if (opts.signal?.aborted) throw abortError();
  const params = new URLSearchParams({
    rated: 'true', perfType: (opts.speeds?.length ? opts.speeds : LICHESS_SPEEDS).join(','),
    opening: 'true', moves: 'true', tags: 'false', clocks: 'false', evals: 'false',
  });
  if (opts.max != null) params.set('max', String(opts.max));
  if (opts.since) params.set('since', String(opts.since));
  if (opts.sort) params.set('sort', opts.sort);
  let res: Response;
  try {
    res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?${params}`, {
      headers: { Accept: 'application/x-ndjson' },
      signal: opts.signal,
    });
  } catch (err) {
    if (opts.signal?.aborted) throw abortError();
    throw err;
  }
  if (res.status === 404) throw new Error(`No existe el usuario «${u}» en Lichess. Revisa el nombre.`);
  if (res.status === 429) throw new Error('Lichess ha limitado las peticiones. Espera un minuto y reinténtalo.');
  if (!res.ok || !res.body) throw new Error(`Lichess respondió ${res.status}. Reinténtalo en un momento.`);

  let downloaded = 0, bytesApprox = 0, ascOrder = true, prevCreatedAt = -Infinity;
  const reader = res.body.getReader();
  const onAbort = () => { reader.cancel().catch(() => { /* ya cerrado */ }); };
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const decoder = new TextDecoder();
  let buf = '';
  const pushLine = async (line: string): Promise<boolean> => {
    if (!line.trim()) return false;
    let g: any; try { g = JSON.parse(line); } catch { return false; }
    const white = g.players?.white, black = g.players?.black;
    const isWhite = white?.user?.name?.toLowerCase() === u.toLowerCase();
    const isBlack = black?.user?.name?.toLowerCase() === u.toLowerCase();
    if (!isWhite && !isBlack) return false;
    const color: 'w' | 'b' = isWhite ? 'w' : 'b';
    const result: 1 | 0.5 | 0 = !g.winner ? 0.5 : (g.winner === 'white') === isWhite ? 1 : 0;
    const game: LichessGame = {
      id: g.id, color, result,
      eco: g.opening?.eco ?? '', opening: g.opening?.name ?? 'Sin clasificar',
      speed: g.speed ?? '', rating: (isWhite ? white : black)?.rating ?? 0,
      oppRating: (isWhite ? black : white)?.rating ?? 0,
      moves: String(g.moves ?? '').split(' ').filter(Boolean).slice(0, 60),
      createdAt: g.createdAt ?? 0,
    };
    if (game.createdAt < prevCreatedAt) ascOrder = false;
    prevCreatedAt = game.createdAt;
    downloaded++;
    await opts.onGame(game, downloaded, bytesApprox);
    return opts.max != null && downloaded >= opts.max;
  };
  try {
    for (;;) {
      if (opts.signal?.aborted) throw abortError();
      const { done, value } = await reader.read();
      if (done) break;
      bytesApprox += value.byteLength;
      buf += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        if (opts.signal?.aborted) throw abortError();
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (await pushLine(line)) { await reader.cancel().catch(() => { /* fin */ }); return { downloaded, bytesApprox, ascOrder }; }
      }
    }
    if (opts.signal?.aborted) throw abortError();
    await pushLine(buf);
  } catch (err) {
    if (opts.signal?.aborted) throw abortError();
    throw err;
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
  }
  return { downloaded, bytesApprox, ascOrder };
}

/** Compatibilidad: últimas `max` partidas (recientes primero). No guarda nada. */
export async function fetchLichessGames(
  user: string, max = 300, onProgress?: (n: number) => void, signal?: AbortSignal,
  speeds: LichessSpeed[] = LICHESS_SPEEDS,
): Promise<LichessGame[]> {
  const games: LichessGame[] = [];
  await streamGames(user, {
    max, signal, speeds,
    onGame: (g, n) => { games.push(g); onProgress?.(n); },
  });
  if (!games.length) throw new Error('No se han encontrado partidas rated de los ritmos elegidos para ese usuario.');
  return games;
}

/**
 * TODAS las partidas rated de los ritmos elegidos (por defecto bullet,
 * blitz, rápidas y clásicas), sin max.
 * Descarga ascendente (viejas → nuevas) guardando progreso cada 1000:
 * si se cancela (signal) o falla a mitad, lo descargado queda guardado
 * y la siguiente llamada reanuda con `since` desde la marca segura.
 * Si ya había importación completa/reanudable sin recorte, solo pide
 * desde entonces y fusiona sin duplicar por id.
 * onProgress(descargadasEstaPasada, info). Al cancelar lanza AbortError.
 */
export async function fetchAllLichessGames(
  user: string,
  onProgress?: (downloaded: number, info: LichessProgress) => void,
  signal?: AbortSignal,
  speeds: LichessSpeed[] = LICHESS_SPEEDS,
): Promise<FetchAllLichessResult> {
  const wanted = LICHESS_SPEEDS.filter(x => speeds.includes(x));
  const useSpeeds = wanted.length ? wanted : LICHESS_SPEEDS;
  const u = user.trim();
  if (!u) throw new Error('Escribe tu usuario de Lichess.');
  const prevState = await readState(u).catch(() => null);
  const existing = prevState ? await loadGamesAsync(u) : [];
  // Reanudar solo si la marca es segura y no se recortó nada al guardar:
  // con recorte, una descarga completa devuelve el total verdadero.
  // Reanudar solo si la marca cubre todos los ritmos pedidos: si antes se
  // importó sin bullet, hay que bajar el historial entero para no saltarse
  // las bullet viejas. Estados antiguos sin speeds cubrían blitz/rapid/classical.
  const covered = prevState?.speeds ?? ['blitz', 'rapid', 'classical'];
  const resumed = !!prevState && existing.length > 0 && !prevState.trimmed
    && prevState.resumable && prevState.lastCreatedAt > 0
    && useSpeeds.every(x => covered.includes(x));
  const since = resumed ? prevState!.lastCreatedAt : null;

  const map = new Map(existing.map(g => [g.id, g]));
  let downloaded = 0, newGames = 0, bytesApprox = 0, ascOrder = true, prevStreamAt = -Infinity;
  let maxCreatedAt = 0, lastGameId = '';
  // Máximo contiguo de ESTA pasada: es la marca segura si se interrumpe,
  // aunque el conjunto fusionado contenga partidas más nuevas de antes.
  let streamMaxAt = 0, streamLastId = '';
  for (const g of existing) if (g.createdAt >= maxCreatedAt) { maxCreatedAt = g.createdAt; lastGameId = g.id; }
  let batch: LichessGame[] = [];
  let info: PersistInfo = {
    stored: existing.length, trimmed: !!prevState?.trimmed,
    backend: prevState?.backend ?? 'indexeddb',
  };

  const checkpoint = async (complete: boolean) => {
    // La marca solo avanza si el flujo es ascendente contiguo (o acabó):
    // si no, se conserva la marca anterior y se repide el tramo (sin duplicar).
    const safe = complete || ascOrder;
    const state: LichessImportState = {
      user: u,
      lastCreatedAt: complete ? maxCreatedAt : ascOrder ? Math.max(streamMaxAt, since ?? 0) : (since ?? 0),
      lastGameId: complete ? lastGameId : streamLastId || lastGameId,
      total: map.size, stored: map.size,
      complete: complete || (!!prevState?.complete && resumed),
      resumable: safe || resumed,
      trimmed: false, speeds: [...new Set([...(resumed ? covered : []), ...useSpeeds])],
      backend: info.backend, updatedAt: Date.now(),
    };
    info = await persist(u, batch, [...map.values()], state);
    batch = [];
  };

  try {
    const r = await streamGames(u, {
      since: since ?? undefined, sort: 'asc', signal, speeds: useSpeeds,
      onGame: async (g, n, bytes) => {
        downloaded = n; bytesApprox = bytes;
        if (g.createdAt < prevStreamAt) ascOrder = false;
        prevStreamAt = g.createdAt;
        if (!map.has(g.id)) { map.set(g.id, g); batch.push(g); newGames++; }
        if (g.createdAt >= maxCreatedAt) { maxCreatedAt = g.createdAt; lastGameId = g.id; }
        if (g.createdAt >= streamMaxAt) { streamMaxAt = g.createdAt; streamLastId = g.id; }
        onProgress?.(downloaded, { downloaded, newGames, total: map.size, bytesApprox, resumed, since });
        if (batch.length >= CHECKPOINT) await checkpoint(false);
      },
    });
    ascOrder = r.ascOrder; bytesApprox = r.bytesApprox;
  } catch (err) {
    // Guarda lo parcial para reanudar; sin descargas no toca lo anterior.
    if (downloaded > 0) await checkpoint(false).catch(() => { /* se relanza el error original */ });
    throw err;
  }
  if (!map.size)
    throw new Error('No se han encontrado partidas rated de los ritmos elegidos para ese usuario.');
  await checkpoint(true);
  const games = [...map.values()].sort(byRecent);
  return {
    games, total: games.length, downloaded, newGames, bytesApprox,
    resumed, since, stored: info.stored, trimmed: info.trimmed,
    backend: info.backend, lastCreatedAt: maxCreatedAt,
  };
}

// ---------- análisis ----------

function family(name: string): string {
  return name.split(':')[0].trim();
}

function speedAcc() { return new Map<string, { games: number; points: number }>(); }
function speedAdd(m: Map<string, { games: number; points: number }>, g: LichessGame) {
  const a = m.get(g.speed) ?? { games: 0, points: 0 };
  a.games++; a.points += g.result; m.set(g.speed, a);
}
function speedDone(m: Map<string, { games: number; points: number }>): BySpeed {
  const out: BySpeed = {};
  for (const sp of LICHESS_SPEEDS) {
    const a = m.get(sp);
    if (a?.games) out[sp] = { games: a.games, scorePct: r1(100 * a.points / a.games) };
  }
  return out;
}

export function analyzeGames(user: string, games: LichessGame[], courses: any[] = []): LichessAnalysis {
  const speedMap = speedAcc();
  const openingSpeeds = new Map<string, ReturnType<typeof speedAcc>>();
  const map = new Map<string, OpeningStat>();
  const byColor: LichessAnalysis['byColor'] = { w: { games: 0, scorePct: 0 }, b: { games: 0, scorePct: 0 } };
  const points: Record<string, number> = { w: 0, b: 0 };
  for (const g of games) {
    byColor[g.color].games++; points[g.color] += g.result;
    speedAdd(speedMap, g);
    const name = family(g.opening);
    const key = `${g.color}:${name}`;
    const st = map.get(key) ?? {
      key, name, eco: g.eco, color: g.color, games: 0, wins: 0, draws: 0, losses: 0, scorePct: 0, pctOfColor: 0, bySpeed: {},
    };
    st.games++;
    if (!openingSpeeds.has(key)) openingSpeeds.set(key, speedAcc());
    speedAdd(openingSpeeds.get(key)!, g);
    if (g.result === 1) st.wins++; else if (g.result === 0.5) st.draws++; else st.losses++;
    map.set(key, st);
  }
  for (const c of ['w', 'b'] as const)
    byColor[c].scorePct = byColor[c].games ? r1(100 * points[c] / byColor[c].games) : 0;
  const openings = [...map.values()].map(st => ({
    ...st, bySpeed: speedDone(openingSpeeds.get(st.key) ?? speedAcc()),
    scorePct: r1(100 * (st.wins + st.draws / 2) / st.games),
    pctOfColor: pct(st.games, byColor[st.color].games),
  })).sort((a, b) => b.games - a.games);
  const improve = openings.filter(o => o.games >= 5).sort((a, b) => a.scorePct - b.scorePct || b.games - a.games).slice(0, 6);

  // Por curso/línea entrenable: cada partida se asigna a la línea que más
  // sigue (primera en empate) si sigue >=4 semijugadas; si no, a ninguna.
  const courseStats: CourseStat[] = [];
  for (const course of courses ?? []) {
    const lines: any[] = (course.sections ?? []).flatMap((s: any) => s.lines ?? []);
    const color: 'w' | 'b' = course.color === 'b' ? 'b' : 'w';
    const colorGames = byColor[color].games;
    const courseSpeeds = speedAcc();
    const acc = new Map<string, {
      line: any; games: number; points: number; plySum: number;
      devs: Map<string, LineDeviation>; speeds: ReturnType<typeof speedAcc>;
    }>(lines.map(line => [line.id, { line, games: 0, points: 0, plySum: 0, devs: new Map(), speeds: speedAcc() }]));
    for (const g of games) {
      if (g.color !== color) continue;
      let best: { line: any; common: number } | null = null;
      for (const line of lines) {
        let common = 0;
        while (common < Math.min(line.moves.length, g.moves.length) && line.moves[common] === g.moves[common]) common++;
        if (!best || common > best.common) best = { line, common };
      }
      if (!best || best.common < MIN_PLIES) continue;
      const a = acc.get(best.line.id)!;
      a.games++; a.points += g.result; a.plySum += best.common;
      speedAdd(a.speeds, g); speedAdd(courseSpeeds, g);
      const ply = best.common;
      const userPly = (ply % 2 === 0) === (color === 'w');
      if (userPly && ply < best.line.moves.length && ply < g.moves.length) {
        const key = `${ply}:${g.moves[ply]}`;
        const d = a.devs.get(key) ?? { ply, played: g.moves[ply], expected: best.line.moves[ply], count: 0 };
        d.count++; a.devs.set(key, d);
      }
    }
    const lineStats: LineStat[] = [...acc.values()].map(a => ({
      courseId: course.id, course: course.name, lineId: a.line.id, line: a.line.title, color,
      gamesMatched: a.games,
      lineSharePct: pct(a.games, colorGames),
      scorePct: a.games ? r1(100 * a.points / a.games) : 0,
      lastPlyReachedAvg: a.games ? r1(a.plySum / a.games) : 0,
      deviations: [...a.devs.values()].sort((x, y) => y.count - x.count).slice(0, 8),
      bySpeed: speedDone(a.speeds),
    })).sort((x, y) => y.gamesMatched - x.gamesMatched);
    const matched = lineStats.reduce((n, l) => n + l.gamesMatched, 0);
    const cPoints = [...acc.values()].reduce((n, a) => n + a.points, 0);
    const cPly = [...acc.values()].reduce((n, a) => n + a.plySum, 0);
    courseStats.push({
      courseId: course.id, course: course.name, color,
      gamesMatched: matched,
      lineSharePct: pct(matched, colorGames),
      scorePct: matched ? r1(100 * cPoints / matched) : 0,
      lastPlyReachedAvg: matched ? r1(cPly / matched) : 0,
      deviations: [...acc.values()]
        .flatMap(a => [...a.devs.values()].map(d => ({ ...d, lineId: a.line.id, line: a.line.title })))
        .sort((x, y) => y.count - x.count).slice(0, 12),
      lines: lineStats, bySpeed: speedDone(courseSpeeds),
    });
  }
  const deviations = courseStats
    .flatMap(c => c.deviations.map(d => ({
      course: c.course, line: d.line, ply: d.ply, played: d.played, expected: d.expected, count: d.count,
    })))
    .sort((a, b) => b.count - a.count).slice(0, 8);
  const bySpeed = speedDone(speedMap);
  return { user, importedAt: Date.now(), total: games.length, byColor, bySpeed,
    speeds: LICHESS_SPEEDS.filter(sp => bySpeed[sp]), openings, improve, deviations, courseStats, games };
}

// ---------- resumen síncrono + guardado ----------

function writeSummary(a: LichessAnalysis): boolean {
  const store = ls();
  if (!store) return false;
  const sample = [...a.games].sort(byRecent).slice(0, SAMPLE);
  try { store.setItem(KEY, JSON.stringify({ ...a, games: sample })); return true; }
  catch {
    try { store.setItem(KEY, JSON.stringify({ ...a, games: [] })); return true; } catch { return false; }
  }
}

// Fusiona las partidas en el almacén sin tocar la marca de agua:
// un análisis parcial (p. ej. 300) no debe hacer creer que el historial
// está completo ni saltarse partidas viejas en la próxima importación total.
async function persistAnalysisGames(a: LichessAnalysis): Promise<void> {
  if (!a.games.length) return;
  const prev = await readState(a.user).catch(() => null);
  const existing = await loadGamesAsync(a.user);
  const merged = new Map(existing.map(g => [g.id, g]));
  for (const g of a.games) merged.set(g.id, g);
  const state: LichessImportState = prev ?? {
    user: a.user, lastCreatedAt: 0, lastGameId: '', total: 0, stored: 0,
    complete: false, resumable: false, trimmed: false,
    backend: 'indexeddb', updatedAt: Date.now(),
  };
  await persist(a.user, a.games, [...merged.values()], { ...state, total: merged.size, updatedAt: Date.now() });
}

/** Guarda el resumen (síncrono, con muestra) y las partidas en IndexedDB. */
export function saveAnalysis(a: LichessAnalysis): boolean {
  const ok = writeSummary(a);
  void persistAnalysisGames(a).catch(() => { /* el resumen ya quedó */ });
  return ok;
}
export async function saveAnalysisAsync(a: LichessAnalysis): Promise<boolean> {
  const ok = writeSummary(a);
  await persistAnalysisGames(a).catch(() => { /* el resumen ya quedó */ });
  return ok;
}

export function loadAnalysis(): LichessAnalysis | null {
  try {
    const raw = ls()?.getItem(KEY);
    if (!raw) return null;
    const a = JSON.parse(raw) as LichessAnalysis;
    if (!a || typeof a.user !== 'string') return null;
    // Normaliza resúmenes guardados por versiones anteriores.
    a.games ??= []; a.openings ??= []; a.improve ??= []; a.deviations ??= []; a.courseStats ??= [];
    a.byColor ??= { w: { games: 0, scorePct: 0 }, b: { games: 0, scorePct: 0 } };
    a.bySpeed ??= {}; a.speeds ??= LICHESS_SPEEDS.filter(sp => a.bySpeed[sp]);
    for (const o of [...a.openings, ...a.improve]) o.bySpeed ??= {};
    for (const c of a.courseStats) { c.bySpeed ??= {}; for (const l of c.lines ?? []) l.bySpeed ??= {}; }
    for (const o of [...a.openings, ...a.improve])
      o.pctOfColor ??= pct(o.games, a.byColor[o.color]?.games ?? 0);
    return a;
  } catch { return null; }
}

function clearLocalKeys() {
  const store = ls();
  for (const k of [KEY, GAMES_KEY, STATE_KEY]) try { store?.removeItem(k); } catch { /* nada */ }
}

/** Borra resumen, partidas y estado (IndexedDB incluido). Nunca lanza. */
export async function clearAllAsync(): Promise<void> {
  clearLocalKeys();
  const d = await db();
  if (d) await idbClearStores(d, ['games', 'meta']).catch(() => { /* ya borrado lo local */ });
}

/** Compatibilidad síncrona: borra lo local ya y IndexedDB en segundo plano. */
export function clearAnalysis() {
  clearLocalKeys();
  void clearAllAsync().catch(() => { /* nada */ });
}

// Posiciones de apertura del usuario para revisar con el motor (muestra).
export function openingPositions(games: LichessGame[], maxGames = 8): { fen: string; played: string; gameId: string }[] {
  const out: { fen: string; played: string; gameId: string }[] = [];
  for (const g of games) {
    if (out.length >= maxGames) break;
    const chess = new Chess();
    let ok = true;
    const targetPly = Math.min(g.moves.length - 1, g.color === 'w' ? 12 : 13);
    for (let i = 0; i < targetPly; i++) {
      try { chess.move(g.moves[i]); } catch { ok = false; break; }
    }
    if (!ok || chess.turn() !== g.color) continue;
    out.push({ fen: chess.fen(), played: g.moves[targetPly], gameId: g.id });
  }
  return out;
}
