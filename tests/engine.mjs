// Determinismo del motor: misma posición + mismos nodos = mismo resultado.
import { spawn } from 'node:child_process';
const eng = spawn(process.execPath, ['node_modules/stockfish/bin/stockfish-19-lite-single.js'], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiter = null;
eng.stdout.on('data', d => { buf += d; const lines = buf.split('\n'); buf = lines.pop();
  for (const l of lines) if (waiter && waiter.re.test(l)) { const w = waiter; waiter = null; w.resolve(l); } });
const send = s => eng.stdin.write(s + '\n');
const wait = re => new Promise(resolve => waiter = { re, resolve });
send('uci'); await wait(/uciok/);
send('setoption name Threads value 1'); send('setoption name Hash value 64');
const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const results = [];
for (let i = 0; i < 2; i++) {
  let lastInfo = '';
  const infoWait = new Promise(resolve => {
    const iv = setInterval(() => {}, 1e9); clearInterval(iv);
    waiter = { re: /^bestmove/, resolve: (l) => resolve(l) };
  });
  send('ucinewgame'); send('position fen ' + fen); send('go nodes 120000');
  const best = await infoWait;
  results.push(best.split(' ')[1]);
  console.log(`Análisis ${i + 1}: bestmove ${results[i]}`);
}
send('quit'); eng.kill();
if (results[0] !== results[1]) { console.error('✗ No determinista'); process.exit(1); }
console.log('✓ Motor determinista con nodos fijos');
