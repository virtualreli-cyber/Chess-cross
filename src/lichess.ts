// Importación de partidas públicas de Lichess desde la propia app.
// Sin contraseña ni OAuth: solo la API pública, una sola petición NDJSON.
// Todo queda en el dispositivo (localStorage), nada se sube a GitHub.
import { Chess } from 'chess.js';

export interface LichessGame {
  id: string; color: 'w' | 'b'; result: 1 | 0.5 | 0; // desde el usuario
  eco: string; opening: string; speed: string; rating: number; oppRating: number;
  moves: string[]; // SAN, recortadas a 60 semijugadas
  createdAt: number;
}
export interface OpeningStat {
  key: string; name: string; eco: string; color: 'w' | 'b';
  games: number; wins: number; draws: number; losses: number; scorePct: number;
}
export interface LichessAnalysis {
  user: string; importedAt: number; total: number;
  byColor: Record<'w' | 'b', { games: number; scorePct: number }>;
  openings: OpeningStat[];
  improve: OpeningStat[]; // juega mucho y rinde peor
  deviations: { course: string; line: string; ply: number; played: string; expected: string; count: number }[];
  games: LichessGame[];
}

const KEY = 'chess-cross-lichess-v1';

export async function fetchLichessGames(
  user: string, max = 300, onProgress?: (n: number) => void,
): Promise<LichessGame[]> {
  const u = user.trim();
  if (!u) throw new Error('Escribe tu usuario de Lichess.');
  const params = new URLSearchParams({
    max: String(max), rated: 'true', perfType: 'blitz,rapid,classical',
    opening: 'true', moves: 'true', tags: 'false', clocks: 'false', evals: 'false',
  });
  const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?${params}`, {
    headers: { Accept: 'application/x-ndjson' },
  });
  if (res.status === 404) throw new Error(`No existe el usuario «${u}» en Lichess. Revisa el nombre.`);
  if (res.status === 429) throw new Error('Lichess ha limitado las peticiones. Espera un minuto y reinténtalo.');
  if (!res.ok || !res.body) throw new Error(`Lichess respondió ${res.status}. Reinténtalo en un momento.`);

  const games: LichessGame[] = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const pushLine = (line: string) => {
    if (!line.trim()) return;
    let g: any; try { g = JSON.parse(line); } catch { return; }
    const white = g.players?.white, black = g.players?.black;
    const isWhite = white?.user?.name?.toLowerCase() === u.toLowerCase();
    const isBlack = black?.user?.name?.toLowerCase() === u.toLowerCase();
    if (!isWhite && !isBlack) return;
    const color: 'w' | 'b' = isWhite ? 'w' : 'b';
    const result: 1 | 0.5 | 0 = !g.winner ? 0.5 : (g.winner === 'white') === isWhite ? 1 : 0;
    games.push({
      id: g.id, color, result,
      eco: g.opening?.eco ?? '', opening: g.opening?.name ?? 'Sin clasificar',
      speed: g.speed ?? '', rating: (isWhite ? white : black)?.rating ?? 0,
      oppRating: (isWhite ? black : white)?.rating ?? 0,
      moves: String(g.moves ?? '').split(' ').filter(Boolean).slice(0, 60),
      createdAt: g.createdAt ?? 0,
    });
    onProgress?.(games.length);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { pushLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  pushLine(buf);
  games.splice(max);
  if (!games.length) throw new Error('No se han encontrado partidas rated de blitz, rápidas o clásicas para ese usuario.');
  return games;
}

function family(name: string): string {
  return name.split(':')[0].trim();
}

export function analyzeGames(user: string, games: LichessGame[], courses: any[]): LichessAnalysis {
  const map = new Map<string, OpeningStat>();
  const byColor: LichessAnalysis['byColor'] = { w: { games: 0, scorePct: 0 }, b: { games: 0, scorePct: 0 } };
  const points: Record<string, number> = { w: 0, b: 0 };
  for (const g of games) {
    byColor[g.color].games++; points[g.color] += g.result;
    const name = family(g.opening);
    const key = `${g.color}:${name}`;
    const st = map.get(key) ?? { key, name, eco: g.eco, color: g.color, games: 0, wins: 0, draws: 0, losses: 0, scorePct: 0 };
    st.games++;
    if (g.result === 1) st.wins++; else if (g.result === 0.5) st.draws++; else st.losses++;
    map.set(key, st);
  }
  for (const c of ['w', 'b'] as const)
    byColor[c].scorePct = byColor[c].games ? Math.round(1000 * points[c] / byColor[c].games) / 10 : 0;
  const openings = [...map.values()].map(st => ({
    ...st, scorePct: Math.round(1000 * (st.wins + st.draws / 2) / st.games) / 10,
  })).sort((a, b) => b.games - a.games);
  const improve = openings.filter(o => o.games >= 5).sort((a, b) => a.scorePct - b.scorePct || b.games - a.games).slice(0, 6);

  // Desviaciones respecto a las líneas de los cursos jugables.
  const devMap = new Map<string, LichessAnalysis['deviations'][number]>();
  for (const course of courses) {
    const lines = course.sections.flatMap((s: any) => s.lines);
    for (const g of games.filter(x => x.color === course.color)) {
      let best: { line: any; common: number } | null = null;
      for (const line of lines) {
        let common = 0;
        while (common < Math.min(line.moves.length, g.moves.length) && line.moves[common] === g.moves[common]) common++;
        if (!best || common > best.common) best = { line, common };
      }
      if (!best || best.common < 4 || best.common >= best.line.moves.length) continue;
      const ply = best.common;
      const userPly = (ply % 2 === 0) === (course.color === 'w');
      if (!userPly) continue; // se desvió el rival, no el usuario
      const key = `${course.id}:${best.line.id}:${ply}:${g.moves[ply]}`;
      const d = devMap.get(key) ?? {
        course: course.name, line: best.line.title, ply,
        played: g.moves[ply], expected: best.line.moves[ply], count: 0,
      };
      d.count++; devMap.set(key, d);
    }
  }
  const deviations = [...devMap.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  return { user, importedAt: Date.now(), total: games.length, byColor, openings, improve, deviations, games };
}

export function saveAnalysis(a: LichessAnalysis): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(a)); return true; }
  catch {
    // Cuota llena: guarda sin partidas, solo el resumen.
    try { localStorage.setItem(KEY, JSON.stringify({ ...a, games: [] })); return true; } catch { return false; }
  }
}
export function loadAnalysis(): LichessAnalysis | null {
  try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function clearAnalysis() { localStorage.removeItem(KEY); }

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
