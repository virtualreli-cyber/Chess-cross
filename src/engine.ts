// Stockfish 19 lite single-thread (WASM, GPL-3.0) en Web Worker.
// Determinista: búsqueda por nodos fijos, 1 hilo, hash fijo.
export interface Analysis { bestmove: string; scoreCp: number | null; mate: number | null; depth: number; pv: string[] }

class Engine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listener: ((line: string) => void) | null = null;

  private init(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      try {
        const url = new URL('engine/stockfish-19-lite-single.js', document.baseURI);
        this.worker = new Worker(url);
      } catch (e) { reject(e); return; }
      const onMsg = (e: MessageEvent) => {
        const line = String(e.data);
        if (line.includes('uciok')) {
          this.send('setoption name Threads value 1');
          this.send('setoption name Hash value 64');
          this.send('setoption name Skill Level value 20');
          resolve();
        }
        this.listener?.(line);
      };
      this.worker.addEventListener('message', onMsg);
      this.worker.addEventListener('error', (e) => reject(e));
      this.send('uci');
    });
    return this.ready;
  }
  private send(cmd: string) { this.worker?.postMessage(cmd); }

  /** Analiza con nodos fijos (reproducible). skill<20 debilita para finales. */
  analyze(fen: string, nodes = 120000, skill = 20): Promise<Analysis> {
    const run = async (): Promise<Analysis> => {
      await this.init();
      return new Promise((resolve) => {
        let scoreCp: number | null = null, mate: number | null = null, depth = 0, pv: string[] = [];
        this.listener = (line) => {
          const m = line.match(/depth (\d+).*score (cp|mate) (-?\d+).* pv (.+)$/);
          if (m) { depth = +m[1]; if (m[2] === 'cp') { scoreCp = +m[3]; mate = null; } else { mate = +m[3]; scoreCp = null; } pv = m[4].trim().split(/\s+/); }
          if (line.startsWith('bestmove')) { this.listener = null; resolve({ bestmove: line.split(/\s+/)[1], scoreCp, mate, depth, pv }); }
        };
        this.send(`setoption name Skill Level value ${skill}`);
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
export const ENGINE_INFO = 'Stockfish 19 lite single-thread (WASM) · GPL-3.0 · búsqueda por nodos fijos';
