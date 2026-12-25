// Progreso SOLO en el dispositivo (localStorage). Nada se sube a GitHub.
export interface SrsRecord {
  key: string; fen: string; expected: string; label: string;
  ease: number; interval: number; due: number; reps: number; lapses: number; lastError?: string;
}
export type LineStage = 'nueva' | 'guiada' | 'practica' | 'dominada';
export interface LineState { stage: LineStage; guidedDone: number; practiceRuns: number; cleanRuns: number; lastRun?: number }
export interface Progress {
  version: number;
  srs: Record<string, SrsRecord>;
  stats: { correct: number; wrong: number; puzzlesSolved: number; puzzlesTried: number; puzzleRating: number; endgamesDone: string[]; linesDone: string[] };
  days: string[]; // fechas YYYY-MM-DD con entrenamiento (racha)
  lichessUser: string;
  lineState: Record<string, LineState>;
  myOpenings: string[];
  settings: { sound: boolean; engineAuto: boolean; engineNodes: number; lichessSpeeds: string[] };
  resume?: any; // ejercicio a medias, guardado automáticamente
}
const KEY = 'chess-cross-progress-v1';
const blank = (): Progress => ({
  version: 1, srs: {},
  stats: { correct: 0, wrong: 0, puzzlesSolved: 0, puzzlesTried: 0, puzzleRating: 1500, endgamesDone: [], linesDone: [] },
  days: [], lichessUser: '', lineState: {}, myOpenings: [], settings: { sound: false, engineAuto: true, engineNodes: 600000, lichessSpeeds: ['bullet', 'blitz', 'rapid', 'classical'] },
});
export let progress: Progress = load();
function load(): Progress {
  try { const raw = localStorage.getItem(KEY); if (raw) { const p = { ...blank(), ...JSON.parse(raw) }; p.lineState ??= {}; p.myOpenings ??= []; p.resume ??= null; p.settings = { ...blank().settings, ...(p.settings ?? {}) }; return p; } } catch { /* corrupto: empezar de cero */ }
  return blank();
}
export function save() { localStorage.setItem(KEY, JSON.stringify(progress)); }
export function todayStr(d = new Date()) { return d.toISOString().slice(0, 10); }
export function markToday() {
  const t = todayStr();
  if (!progress.days.includes(t)) { progress.days.push(t); save(); }
}
export function streak(): number {
  const days = new Set(progress.days); let n = 0; const d = new Date();
  if (!days.has(todayStr(d))) d.setDate(d.getDate() - 1);
  while (days.has(todayStr(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
// Repetición espaciada SM-2 simplificada: lo que fallas vuelve pronto y a menudo.
export function srsAnswer(key: string, fen: string, expected: string, label: string, ok: boolean, played?: string) {
  const now = Date.now();
  const r: SrsRecord = progress.srs[key] ?? { key, fen, expected, label, ease: 2.5, interval: 0, due: now, reps: 0, lapses: 0 };
  r.fen = fen; r.expected = expected; r.label = label;
  if (ok) {
    r.reps++;
    r.interval = r.reps === 1 ? 1 : r.reps === 2 ? 3 : Math.round(r.interval * r.ease);
    r.ease = Math.min(2.8, r.ease + 0.05);
  } else {
    r.lapses++; r.reps = 0; r.interval = 0; r.ease = Math.max(1.3, r.ease - 0.25);
    if (played) r.lastError = played;
  }
  r.due = now + (ok ? r.interval * 86400000 : 10 * 60000); // fallo: vuelve en 10 min
  progress.srs[key] = r;
  // Separación estricta: la precisión de cursos es solo de aperturas;
  // los puzzles llevan su propio rating y su propio SRS.
  if (!key.startsWith('puzzle:')) { if (ok) progress.stats.correct++; else progress.stats.wrong++; }
  markToday(); save();
}
export function dueReviews(): SrsRecord[] {
  const now = Date.now();
  return Object.values(progress.srs).filter(r => r.due <= now).sort((a, b) => b.lapses - a.lapses || a.due - b.due);
}
/* Aperturas por un lado, puzzles por otro, finales por otro: la sesión
   guiada y los repasos de Hoy son SOLO de aperturas. Los puzzles fallados
   reaparecen dentro de Puzzles, nunca mezclados con la teoría. */
export function openingDueReviews(): SrsRecord[] {
  return dueReviews().filter(r => !r.key.startsWith('puzzle:'));
}
export function openingSrsCount(): number {
  return Object.values(progress.srs).filter(r => !r.key.startsWith('puzzle:')).length;
}
export function exportProgress(): string { return JSON.stringify(progress, null, 2); }
export function importProgress(json: string): boolean {
  try {
    const p = JSON.parse(json);
    if (!p || typeof p !== 'object' || !p.srs || !p.stats) return false;
    progress = { ...blank(), ...p }; save(); return true;
  } catch { return false; }
}

export function lineState(id: string): LineState {
  return progress.lineState[id] ?? { stage: progress.stats.linesDone.includes(id) ? 'practica' : 'nueva', guidedDone: 0, practiceRuns: 0, cleanRuns: 0 };
}
export function setLineStage(id: string, stage: LineStage, clean = false) {
  const st = lineState(id);
  if (stage === 'guiada') st.guidedDone++;
  if (stage === 'practica' || stage === 'dominada') { st.practiceRuns++; if (clean) st.cleanRuns++; }
  st.stage = stage; st.lastRun = Date.now();
  progress.lineState[id] = st; save();
  return st;
}

export function toggleMyOpening(id: string): boolean {
  const i = progress.myOpenings.indexOf(id);
  if (i >= 0) progress.myOpenings.splice(i, 1); else progress.myOpenings.push(id);
  save(); return progress.myOpenings.includes(id);
}

export function saveResume(r: any) { progress.resume = r; save(); }
export function clearResume() { if (progress.resume) { progress.resume = null; save(); } }
