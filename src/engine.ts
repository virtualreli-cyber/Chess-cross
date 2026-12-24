// Stockfish 19 lite single-thread (WASM, GPL-3.0) en Web Worker.
// Determinista: búsqueda por nodos fijos, 1 hilo, hash fijo, MultiPV fijo.
export interface PvLine { multipv: number; scoreCp: number | null; mate: number | null; depth: number; pv: string[] }
export interface Analysis { bestmove: string; scoreCp: number | null; mate: number | null; depth: number; pv: string[]; lines: PvLine[]; nodes: number }
class Engine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listener: ((line: string) => void) | null = null;
  private searching = false;
  private init(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      try { this.worker = new Worker(new URL('engine/stockfish-19-lite-single.js', document.baseURI)); }
      catch (e) { reject(e); return; }
      this.worker.addEventListener('message', (e: MessageEvent) => {
        const line = String(e.data);
        if (line.includes('uciok')) {
          this.send('setoption name Threads value 1');
          this.send('setoption name Hash value 64');
          this.send('setoption name Skill Level value 20');
          resolve();
        }
        this.listener?.(line);
      });
      this.worker.addEventListener('error', (e) => reject(e));
      this.send('uci');
    });
    return this.ready;
  }
  private send(cmd: string) { this.worker?.postMessage(cmd); }
  cancel() { if (this.searching) this.send('stop'); }
  analyze(fen: string, nodes = 600000, skill = 20, multipv = 1,
          onInfo?: (lines: PvLine[], depth: number) => void): Promise<Analysis> {
    const run = async (): Promise<Analysis> => {
      await this.init();
      return new Promise((resolve) => {
        const byPv = new Map<number, PvLine>();
        let depth = 0, seenNodes = 0;
        this.searching = true;
        this.listener = (line) => {
          const m = line.match(/depth (\d+).*?(?:multipv (\d+))?.*?score (cp|mate) (-?\d+).*?(?:nodes (\d+))?.*? pv (.+)$/);
          if (m) {
            depth = Math.max(depth, +m[1]);
            if (m[5]) seenNodes = Math.max(seenNodes, +m[5]);
            const idx = m[2] ? +m[2] : 1;
            byPv.set(idx, { multipv: idx, depth: +m[1],
              scoreCp: m[3] === 'cp' ? +m[4] : null,
              mate: m[3] === 'mate' ? +m[4] : null,
              pv: m[6].trim().split(/\s+/) });
            if (onInfo && idx === multipv) onInfo([...byPv.values()].sort((a,b)=>a.multipv-b.multipv), depth);
          }
          if (line.startsWith('bestmove')) {
            this.listener = null; this.searching = false;
            const lines = [...byPv.values()].sort((a,b)=>a.multipv-b.multipv);
            const top = lines[0];
            resolve({ bestmove: line.split(/\s+/)[1], scoreCp: top?.scoreCp ?? null,
              mate: top?.mate ?? null, depth, pv: top?.pv ?? [], lines, nodes: seenNodes });
          }
        };
        this.send(`setoption name Skill Level value ${skill}`);
        this.send(`setoption name MultiPV value ${multipv}`);
        this.send('ucinewgame');
        this.send(`position fen ${fen}`);
        this.send(`go nodes ${nodes}`);
      });
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
export const engine = new Engine();
export const ENGINE_INFO = 'Stockfish 19 lite single-thread (WASM) · GPL-3.0 · nodos fijos, reproducible';
