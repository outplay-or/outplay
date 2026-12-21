const fs=require('fs'),path=require('path'),vm=require('vm');
const src=fs.readFileSync(path.join(process.argv[2],'src','pro.js'),'utf8');
const a0=src.indexOf("const DR = (() => {"),a1=src.indexOf("})();",a0)+5;const DR=vm.runInNewContext(src.slice(a0,a1)+"\nDR;");
const cb=k=>k.length===2?6:k[2]==='s'?4:12;
for(const [g,f,ba] of [["EP",0.75,"early"],["HJ",0.75,"early"],["CO",0.55,"late"],["BTN",0.55,"late"]]){const [T3,TC]=DR.CASH.VS["BB:"+g];
 const ks=new Set([...Object.keys(T3),...Object.keys(TC),...Object.keys(DR.BBA[ba])]);
 const r={};for(const sz of [2,2.5,3]){let n=0;for(const k of ks){const w3=Math.min(1,T3[k]||0);let wc=TC[k]||0;if(sz<=2.2)wc=Math.max(wc,(DR.BBA[ba][k]||0)*f);else if(sz>=2.8)wc*=0.75;wc=Math.min(wc,1-w3);n+=(w3+wc)*cb(k)}r[sz]=(100*n/1326).toFixed(1)}
 console.log('BB vs',g,'defend at 2/2.5/3BB:',r[2],r[2.5],r[3])}
