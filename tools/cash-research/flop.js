const cp=require('child_process'),fs=require('fs'),path=require('path'),os=require('os');const {chromium}=require('playwright');
const DIR=process.argv[2],PORT=8095;const RUN=fs.mkdtempSync(path.join(os.tmpdir(),'op-cv-'));fs.writeFileSync(path.join(RUN,'acc.json'),'{}');
const srv=cp.spawn('node',['server.js'],{cwd:DIR,env:Object.assign({},process.env,{PORT,DATA_FILE:path.join(RUN,'acc.json')}),stdio:'ignore'});
(async()=>{for(let i=0;i<50;i++){try{await fetch(`http://127.0.0.1:${PORT}/api/config`);break}catch{await new Promise(r=>setTimeout(r,200))}}
const b=await chromium.launch();const p=await b.newPage();await p.goto(`http://127.0.0.1:${PORT}/`);await p.waitForTimeout(800);
const R=await p.evaluate(()=>{const DR=OPRO.ranges,RK='23456789TJQKA',SU='shdc';
 const deck=[];for(const r of RK)for(const s of SU)deck.push(r+s);
 const combosOf=k=>{const out=[];for(const a of SU)for(const c of SU){const x=k[0]+a,y=k[1]+c;if(k.length===2){if(a<c)out.push([x,y])}else if(k[2]==='s'?a===c:a!==c)out.push([x,y])}return out};
 const sample=(m)=>{const L=[];for(const k in m){const w=Math.min(1,m[k]);for(const h of combosOf(k))L.push([h,w])}return L};
 const BTN=sample(DR.CASH.RFI.BTN);
 const BBc=(()=>{const [a,c]=DR.CASH.VS["BB:BTN"];const m={};for(const k in c)m[k]=Math.min(c[k],1-Math.min(1,a[k]||0));return sample(m)})();
 const cls=(b)=>{const r=b.map(c=>RK.indexOf(c[0])),mono=new Set(b.map(c=>c[1])).size===1;return mono?'mono':Math.max(...r)<=7?'low':'other'};
 const res={};
 const run=(L,tag,N)=>{for(let n=0;n<N;n++){const [h,w]=L[(Math.random()*L.length)|0];if(Math.random()>w){n--;continue}
   const rest=deck.filter(c=>c!==h[0]&&c!==h[1]);const bd=[];while(bd.length<3){const c=rest[(Math.random()*rest.length)|0];if(!bd.includes(c))bd.push(c)}
   const m=GTO.made(h,bd),d=drawStrength(h,bd),bc=cls(bd);const cat=m>=0.55||d>0.3?'S':m>=0.26?'M':d>0.15?'D':'A';
   const key=tag+' '+bc;res[key]=res[key]||{n:0,S:0,M:0,D:0,A:0};res[key].n++;res[key][cat]++;const ka=tag+' all';res[ka]=res[ka]||{n:0,S:0,M:0,D:0,A:0};res[ka].n++;res[ka][cat]++}};
 run(BTN,'BTN',20000);run(BBc,'BBcall',20000);
 for(const k in res){const o=res[k];for(const c of 'SMDA')o[c]=Math.round(100*o[c]/o.n)}return res});
for(const k in R)console.log(k,JSON.stringify(R[k]));await b.close();srv.kill();process.exit(0)})();
