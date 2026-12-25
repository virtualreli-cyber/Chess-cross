// Genera el catálogo amplio de Chess Cross desde el dataset abierto de
// aperturas de Lichess (lichess-org/chess-openings, nombres ECO + PGN semilla)
// y extiende cada línea con búsqueda determinista (material + PST + centro,
// profundidad 2) hasta 12-15 jugadas del alumno. Reproducible:
//   node scripts/build-openings.mjs
// Salida: src/openings-extra.json (cursos + catálogo). Las explicaciones por
// jugada se generan en la app con explainMove/moveIdea (deterministas), y el
// resumen final (ventaja/plan) va en cada línea.
import { Chess } from 'chess.js';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const FAMILIES = [
 // [id, nombre ES, color, prefijo nombre EN, popularidad 1-100, idea/plan]
 ['ruy-lopez','Ruy López','w','Ruy Lopez',98,'Presión sobre e5, centro móvil y mayoría en el flanco de rey a largo plazo.'],
 ['siciliana-blancas','Siciliana con blancas','w','Sicilian Defense',97,'Centro con d4, desarrollo rápido y ataque al rey negro antes de que se consolide.'],
 ['italiana-extra','Italiana y Giuoco Piano','w','Italian Game',90,'Centro con c3-d4 y alfil en la diagonal a2-g8 apuntando a f7.'],
 ['gambito-dama','Gambito de Dama','w',"Queen's Gambit Declined",88,'Presión sobre d5, minoría en el flanco de dama y centro con e4 bien preparado.'],
 ['inglesa','Apertura Inglesa','w','English Opening',85,'Control de d5 desde el flanco; estructura siciliana con un tiempo de más.'],
 ['escocesa','Apertura Escocesa','w','Scotch Game',78,'Abrir el centro pronto y jugar con piezas activas y espacio.'],
 ['vienesa','Apertura Vienesa','w','Vienna Game',72,'Desarrollo con Cc3 y golpe f4 contra el centro negro.'],
 ['londres','Sistema Londres','w',"Queen's Pawn Game",86,'Estructura sólida, alfil fuera de la cadena y plan c3-Cd2-Ce5.'],
 ['catalana','Apertura Catalana','w','Catalan Opening',80,'Alfil en la gran diagonal y presión duradera sobre el flanco de dama.'],
 ['reti','Apertura Réti','w','Réti Opening',74,'Dejar ocupar el centro para minarlo con c4 y el alfil en g2.'],
 ['cuatro-caballos','Cuatro Caballos','w','Four Knights Game',70,'Desarrollo clásico y centro con d4 en el momento justo.'],
 ['gambito-rey','Gambito de Rey','w',"King's Gambit Accepted",62,'Sacrificio por centro y líneas abiertas contra f7; exige cálculo.'],
 ['ataque-indio-rey','Ataque Indio de Rey','w',"King's Indian Attack",68,'Estructura g3-Ag2, enroque y ataque al flanco de rey con e5.'],
 ['apertura-alfil','Apertura de Alfil','w',"Bishop's Opening",60,'Ac4 temprano y centro con c3-d4 sin permitir ...d5 gratis.'],
 ['centro','Apertura del Centro','w','Center Game',55,'Abrir el centro de inmediato y desarrollar con tiempos sobre la dama.'],
 ['ponziani','Apertura Ponziani','w','Ponziani Opening',52,'c3 prepara d4 y Qa4+ castiga el desarrollo descuidado.'],
 ['larsen','Ataque Nimzo-Larsen','w','Nimzo-Larsen Attack',58,'b3 y Ab2 en la gran diagonal; centro flexible con e3/d3.'],
 ['bird','Apertura Bird','w','Bird Opening',54,'f4 controla e5 y prepara ataque al flanco de rey.'],
 ['trompowsky','Ataque Trompowsky','w','Trompowsky Attack',66,'Ag5 temprano: obligar a decidir y jugar contra la estructura resultante.'],
 ['colle','Sistema Colle','w','Zukertort Opening',64,'Preparar e4 con todo desarrollado y atacar al rey tras abrir el centro.'],
 ['siciliana','Defensa Siciliana','b','Sicilian Defense',99,'Contraataque central con ...d5 y juego activo en el flanco de dama.'],
 ['francesa','Defensa Francesa','b','French Defense',90,'Cadena de peones, ruptura ...c5/...f6 y alfil malo por activar.'],
 ['caro-kann-extra','Caro-Kann y variantes','b','Caro-Kann Defense',88,'Estructura sólida, alfil fuera antes de ...e6 y finales sanos.'],
 ['india-rey','Defensa India de Rey','b',"King's Indian Defense",86,'Ceder el centro para romper con ...e5 o ...c5 y atacar al rey blanco.'],
 ['nimzoindia','Defensa Nimzoindia','b','Nimzo-Indian Defense',84,'Clavada sobre c3, control de e4 y estructura dañada si hay cambio en c6.'],
 ['grunfeld','Defensa Grünfeld','b','Grünfeld Defense',78,'Centro blanco grande para demolerlo con ...c5 y presión de piezas.'],
 ['eslava','Defensa Eslava','b','Slav Defense',80,'...c6 sostiene d5 sin encerrar el alfil de casillas claras.'],
 ['semieslava','Defensa Semieslava','b','Semi-Slav Defense',76,'Triángulo central y ruptura ...e5 o ...c5 con piezas activas.'],
 ['holandesa','Defensa Holandesa','b','Dutch Defense',70,'...f5 controla e4 y prepara ataque al rey blanco.'],
 ['benoni','Defensa Benoni','b','Benoni Defense',68,'Mayoría en el flanco de dama y presión en la columna e.'],
 ['alekhine','Defensa Alekhine','b','Alekhine Defense',64,'Provocar el avance de peones blancos para atacarlos después.'],
 ['escandinava','Defensa Escandinava','b','Scandinavian Defense',72,'...d5 inmediato y dama activa con desarrollo sólido.'],
 ['petrov','Defensa Petrov','b',"Petrov's Defense",74,'Simetría sólida y contraataque sobre e4.'],
 ['filidor','Defensa Philidor','b','Philidor Defense',60,'...d6 sostiene e5 y prepara ruptura ...d5 o ...f5.'],
 ['pirc','Defensa Pirc','b','Pirc Defense',66,'Fianchetto y contraataque central contra el centro blanco.'],
 ['moderna','Defensa Moderna','b','Modern Defense',62,'...g6 y ...d6 flexibles; contraatacar donde el blanco se comprometa.'],
 ['india-dama','Defensa India de Dama','b',"Queen's Indian Defense",70,'...b6 y Ab7 controlan e4 sin debilidades.'],
 ['bogoindia','Defensa Bogoindia','b','Bogo-Indian Defense',58,'...Ab4+ obliga a decidir y simplifica a estructuras cómodas.'],
 ['gambito-dama-aceptado','Gambito de Dama Aceptado','b',"Queen's Gambit Accepted",72,'Tomar en c4 y devolverlo con ...c5/...e5 y piezas activas.'],
 ['benko','Gambito Benko','b','Benko Gambit Accepted',60,'Peón por columnas a/b abiertas y presión duradera.'],
 ['tarrasch','Defensa Tarrasch','b','Tarrasch Defense',64,'Peón aislado activo: piezas libres y ruptura ...d4.'],
 ['nimzowitsch','Defensa Nimzowitsch','b','Nimzowitsch Defense',52,'...Cc6 ataca e4 y busca estructuras cerradas favorables.'],
 ['francesa-blancas','Contra la Francesa','w','French Defense',89,'Avance o cambio: espacio en el centro y ataque al rey antes de que rompa con ...c5.'],
 ['caro-blancas','Contra la Caro-Kann','w','Caro-Kann Defense',87,'Centro amplio con Avance o Panov y presión sobre la estructura sólida negra.'],
 ['escandinava-blancas','Contra la Escandinava','w','Scandinavian Defense',71,'Desarrollar con tiempos sobre la dama y centro fuerte con d4.'],
 ['alekhine-blancas','Contra la Alekhine','w','Alekhine Defense',63,'Centro de peones amplio, pero defendido: no sobreextenderse.'],
 ['pirc-blancas','Contra la Pirc','w','Pirc Defense',65,'Centro grande y ataque al fianchetto con h4-h5 o f4.'],
 ['ruy-negras','Defender la Ruy López','b','Ruy Lopez',97,'...a6 y ...b5 expulsan el alfil; ruptura ...d5 para liberarse.'],
 ['italiana-negras','Defender la Italiana','b','Italian Game',89,'...Ac5/...Cf6 sólidos y ruptura ...d5 en el centro.'],
 ['escocesa-negras','Defender la Escocesa','b','Scotch Game',77,'...exd4 y ...Ac5 presionando el centro blanco.'],
 ['vienesa-negras','Defender la Vienesa','b','Vienna Game',71,'...d5 golpea el centro y neutraliza f4.'],
 ['gambito-dama-negras','Defender el Gambito de Dama','b',"Queen's Gambit Declined",87,'Sostener d5, liberar el alfil de c8 y romper con ...c5.'],
 ['londres-negras','Contra el Londres','b',"Queen's Pawn Game",85,'...c5 temprano contra el centro y presión sobre b2.'],
 ['inglesa-negras','Defender la Inglesa','b','English Opening',84,'...e5 ocupa el centro; estructura siciliana invertida activa.'],
 ['catalana-negras','Defender la Catalana','b','Catalan Opening',79,'Tomar en c4 y sostenerlo o devolverlo con ...c5 y desarrollo.'],
];
const VAL = { p:100,n:320,b:330,r:500,q:900,k:0 };
const PST = { p:[0,0,0,0,0,0,0,0,5,10,10,-20,-20,10,10,5,5,-5,-10,0,0,-10,-5,5,0,0,0,20,20,0,0,0,5,5,10,25,25,10,5,5,10,10,20,30,30,20,10,10,50,50,50,50,50,50,50,50,0,0,0,0,0,0,0,0],
 n:[-50,-40,-30,-30,-30,-30,-40,-50,-40,-20,0,5,5,0,-20,-40,-30,5,10,15,15,10,5,-30,-30,0,15,20,20,15,0,-30,-30,5,15,20,20,15,5,-30,-30,0,10,15,15,10,0,-30,-40,-20,0,0,0,0,-20,-40,-50,-40,-30,-30,-30,-30,-40,-50],
 b:[-20,-10,-10,-10,-10,-10,-10,-20,-10,5,0,0,0,0,5,-10,-10,10,10,10,10,10,10,-10,-10,0,10,10,10,10,0,-10,-10,5,5,10,10,5,5,-10,-10,0,5,10,10,5,0,-10,-10,0,0,0,0,0,0,-10,-20,-10,-10,-10,-10,-10,-10,-20],
 r:[0,0,5,10,10,5,0,0,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,5,10,10,10,10,10,10,5,0,0,5,10,10,5,0,0],
 q:[-20,-10,-10,-5,-5,-10,-10,-20,-10,0,6,0,0,6,0,-10,-10,5,6,6,6,6,5,-10,0,0,6,6,6,6,0,-5,-5,0,6,6,6,6,0,-5,-10,0,6,6,6,6,0,-10,-10,0,0,0,0,0,0,-10,-20,-10,-10,-5,-5,-10,-10,-20],
 k:[20,30,10,0,0,10,30,20,20,20,0,0,0,0,20,20,-10,-20,-20,-20,-20,-20,-20,-10,-20,-30,-30,-40,-40,-30,-30,-20,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30] };
function evaluate(g){ let s=0; for(const row of g.board()) for(const p of row){ if(!p) continue;
  const f=p.square.charCodeAt(0)-97, r=+p.square[1]-1;
  const idx = p.color==='w' ? (7-r)*8+f : r*8+f;
  const v = VAL[p.type] + (PST[p.type][idx]||0);
  s += p.color==='w' ? v : -v; } return s; }
function bestMove(g, depth=2){
  const moves = g.moves({verbose:true});
  if(!moves.length) return null;
  const sign = g.turn()==='w' ? 1 : -1;
  let best=null, bestScore=-1e9;
  for(const m of moves){
    g.move(m.san);
    let sc;
    if(g.isCheckmate()) sc = 100000;
    else if(depth<=1) sc = sign*evaluate(g);
    else { const replies=g.moves({verbose:true}); let worst=1e9;
      if(!replies.length) worst = g.isCheck() ? 100000 : 0;
      for(const r of replies){ g.move(r.san); const v=sign*evaluate(g); g.undo(); if(v<worst) worst=v; }
      sc = worst; }
    // Pequeño bonus determinista: desarrollo y centro en la apertura.
    if('nb'.includes(m.piece) && '18'.includes(m.from[1])) sc+=12;
    if(m.piece==='p' && 'de'.includes(m.to[0]) && '45'.includes(m.to[1])) sc+=10;
    if(m.san.startsWith('O-O')) sc+=25;
    // No colgar piezas: si la casilla destino queda atacada por pieza menor
    // y la defensa no compensa, penaliza (SEE simplificado).
    const atk=g.attackers(m.to, g.turn()).map(sq=>g.get(sq)).filter(Boolean);
    if(atk.length && VAL[m.piece]>100){
      const cheapest=Math.min(...atk.map(a=>VAL[a.type]));
      const def=g.attackers(m.to, m.color).length;
      if(cheapest<VAL[m.piece] && def===0) sc-=(VAL[m.piece]-cheapest)*0.9;
      else if(def===0 && !m.captured) sc-=VAL[m.piece]*0.55;
    }
    g.undo();
    if(sc>bestScore){ bestScore=sc; best=m; }
  }
  return best;
}
async function loadEco(){
  const rows=[];
  for(const f of 'abcde'){
    const cache=`/tmp/eco-${f}.tsv`; let text;
    if(existsSync(cache)) text=readFileSync(cache,'utf8');
    else { const r=await fetch(`https://raw.githubusercontent.com/lichess-org/chess-openings/master/${f}.tsv`);
      if(!r.ok) throw new Error('descarga ECO '+f+' '+r.status); text=await r.text(); }
    for(const line of text.trim().split('\n').slice(1)){
      const [eco,name,pgn]=line.split('\t'); if(eco&&name&&pgn) rows.push({eco,name,pgn});
    }
  }
  return rows;
}
const pgnMoves = pgn => pgn.replace(/\d+\.(\.\.)?/g,' ').trim().split(/\s+/).filter(Boolean);
const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);

// Extensión con Stockfish (nodos fijos, determinista) vía UCI.
const eng = spawn(process.execPath, ['node_modules/stockfish/bin/stockfish-19-lite-single.js'], { stdio:['pipe','pipe','inherit'] });
let ebuf='', ewaiter=null, lastInfo='';
eng.stdout.on('data', d=>{ ebuf+=d; const lines=ebuf.split('\n'); ebuf=lines.pop();
  for(const l of lines){ if(l.startsWith('info depth') && l.includes(' score ')) lastInfo=l; if(ewaiter && ewaiter.re.test(l)){ const w=ewaiter; ewaiter=null; w.resolve(l); } } });
const esend=s=>eng.stdin.write(s+'\n');
const ewait=re=>new Promise(r=>ewaiter={re,resolve:r});
esend('uci'); await ewait(/uciok/);
esend('setoption name Threads value 1'); esend('setoption name Hash value 64');
async function engineEval(fen){ // cp desde blancas, nodos fijos
  lastInfo=''; esend('position fen '+fen); esend('go nodes 60000');
  const bm=await ewait(/^bestmove/);
  const m=lastInfo.match(/score (cp|mate) (-?\d+)/);
  let cp=m ? (m[1]==='mate' ? (+m[2]>0?10000:-10000) : +m[2]) : 0;
  if(fen.split(' ')[1]==='b') cp=-cp;
  return { cp, best: bm.split(' ')[1] };
}
async function engineBest(fen){ return (await engineEval(fen)).best; }
// Regla de Israel (2026-12-25): la línea llega hasta la teoría sana y
// no más allá; nunca se obliga a jugar un error. Corte antes de la
// primera jugada del alumno con pérdida > 90 cp según Stockfish
// (salvo gambitos teóricos tempranos, que se documentan a mano).
async function auditCut(moves, color){
  const g=new Chess(); const sign=color==='w'?1:-1;
  for(let ply=0; ply<moves.length; ply++){
    const isUser=(ply%2===0)===(color==='w');
    const before=g.fen(); g.move(moves[ply]);
    if(!isUser || ply<10) continue;
    const b=await engineEval(before), a=await engineEval(g.fen());
    if(sign*(b.cp-a.cp) > 90) return moves.slice(0,ply);
  }
  return moves;
}

const rows = await loadEco();
const courses=[], catalog=[];
let totalLines=0, totalPositions=0;
for(const [id,name,color,prefix,pop,idea] of FAMILIES){
  const cands = rows.filter(r=>r.name===prefix || r.name.startsWith(prefix+':') || r.name.startsWith(prefix+','))
    .map(r=>({...r,moves:pgnMoves(r.pgn)}))
    .filter(r=>r.moves.length>=6 && r.moves.length<=20)
    .sort((a,b)=>Math.abs(a.moves.length-12)-Math.abs(b.moves.length-12) || a.name.localeCompare(b.name));
  // Variantes diversas: nombre distinto tras el prefijo y semilla distinta.
  const picked=[], seenSeed=new Set(), seenVar=new Set();
  for(const c of cands){
    const variant=(c.name.slice(prefix.length).replace(/^[:,\s]+/,'')||'Línea principal').trim();
    const seedKey=c.moves.slice(0,8).join(' ');
    if(seenVar.has(variant.toLowerCase()) || seenSeed.has(seedKey)) continue;
    seenVar.add(variant.toLowerCase()); seenSeed.add(seedKey); picked.push({...c,variant});
    if(picked.length>=4) break;
  }
  if(picked.length<2) { console.warn('pocas variantes',id,picked.length); continue; }
  const lines=[]; for(let i=0;i<picked.length;i++){ const c=picked[i];
    const g=new Chess(); const moves=[];
    for(const m of c.moves){ try{ moves.push(g.move(m).san); }catch{ break; } }
    const target = 24 + ((i*2)%7); // 24-30 semijugadas = 12-15 del alumno
    while(moves.length<target && !g.isGameOver()){
      const uci=await engineBest(g.fen()); if(!uci||uci==='(none)') break;
      const mv=g.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'});
      if(!mv) break; moves.push(mv.san);
    }
    const audited=await auditCut(moves, color);
    moves.length=0; moves.push(...audited);
    const gg=new Chess(); for(const m of moves) gg.move(m);
    const userMoves=moves.filter((_,ply)=>(ply%2===0)===(color==='w')).length;
    totalPositions+=userMoves;
    const ev=evaluate(gg); const evUser=(color==='w'?ev:-ev)/100;
    const adv = evUser>0.6?'Ventaja clara: piezas más activas y plan directo contra la debilidad rival.'
      : evUser>0.2?'Ligera ventaja: mejor estructura y piezas coordinadas; hay que apretar sin precipitarse.'
      : evUser>-0.2?'Posición equilibrada con plan claro: la ventaja está en saber qué ruptura buscar.'
      : 'Posición exigente: toca defender con precisión y buscar contrajuego en la ruptura indicada.';
    lines.push({ id:`${id}-${i+1}`, title:c.variant==='Línea principal'?`${name}: línea principal`:`${name}: ${c.variant}`,
      kind: i===0?'curso':'variacion', goal:idea, moves, notes:{}, alternatives:{},
      eco:c.eco, popularity:pop-i*4, difficulty: Math.min(10, 2+Math.round((100-pop)/12)+i),
      summary:{ advantage:adv, plan:(color==='w'?'Blancas: ':'Negras: ')+idea+' '+(color==='w'?'Negras: ':'Blancas: ')+'completar desarrollo, asegurar el rey y buscar la ruptura central o de flanco que abra líneas para sus piezas mejor colocadas; si cambian piezas sin contrajuego, el final manda.' } });
  }
  totalLines+=lines.length;
  courses.push({ id, name, color, popularity:pop, idea,
    sections:[{name:'Líneas', lines}] });
  catalog.push({ id, name, eco:picked[0].eco, color, level: pop>85?'Club':pop>70?'Intermedio':'Avanzado',
    moves:lines[0].moves.slice(0,8), idea, course:id, popularity:pop });
}
courses.sort((a,b)=>b.popularity-a.popularity);
catalog.sort((a,b)=>b.popularity-a.popularity);
const out={ generated:'lichess-org/chess-openings (ECO) + extensión determinista',
  courses, catalog, stats:{ courses:courses.length, lines:totalLines, positions:totalPositions } };
esend('quit'); eng.kill();
writeFileSync(new URL('../src/openings-extra.json',import.meta.url), JSON.stringify(out));
console.log(JSON.stringify(out.stats), 'bytes', JSON.stringify(out).length);
