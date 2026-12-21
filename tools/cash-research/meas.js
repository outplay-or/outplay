// print range sizes of DR tables. usage: node meas.js <repo>
const fs=require('fs'),path=require('path'),vm=require('vm');
const src=fs.readFileSync(path.join(process.argv[2],'src','pro.js'),'utf8');
const a0=src.indexOf("const DR = (() => {"),a1=src.indexOf("})();",a0)+5;
const DR=vm.runInNewContext(src.slice(a0,a1)+"\nDR;");
const combos=k=>k.length===2?6:k[2]==='s'?4:12;
const pct=m=>{let n=0;for(const k in m)n+=Math.min(1,m[k])*combos(k);return (100*n/1326).toFixed(1)};
const out={};
for(const p in DR.RFI)console.log('RFI',p,pct(DR.RFI[p]));
const C=DR.CASH||{};
if(C.RFI)for(const p in C.RFI)console.log('CASH RFI',p,pct(C.RFI[p]));
const eff=(a,b)=>{const m={};for(const h in b)m[h]=Math.min(b[h],1-Math.min(1,a[h]||0));return m};
const show=(lab,V)=>{for(const k in V){const t=pct(V[k][0]),c=pct(eff(V[k][0],V[k][1]));console.log(lab,k,'3b',t,'call',c,'fold',(100-t-c).toFixed(1))}};
show('VS',DR.VS); if(C.VS)show('CASH VS',C.VS);
if(C.SBL)console.log('CASH SB limp',pct(C.SBL));
