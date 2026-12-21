// F2: PKO bounty paid once, after the runout. usage: node f2.js <repo>
const cp=require('child_process'),fs=require('fs'),path=require('path');const {chromium}=require('playwright');
const DIR=process.argv[2],PORT=8094;const RUN=fs.mkdtempSync(path.join(require('os').tmpdir(),'op-st-'));fs.writeFileSync(path.join(RUN,'acc.json'),'{}');
const srv=cp.spawn('node',['server.js'],{cwd:DIR,env:Object.assign({},process.env,{PORT,DATA_FILE:path.join(RUN,'acc.json')}),stdio:'ignore'});
(async()=>{for(let i=0;i<50;i++){try{await fetch(`http://127.0.0.1:${PORT}/api/config`);break}catch{await new Promise(r=>setTimeout(r,200))}}
const b=await chromium.launch();const p=await b.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto(`http://127.0.0.1:${PORT}/`);await p.waitForTimeout(800);
const R=await p.evaluate(async()=>{const R=[];const ok=(n,c,i)=>R.push([c?'PASS':'FAIL',n,i||'']);
 const S=$('num');if(![...S.options].some(o=>o.value=='3')){const o=document.createElement('option');o.textContent='3';S.appendChild(o)}S.value='3';renderPlayers();$('soloBots').value='0';sel='d20';$('ante').value='0';
 $('tourneyFormat').value='1';try{$('tourneyFormat').dispatchEvent(new Event('change'))}catch(e){}
 startSession();clearInterval(timer);clearTimeout(nextTimer);G.auto=false;G.botSeats=[];
 ok('bounty tournament on',!!G.bountyOn,'bountyOn '+G.bountyOn+' bounty '+JSON.stringify(G.bounty));
 G.bounty=[20,20,20];G.bountiesWon=[0,0,0];G.bustedTracked=[false,false,false];
 G.p.forEach(q=>q.stack=40*G.bb);G.p[0].stack=5*G.bb;G.button=0;G.lastBB=null;G.hand=0;G.street='SHOWDOWN';newHand();
 G.p[0].hole=['7c','2d'];G.p[1].hole=['As','Ah'];G.p[2].hole=['3c','4d'];
 G.deck=['Td','Jc','5h','8d','4c','3s','9h','7d','2c'];
 const A=(t)=>{revealSeat=G.current;act(t)};
 A('jam');/*btn 2000*/A('call');/*sb*/A('fold');/*bb*/
 // runout is animating now
 for(let k=0;k<20;k++)render();
 const during=JSON.stringify(G.bountiesWon);
 ok('nothing paid while the board is still being revealed',G.bountiesWon.every(x=>x===0),during);
 await new Promise(r=>setTimeout(r,9000));
 for(let k=0;k<20;k++)render();
 ok('busted player bounty paid to the winner, once',G.bountiesWon[1]===10&&G.bounty[1]===30&&G.bounty[0]===0,'won '+JSON.stringify(G.bountiesWon)+' bounty '+JSON.stringify(G.bounty)+' stacks '+G.p.map(q=>q.stack));

 // hand 2: Noam (seat 2) is all-in preflop, the other two keep playing on the flop; he wins in the end
 G.street='SHOWDOWN';G.button=1;G.p[0].stack=40*G.bb;G.p[2].stack=5*G.bb;G.bustedTracked[0]=false;G.bounty[0]=20;newHand();
 G.p[0].hole=['7c','2d'];G.p[1].hole=['8c','3d'];G.p[2].hole=['As','Ah'];
 G.deck=['Td','Jc','5h','8d','4c','Ks','9h','6d','2c'];
 let guard=0;while(G.street==='PREFLOP'&&G.current!=null&&guard++<10){const i=G.current;revealSeat=i;act(i===2?'jam':'call')}
 await new Promise(r=>setTimeout(r,500));
 ok('flop with an all-in player and two still betting',G.street==='FLOP'&&G.current!=null,'street '+G.street+' log '+G.log.join('|'));
 ok('all-in player still in the hand: no bounty taken from him mid-hand',G.bounty[2]===20&&!G.bustedTracked[2],'bounty '+JSON.stringify(G.bounty)+' won '+JSON.stringify(G.bountiesWon));
 guard=0;while(G.current!=null&&G.street!=='SHOWDOWN'&&guard++<20){revealSeat=G.current;act('call')}
 await new Promise(r=>setTimeout(r,9000));
 ok('after the hand: he won, keeps his bounty',G.bounty[2]===20&&G.p[2].stack>0,'bounty '+JSON.stringify(G.bounty)+' stacks '+G.p.map(q=>q.stack));
 return R});
R.forEach(r=>console.log(r.join('  ')));console.log('ERR',errs);await b.close();srv.kill();
console.log(R.every(r=>r[0]==='PASS')&&!errs.length?'ALL OK':'FAILED');process.exit(0)})();
