// F1: a blind that is all-in from posting gets no decision. usage: node f1.js <repo>
const cp=require('child_process'),fs=require('fs'),path=require('path');const {chromium}=require('playwright');
const DIR=process.argv[2],PORT=8093;const RUN=fs.mkdtempSync(path.join(require('os').tmpdir(),'op-st-'));fs.writeFileSync(path.join(RUN,'acc.json'),'{}');
const srv=cp.spawn('node',['server.js'],{cwd:DIR,env:Object.assign({},process.env,{PORT,DATA_FILE:path.join(RUN,'acc.json')}),stdio:'ignore'});
(async()=>{for(let i=0;i<50;i++){try{await fetch(`http://127.0.0.1:${PORT}/api/config`);break}catch{await new Promise(r=>setTimeout(r,200))}}
const b=await chromium.launch();const p=await b.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto(`http://127.0.0.1:${PORT}/`);await p.waitForTimeout(800);
const R=await p.evaluate(async()=>{const R=[];const ok=(n,c,i)=>R.push([c?'PASS':'FAIL',n,i||'']);
 function start(n,stack){$('soloBots').value='0';const S=$('num');if(![...S.options].some(o=>o.value==String(n))){const o=document.createElement('option');o.textContent=String(n);S.appendChild(o)}S.value=String(n);renderPlayers();
  sel='d20';$('ante').value='0';if($('levelMin'))$('levelMin').value='0';startSession();clearInterval(timer);clearTimeout(nextTimer);G.auto=false;G.botSeats=[];G.p.forEach(q=>{q.stack=stack});G.button=0;G.lastBB=null;G.hand=0;G.street='SHOWDOWN'}
 const wait=()=>new Promise(r=>setTimeout(r,6000));
 // HU: button (SB) has less than the small blind
 start(2,10000);G.p[0].stack=Math.floor(G.sb/2);newHand();
 ok('HU: SB all-in from posting is not asked to act',G.current!==0,'cur '+G.current+' street '+G.street);
 ok('HU: SB short all-in -> BB has nothing to call, board runs out',G.street==='SHOWDOWN'||G.board.length===5,'street '+G.street+' board '+G.board.length);
 // HU: BB has less than the big blind; button must still act (call/fold)
 start(2,10000);G.p[1].stack=Math.floor(G.bb/2);newHand();
 ok('HU: short BB -> button still decides',G.current===0&&G.street==='PREFLOP','cur '+G.current);
 // HU: both all-in from blinds
 start(2,10000);G.p[0].stack=G.sb;G.p[1].stack=G.bb;newHand();
 ok('HU: both all-in from blinds -> runout, nobody asked',G.current==null&&G.board.length===5,'cur '+G.current+' board '+G.board.length);
 // 3 handed: SB and BB short, button decides
 start(3,10000);G.p[1].stack=Math.floor(G.sb/2);G.p[2].stack=Math.floor(G.bb/2);newHand();
 ok('3-way: short blinds, button decides',G.current===0,'cur '+G.current);
 // guard: act() on an all-in seat does not fold it
 start(2,10000);newHand();const i=G.current;G.p[i].allin=true;revealSeat=i;act('fold');
 ok('act() guard: all-in seat cannot fold',!G.p[i].fold,'fold '+G.p[i].fold);
 return R});
R.forEach(r=>console.log(r.join('  ')));console.log('ERR',errs);await b.close();srv.kill();
console.log(R.every(r=>r[0]==='PASS')&&!errs.length?'ALL OK':'FAILED');process.exit(0)})();
