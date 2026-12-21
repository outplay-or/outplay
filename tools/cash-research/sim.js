// bots-only cash simulation. usage: node sim.js <repo> <pro|live> <hands>
const cp=require('child_process'),fs=require('fs'),path=require('path'),os=require('os');const {chromium}=require('playwright');
const DIR=process.argv[2],LV=process.argv[3]||'pro',N=+(process.argv[4]||3000),PORT=8096+(LV==='live'?1:0);
const RUN=fs.mkdtempSync(path.join(os.tmpdir(),'op-cv-'));fs.writeFileSync(path.join(RUN,'acc.json'),'{}');
const srv=cp.spawn('node',['server.js'],{cwd:DIR,env:Object.assign({},process.env,{PORT,DATA_FILE:path.join(RUN,'acc.json')}),stdio:'ignore'});
(async()=>{for(let i=0;i<50;i++){try{await fetch(`http://127.0.0.1:${PORT}/api/config`);break}catch{await new Promise(r=>setTimeout(r,200))}}
const b=await chromium.launch();const p=await b.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto(`http://127.0.0.1:${PORT}/`);await p.waitForTimeout(1000);
const R=await p.evaluate(async([LV,N])=>{
 const S=$('num');if(![...S.options].some(o=>o.value=='6')){const o=document.createElement('option');o.textContent='6';S.appendChild(o)}S.value='6';renderPlayers();
 $('soloBots').value='5';sel='c100';$('ante').value='0';startSession();clearInterval(timer);clearTimeout(nextTimer);
 G.botLevel=LV;G.auto=false;G.botSeats=[0,1,2,3,4,5];G.persona={};
 const st={};const inc=(k,f)=>{st[k]=st[k]||[0,0];st[k][1]++;if(f)st[k][0]++};
 const pos=(i)=>G._opPos&&G._opPos.map[i];
 let err=0;
 for(let h=0;h<N;h++){
  G.p.forEach(q=>{q.stack=100*G.bb;q.busted=false});G.street='SHOWDOWN';G.ended=false;G.button=(G.button+1)%6;G.lastBB=null;
  try{newHand()}catch(e){err++;continue}
  let guard=0;
  while(G.current!=null&&G.street!=='SHOWDOWN'&&guard++<80){const i=G.current;let d;try{d=botDecide(i)}catch(e){err++;break}revealSeat=i;act(d.type,d.amount)}
  const A=(G.hs&&G.hs.acts)||[];const pre=A.filter(a=>a.st==='PREFLOP'),P=G._opPos?G._opPos.map:{};
  // first in
  let opened=false,firstR=null;
  for(const a of pre){const c=P[a.i];if(!opened){if(c!=='BB')inc('open '+c,a.t==='raise');if(a.t==='raise'){opened=true;firstR=a}}}
  if(firstR){const oc=P[firstR.i],sz=firstR.to/G.bb;inc('open size '+oc+' '+sz.toFixed(1),true);
   const after=pre.slice(pre.indexOf(firstR)+1);const r2=after.find(a=>a.t==='raise');
   // BB facing a BTN open with nobody else in
   const bbA=after.find(a=>P[a.i]==='BB');const before=bbA?after.slice(0,after.indexOf(bbA)):[];
   if(bbA&&!before.some(a=>a.t!=='fold')){const k='BB vs '+oc;inc(k+' 3bet',bbA.t==='raise');inc(k+' call',bbA.t==='call');inc(k+' fold',bbA.t==='fold')}
   if(r2){const op=after.slice(after.indexOf(r2)+1).find(a=>a.i===firstR.i);if(op&&after.slice(0,after.indexOf(r2)).every(a=>a.t==='fold')){inc('vs3bet fold '+oc,op.t==='fold');inc('vs3bet 4bet '+oc,op.t==='raise');inc('vs3bet fold ALL',op.t==='fold');inc('vs3bet 4bet ALL',op.t==='raise')}}
  }
  // flop heads-up single raised pot
  const nR=pre.filter(a=>a.t==='raise').length;const fl=A.filter(a=>a.st==='FLOP');
  const inFlop=[...new Set(fl.map(a=>a.i))];
  if(nR===1&&inFlop.length===2&&firstR){const pfa=firstR.i;const pa=fl.findIndex(a=>a.i===pfa);
   if(pa>=0){const before=fl.slice(0,pa);if(!before.some(a=>a.t==='bet'||a.t==='raise')){inc('cbet SRP',fl[pa].t==='bet');
     if(fl[pa].t==='bet'){const resp=fl.slice(pa+1).find(a=>a.i!==pfa);if(resp)inc('fold vs cbet',resp.t==='fold')}}}}
  if(nR===2&&inFlop.length===2){const bets=fl.filter(a=>a.t==='bet'||a.t==='raise');if(bets.length>=2){const me=bets[0].i;const resp=fl.slice(fl.indexOf(bets[1])+1).find(a=>a.i===me);if(resp)inc('3bp fold vs flop raise',resp.t==='fold')}}
 }
 const out={};for(const k in st)if(!/open size/.test(k)||st[k][1]>20)out[k]=[Math.round(1000*st[k][0]/st[k][1])/10,st[k][1]];return {out,err}},[LV,N]);
const ks=Object.keys(R.out).sort();for(const k of ks)if(!/open size/.test(k))console.log(k.padEnd(28),R.out[k][0]+'%','n='+R.out[k][1]);
console.log('sizes',ks.filter(k=>/open size/.test(k)).map(k=>k.replace('open size ','')+':'+R.out[k][1]).join(' '));
console.log('ERR',R.err,errs.slice(0,3));await b.close();srv.kill();process.exit(0)})();
