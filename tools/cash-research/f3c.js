const fs=require('fs'),path=require('path'),vm=require('vm');
const src=fs.readFileSync(path.join(process.argv[2],'src','pro.js'),'utf8');
const a0=src.indexOf("const DR = (() => {"),a1=src.indexOf("})();",a0)+5;const DR=vm.runInNewContext(src.slice(a0,a1)+"\nDR;");
const cb=k=>k.length===2?6:k[2]==='s'?4:12;
const BL=DR.parse("A5s-A2s:0.6,K9s:0.4,K8s:0.3,Q9s:0.3,J9s:0.3,T8s:0.3,97s:0.3,AJo:0.2,KQo:0.2");
const TIGHT={base:{EP:["EP9",1],HJ:["EP9",1,"EP",0.4],CO:["EP",1],BTN:["CO",1],SB:["CO",1]},pool:{EP:["EP9",0.6],HJ:["EP9",0.7],CO:["EP",0.6],BTN:["EP",0.8],SB:["HJ",0.8]}};
for(const kind of ['base','pool'])for(const pos of ['EP','HJ','CO','BTN','SB']){
 const side=pos==='SB'?'OOP':'IP';const O=DR.CASH.RFI[pos],[V,B,C]=DR.F3[side];const tl=TIGHT[kind][pos];
 let n=0,a4=0,c=0;
 for(const k in O){const o=Math.min(1,O[k])*cb(k);let wv=V[k]||0,wb=B[k]||0,wc=C[k]||0;
  if(kind==='base'){if(['CO','BTN','SB'].includes(pos))wb=Math.max(wb,BL[k]||0)}else{wb=0;wc*=0.8}
  for(let z=0;z<tl.length;z+=2)wc=Math.max(wc,(DR.RFI[tl[z]][k]||0)*tl[z+1]);const ag=Math.min(1,wv+wb);wc=Math.min(wc,1-ag);n+=o;a4+=o*ag;c+=o*wc}
 console.log(kind,pos,'4bet',(100*a4/n).toFixed(1),'call',(100*c/n).toFixed(1),'fold',(100*(n-a4-c)/n).toFixed(1))}
