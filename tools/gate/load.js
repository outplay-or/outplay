// Local load simulator for server.js. Never point this at the live site.
// Start a local server without ADMIN_PASSWORD first (open mode); one fresh server per run.
// usage: node load.js <port> <pid> <mode> <n> <secs>
//   mode static : n clients loop GET / + /api/config (+ /lab every 5th)
//   mode rooms  : n rooms x 9 seats, host loop every 500ms, 8 guests long-polling, a hand every ~20s
const http=require('http');const fs=require('fs');
const [,,PORT,PID,MODE,N,SECS]=process.argv;const n=+N,secs=+SECS;
const agent=new http.Agent({keepAlive:true,maxSockets:5000});
const lat=[];let errs=0,codes={},bytes=0,reqs=0,lp=0;
function req(method,path,body,hdr,track=true){return new Promise(res=>{const t0=Date.now();const data=body?JSON.stringify(body):null;
 const r=http.request({host:'127.0.0.1',port:PORT,method,path,agent,headers:Object.assign({'content-type':'application/json','accept-encoding':'gzip'},data?{'content-length':Buffer.byteLength(data)}:{},hdr||{})},rs=>{let len=0;const ch=[];rs.on('data',c=>{len+=c.length;ch.push(c)});rs.on('end',()=>{if(track){lat.push(Date.now()-t0);reqs++;bytes+=len;codes[rs.statusCode]=(codes[rs.statusCode]||0)+1;if(rs.statusCode>=500)errs++}let j=null;try{j=JSON.parse(Buffer.concat(ch).toString())}catch(e){}res({s:rs.statusCode,j})})});
 r.on('error',()=>{errs++;res({s:0})});r.setTimeout(30000,()=>{r.destroy()});if(data)r.write(data);r.end()})}
const rss=()=>{try{return Math.round(+fs.readFileSync('/proc/'+PID+'/status','utf8').match(/VmRSS:\s+(\d+)/)[1]/1024)}catch(e){return -1}};
const end=Date.now()+secs*1000;let peak=0;const mon=setInterval(()=>{peak=Math.max(peak,rss())},500);
// event-loop health probe: a tiny request every 250ms, measured separately
const probe=[];(async()=>{while(Date.now()<end){const t=Date.now();await req('GET','/api/health',null,null,false);probe.push(Date.now()-t);await new Promise(r=>setTimeout(r,250))}})();
const tok=()=>require('crypto').randomBytes(18).toString('base64').replace(/[+/=]/g,'x');
async function staticClient(k){let i=0;while(Date.now()<end){await req('GET','/');await req('GET','/api/config');if(++i%5===0)await req('GET','/lab');}}
async function room(r){
 const code='L'+r.toString(36).toUpperCase().padStart(5,'0'),ht=tok(),H={'x-host-token':ht};
 const seats=['Coach'].concat(Array(8).fill(null));
 let x=await req('POST','/api/kv/set',{key:`room_${code}_meta`,value:JSON.stringify({n:9,modeKey:'d20',sb:1250,bb:2500,bba:2500,levelMinutes:10,seats,perms:{review:true},started:false,ended:false,createdAt:Date.now()})},H);
 if(x.s!==200){console.log('create failed',x.s,x.j);return}
 const g=[];for(let s=1;s<9;s++){const c=await req('POST','/api/kv/claim-seat',{key:`room_${code}_meta`,name:'P'+r+'_'+s});if(c.j&&c.j.seat>0)g.push({seat:c.j.seat,tok:c.j.token})}
 if(g.length<8)console.log('room',code,'seated',g.length);
 const pad=(k)=>'x'.repeat(k);let ver={},hist=[],hand=0;
 // guests: long-poll their own state key
 g.forEach(q=>{(async()=>{let v=0;while(Date.now()<end){const y=await req("GET",`/api/kv/get?key=room_${code}_state_s${q.seat}&since=${v}&wait=20000`,null,{"x-seat":String(q.seat),"x-seat-token":q.tok},false);lp++;if(y.j&&y.j.ver!=null)v=y.j.ver;else await new Promise(r=>setTimeout(r,400))}})()});
 // a guest action now and then
 g.forEach(q=>{(async()=>{while(Date.now()<end){await new Promise(r=>setTimeout(r,9000+Math.random()*9000));await req('POST','/api/kv/append',{key:`room_${code}_queue`,item:{seat:q.seat,type:'call'}},{'x-seat':String(q.seat),'x-seat-token':q.tok})}})()});
 // host loop
 let tick=0,lastHand=Date.now();
 while(Date.now()<end){tick++;await req('POST','/api/kv/drain',{key:`room_${code}_queue`,wait:120},H);
  const jobs=[];const changed=tick%3===0;// state changes ~ every 1.5s
  if(changed){jobs.push(req('POST','/api/kv/set',{key:`room_${code}_state`,value:pad(4600)+tick},H));for(const q of g)jobs.push(req('POST','/api/kv/set',{key:`room_${code}_state_s${q.seat}`,value:pad(5200)+tick},H))}
  if(Date.now()-lastHand>20000){lastHand=Date.now();hand++;hist.push(pad(3000));const hv=JSON.stringify(hist);jobs.push(req('POST','/api/kv/set',{key:`room_${code}_hist_full`,value:hv},H));for(const q of g)jobs.push(req('POST','/api/kv/set',{key:`room_${code}_hist_s${q.seat}`,value:hv},H))}
  if(tick%8===0)jobs.push(req('GET',`/api/kv/get?key=room_${code}_meta`,null,H));
  await Promise.all(jobs);await new Promise(r=>setTimeout(r,500))}
}
(async()=>{const t0=Date.now();const base=rss();const ps=[];
 if(MODE==='static')for(let k=0;k<n;k++)ps.push(staticClient(k));else for(let r=0;r<n;r++){ps.push(room(r));await new Promise(r=>setTimeout(r,50))}
 await Promise.all(ps);clearInterval(mon);
 const q=(a,p)=>{const s=a.slice().sort((x,y)=>x-y);return s.length?s[Math.min(s.length-1,Math.floor(p*s.length))]:0};
 const dur=(Date.now()-t0)/1000;
 console.log(JSON.stringify({mode:MODE,n,secs:Math.round(dur),reqs,rps:Math.round(reqs/dur),longPolls:lp,p50:q(lat,.5),p95:q(lat,.95),p99:q(lat,.99),errs,codes,MBout:Math.round(bytes/1e6),rssStartMB:base,rssPeakMB:peak,rssEndMB:rss(),probeP50:q(probe,.5),probeP95:q(probe,.95),probeMax:Math.max(...probe)}));
 process.exit(0)})();
