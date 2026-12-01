// THE FRAME PROBE: boots the game under ?perf=1, runs bench scenes, and reports per frame what the bench cannot: a CPU
// profile by function, a histogram of frames over 12 ms by owning system with GL-blocked ms, GPU ms and bytes uploaded,
// the worst frames with their section split, every GL call that blocked over 4 ms with the object being drawn, the shader
// programs created in play (diffed against the nearest warmed key), light-set changes, GPU spikes vs upload times.
//   node bench/probe.mjs B2o,B3o          env: CAP=120 (pacer, default) ABQ=noshadow=1 (extra query) EVAL="__hc.ocean3Refl(false)"
//   TRACE=path.json (Chrome trace, fresh profile)  COLD=1 (wipe the shader cache)  GENSLICE=32  CSSAB=1|2 (hide CSS fx / DOM)
// The GL wrapper must never wrap 'constructor': three decides WebGL2 by gl.constructor.name and silently ran WebGL1 paths.
// the JS stack that made it, then runs bench scenes. Usage: node bench/tmp-stall-probe.mjs B1o,B2o
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import http from 'node:http';
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright-core';
import os from 'node:os';
// HIGH PRIORITY FOR THE WHOLE BENCH TREE (Chrome inherits the class): this desktop runs other sessions' node work and a browser
// at the same time, and a p99 measured under their contention is their number, not the game's. Measured 30 Nov: 56% CPU idle load.
try{ os.setPriority(os.constants.priority.PRIORITY_HIGH); }catch(e){}
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')), '..');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const SCENES = (process.argv[2]||'B1o,B2o').split(',');
function freePort(){ return new Promise((res,rej)=>{ const s=createServer(); s.listen(0,'127.0.0.1',()=>{ const p=s.address().port; s.close(()=>res(p)); }); s.on('error',rej); }); }
function waitHttp(url,t=20000){ return new Promise((res,rej)=>{ const t0=Date.now();
  (function poll(){ const rq=http.get(url,r=>{r.resume();res();}); rq.on('error',()=>{ if(Date.now()-t0>t)rej(new Error('down')); else setTimeout(poll,250); }); })(); }); }
const WRAP = `(()=>{ const P=WebGL2RenderingContext.prototype; window.__glSlow=[]; window.__glArm=false; window.__glSrc=[]; window.__glN={}; window.__glBytes=0;
  for(const k of Object.getOwnPropertyNames(P)){ const d=Object.getOwnPropertyDescriptor(P,k); if(!d||typeof d.value!=='function'||k==='constructor')continue;
    const f=d.value; if(k==='shaderSource'){ P[k]=function(sh,src){ if(window.__glArm){ const nm=(src.match(/#define SHADER_NAME (\S+)/)||[])[1]||'?'; const defs=(src.match(/^#define [A-Z_]+/gm)||[]).filter(x=>!/SHADER_NAME|SHADER_TYPE|GAMMA|USE_FOG|FOG_EXP2/.test(x)).map(x=>x.slice(8)).join(','); window.__glSrc.push(nm+' ['+defs.slice(0,160)+']'); } return f.apply(this,arguments); }; continue; }
      P[k]=function(){ if(!window.__glArm) return f.apply(this,arguments); if(/^(draw|tex|compressedTex|bufferData|bufferSubData|useProgram|bindTexture|bindBuffer|uniform)/.test(k)){ window.__glN[k]=(window.__glN[k]||0)+1; if(k==='bufferData'&&arguments[1]&&arguments[1].byteLength){ window.__glBytes+=arguments[1].byteLength; window.__glBytesAcc=(window.__glBytesAcc||0)+arguments[1].byteLength; } if((k==='bufferSubData')&&arguments[2]&&arguments[2].byteLength) window.__glBytesAcc=(window.__glBytesAcc||0)+arguments[2].byteLength; if(/^texImage|^texSubImage/.test(k)){ const last=arguments[arguments.length-1]; if(last&&last.byteLength) window.__glBytesAcc=(window.__glBytesAcc||0)+last.byteLength; } } const t=performance.now(); const r=f.apply(this,arguments); const ms=performance.now()-t; if(ms>0.5) window.__glBlockAcc=(window.__glBlockAcc||0)+ms;
      if(ms>4 && window.__glSlow.length<400) window.__glSlow.push({k,ms:+ms.toFixed(1),obj:window.__curObj||'',bytes:(k==='bufferData'||k==='bufferSubData')?((arguments[1]&&arguments[1].byteLength)||(arguments[2]&&arguments[2].byteLength)||arguments[1]):undefined,src:window.__glSrc.slice(-2).join(' | '),st:(new Error().stack||'').split('\\n').slice(2,9).map(s=>s.trim().replace(/https?:\\/\\/[^/]+\\//,'')).join(' < ')});
      return r; }; } })();`;
(async()=>{
  const port=await freePort();
  const server=spawn(process.execPath,[path.join(ROOT,'server.js')],{cwd:ROOT,env:{...process.env,PORT:String(port),NO_OPEN:'1'},stdio:'ignore'});
  const base='http://127.0.0.1:'+port; await waitHttp(base+'/index.html');
  const PROFILE=path.join(ROOT,'bench','.profile'); if(process.env.COLD) fs.rmSync(PROFILE,{recursive:true,force:true});
  const LAUNCH={executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,viewport:{width:1920,height:1080},deviceScaleFactor:1,
    args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=d3d11','--mute-audio','--disable-frame-rate-limit','--disable-gpu-vsync','--enable-webgl-developer-extensions']};
  // tracing needs a Browser object, which a persistent context does not give: a TRACE run uses a fresh profile
  const browser = process.env.TRACE ? await (async()=>{ const b=await chromium.launch(LAUNCH); const c=await b.newContext({viewport:LAUNCH.viewport,deviceScaleFactor:1}); c._b=b; return c; })() : await chromium.launchPersistentContext(PROFILE,LAUNCH);
  try{
    const page=await browser.newPage();
    await page.addInitScript(WRAP);
    let warnN=0, warnEx=''; page.on('console',m=>{ const t=m.text(); if(m.type()==='warning'||m.type()==='error'){ warnN++; if(!warnEx) warnEx=t.slice(0,160); } if(/warmgate/i.test(t)) console.log('CONSOLE',t.slice(0,400)); });
    page.on('pageerror',e=>console.log('PAGEERROR',String(e.message).slice(0,200)));
    await page.goto(base+'/index.html?perf=1&debug=1&t=210'+(process.env.ABQ?('&'+process.env.ABQ):'')+'&capfps='+(process.env.CAP||'120'),{waitUntil:'load',timeout:120000});
    await page.waitForFunction(`(()=>{try{return document.getElementById('load').style.display==='none';}catch(e){return false;}})()`,null,{timeout:240000});
    if(process.env.CSSAB==='1') await page.addStyleTag({content:'*{filter:none!important;backdrop-filter:none!important;box-shadow:none!important;text-shadow:none!important}'}); if(process.env.CSSAB==='2') await page.addStyleTag({content:'body > *:not(#c){display:none!important}'});
    if(process.env.EVAL) console.log('EVAL ->', JSON.stringify(await page.evaluate(process.env.EVAL)));
    await page.evaluate('window.__hcPERF.arm()'); if(process.env.GENSLICE) await page.evaluate('window.__hcPERF.set("genColumnSlice",'+process.env.GENSLICE+')'); await sleep(4000);
    for(const sc of SCENES){
      await page.evaluate('window.__glSlow.length=0; window.__glSrc.length=0; window.__glN={}; window.__glBytes=0; window.__glArm=true'); warnN=0; warnEx='';
      const cdp=await page.context().newCDPSession(page); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval',{interval:250}); await cdp.send('Profiler.start');
      const keys0=new Set(await page.evaluate('window.__hcPERF.programKeys()'));
      const TRACE=process.env.TRACE; if(TRACE) await browser._b.startTracing(page,{path:TRACE,categories:['gpu','disabled-by-default-gpu.service','disabled-by-default-gpu.device','disabled-by-default-gpu.angle','toplevel','disabled-by-default-gpu.graphite.dawn']});
      await page.evaluate(`window.__hcPERF.start(${JSON.stringify(sc)},{durScale:0.25})`);
      const t0=Date.now(); while(await page.evaluate('window.__hcPERF.active()') && Date.now()-t0<240000) await sleep(500);
      const res=await page.evaluate('window.__hcPERF.result()');
      if(TRACE){ await browser._b.stopTracing(); console.log('trace written'); }
      if(false){ const tr=JSON.parse(fs.readFileSync(TRACE,'utf8')); const ev=tr.traceEvents||tr; const pname={}; for(const e of ev){ if(e.ph==='M'&&e.name==='process_name') pname[e.pid]=e.args.name; }
        const agg={}; for(const e of ev){ if(e.ph!=='X'||!(e.dur>0)) continue; const k=(pname[e.pid]||e.pid)+' :: '+e.name; (agg[k]=agg[k]||{n:0,sum:0,max:0,args:null}); agg[k].n++; agg[k].sum+=e.dur; if(e.dur>agg[k].max){ agg[k].max=e.dur; agg[k].args=JSON.stringify(e.args||{}).slice(0,120); } }
        console.log('TRACE events by max duration (ms):'); for(const [k,v] of Object.entries(agg).sort((a,b)=>b[1].max-a[1].max).slice(0,28)) console.log('  max '+(v.max/1000).toFixed(1).padStart(7)+'  sum '+(v.sum/1000).toFixed(0).padStart(7)+'  n '+String(v.n).padStart(6)+'  '+k.slice(0,90)+'  '+(v.args||'')); }
      { const {profile}=await cdp.send('Profiler.stop'); const self=new Map(), byId=new Map(); for(const n of profile.nodes) byId.set(n.id,n);
        const dt=profile.timeDeltas; for(let i=0;i<profile.samples.length;i++){ const id=profile.samples[i]; self.set(id,(self.get(id)||0)+(dt[i]||0)); }
        const parent=new Map(); for(const n of profile.nodes) for(const c of (n.children||[])) parent.set(c,n.id);
        const total=new Map(); for(const [id,us] of self){ let cur=id; const seen=new Set(); while(cur!=null && !seen.has(cur)){ seen.add(cur); total.set(cur,(total.get(cur)||0)+us); cur=parent.get(cur); } }
        const name=n=>{ const f=n.callFrame; return (f.functionName||'(anon)')+' '+(f.url||'').replace(/^.*[/]/,'').slice(0,28)+':'+(f.lineNumber+1); };
        const aggS={}, aggT={}; for(const n of profile.nodes){ const k=name(n); aggS[k]=(aggS[k]||0)+(self.get(n.id)||0); aggT[k]=(aggT[k]||0)+(total.get(n.id)||0); }
        const tot=[...self.values()].reduce((a,b)=>a+b,0)/1000;
        console.log('PROFILE total '+tot.toFixed(0)+' ms; top SELF:'); for(const [k,v] of Object.entries(aggS).sort((a,b)=>b[1]-a[1]).slice(0,22)) console.log('  self '+(v/1000).toFixed(0).padStart(6)+' ms  '+k);
        for(const n of profile.nodes){ if(n.callFrame.functionName!=='updateSky') continue; const kids=(n.children||[]).map(id=>byId.get(id)).map(k=>[name(k),(total.get(k.id)||0)/1000]).sort((a,b)=>b[1]-a[1]).slice(0,8); console.log('updateSky node total '+((total.get(n.id)||0)/1000).toFixed(0)+' self '+((self.get(n.id)||0)/1000).toFixed(0)+' kids: '+kids.map(k=>k[0]+'='+k[1].toFixed(0)).join(' | ')); }
        { let gc=0; for(const n of profile.nodes){ if(/garbage collector/.test(n.callFrame.functionName)) gc+=(self.get(n.id)||0); } console.log('GC self '+(gc/1000).toFixed(0)+' ms'); }
        console.log('top TOTAL (named, excluding loop/anon):'); for(const [k,v] of Object.entries(aggT).filter(([k])=>!/^(anon)|^loop |^(root)|^(program)|onAnimationFrame|^render |^renderObjects|^renderScene|^renderObject |^renderBufferDirect/.test(k)).sort((a,b)=>b[1]-a[1]).slice(0,30)) console.log('  tot  '+(v/1000).toFixed(0).padStart(6)+' ms  '+k); }
      const slow=await page.evaluate('window.__glArm=false; window.__glSlow'); const log=await page.evaluate('__hc.progLog()'); const byU={}; for(const e of log){ (byU[e.uuid]=byU[e.uuid]||[]).push(e); }
      for(const [u,arr] of Object.entries(byU)){ if(arr.length<2) continue; const a=arr[0], b=arr[arr.length-1]; const diff={}; for(const f in b.k){ if(JSON.stringify(a.k[f])!==JSON.stringify(b.k[f])) diff[f]=[a.k[f],b.k[f]]; }
        console.log('REBUILT', u, a.type, a.name, 'x'+arr.length, JSON.stringify(diff), '| first:', a.st.slice(0,200), '| last:', b.st.slice(0,200)); }
      const single=Object.values(byU).filter(a=>a.length===1).map(a=>a[0]); console.log('single builds', single.length, 'e.g.', single.slice(0,6).map(e=>e.type+':'+e.name+':'+e.st.slice(0,120)).join(' || '));
      { const N=await page.evaluate('window.__glN'), by=await page.evaluate('window.__glBytes'); const fr=(await page.evaluate('__hc.hitchHist(12)')).frames; const per={}; for(const k in N) per[k]=+(N[k]/fr).toFixed(1); console.log('GLCALLS per frame', JSON.stringify(per), 'bufferData MB total', (by/1048576).toFixed(1), 'console warns', warnN, warnEx); }
      console.log('HITCH', JSON.stringify(await page.evaluate('__hc.hitchHist(12)'))); { const log=await page.evaluate('__hc.progLog()'); const keys={}; for(const e of log){ const k=e.k; const id=[e.type,k.shaderID,'inst='+k.instancing,'map='+k.map,'sh='+k.numDirLightShadows,'vc='+k.vertexColors,'ds='+k.doubleSided,'fs='+k.flipSided,'sk='+k.skinning,'at='+(k.alphaTest>0),'dp='+k.depthPacking,'cpk='+String(k.customProgramCacheKey||'').slice(0,12),'pt='+k.numPointLights].join(' '); (keys[id]=keys[id]||{n:0,names:new Set(),first:e.t}); keys[id].n++; if(e.name) keys[id].names.add(e.name); } const arr=Object.entries(keys).sort((a,b)=>a[1].first-b[1].first); console.log('PROGRAM KEYS built since boot: '+arr.length); for(const [k,v] of arr) console.log('  t='+v.first+' x'+v.n+' '+k+(v.names.size?' names='+[...v.names].slice(0,3).join(','):'')); }
      { const keys1=await page.evaluate('window.__hcPERF.programKeys()'); const fresh=keys1.filter(k=>!keys0.has(k)); console.log('NEW PROGRAMS in scene: '+fresh.length+' of '+keys1.length); const seen=new Map(); for(const k of fresh){ const sig=k.replace(/[0-9a-f]{8,}/g,'#').slice(0,120); seen.set(sig,(seen.get(sig)||0)+1); } for(const [s,n] of [...seen.entries()].sort((a,b)=>b[1]-a[1]).slice(0,12)) console.log('  x'+n+' '+s); const old=[...keys0]; for(const k of fresh.slice(0,9)){ const a=k.split(','); let best=null,bd=1e9; for(const o of old){ const b=o.split(','); if(b.length!==a.length) continue; let d=0; for(let i=0;i<a.length;i++) if(a[i]!==b[i]) d++; if(d<bd){ bd=d; best=b; } } const diff=[]; if(best) for(let i=0;i<a.length;i++) if(a[i]!==best[i]) diff.push(i+':'+best[i]+'->'+a[i]); console.log('  NEW '+a[0]+' | nearest differs at '+(best?bd:'?')+' fields: '+diff.join(' ; ').slice(0,300)); console.log('     FULL '+k.slice(0,420)); if(best) console.log('     NEAR '+best.join(',').slice(0,420)); } }
      { const hh=await page.evaluate('__hc.hitchHist(12)'); console.log('WORST FRAMES:'); for(const w of (hh.worst||[])) console.log('  f='+w.f+' gpu='+w.gpu+' (scene '+w.scene+' comp '+w.comp+') mb='+w.mb+' blk='+w.blk+' | '+w.secs); }
      { const sp=await page.evaluate('__hc.gpuSpikes(15)'), ul=await page.evaluate('__hc.uploadLogs()'); let nearOcc=0, nearL3d=0; const rows=[]; for(const e of sp){ const dOcc=Math.min(...ul.occ.filter(t=>t<=e.t).map(t=>e.t-t), 1e9), dL=Math.min(...ul.l3d.filter(t=>t<=e.t).map(t=>e.t-t), 1e9); if(dOcc<25) nearOcc++; if(dL<25) nearL3d++; rows.push('gpu='+e.gpu+' occ-'+(dOcc>1e8?'-':dOcc.toFixed(0))+'ms l3d-'+(dL>1e8?'-':dL.toFixed(0))+'ms'); } console.log('GPU SPIKES >15ms: '+sp.length+'  within 25ms after occ upload: '+nearOcc+'  after light3D upload: '+nearL3d+'  (occ uploads '+ul.occ.length+', l3d uploads '+ul.l3d.length+')'); console.log('  '+rows.slice(0,30).join(' | ')); const dl=[]; for(let i=1;i<sp.length;i++) dl.push(Math.round(sp[i].t-sp[i-1].t)); console.log('  spike spacing ms: '+dl.slice(0,40).join(' ')); }
      { const ll=await page.evaluate('__hc.lightLog()'); console.log('LIGHT CHANGES: '+ll.length); for(const e of ll.slice(-25)) console.log('  t='+e.t+' lights='+e.n+' point='+e.pt+' +['+e.added.join(' | ')+'] -['+e.removed.join(' | ')+']'); const lg=await page.evaluate('__hc.progLog()'); const tup={}; for(const e of lg){ const k=e.k; const id='pt='+k.numPointLights+' sp='+k.numSpotLights+' dirSh='+k.numDirLightShadows+' hemi='+k.numHemiLights+' ptSh='+k.numPointLightShadows; if(!tup[id]) tup[id]={first:e.t,n:0}; tup[id].n++; } console.log('LIGHT TUPLES in program builds: '+Object.entries(tup).map(([k,v])=>k+' (first t='+v.first+', builds '+v.n+')').join(' ; ')); }
      console.log('DIAG', JSON.stringify(await page.evaluate('__hc.gateDiag()'))); console.log('warmGate', JSON.stringify(await page.evaluate('__hc.warmGate()')).slice(0,600));
      console.log(`\n== ${sc}: med ${res.frame.median} p99 ${res.frame.p99} max ${res.frame.max} >12ms ${res.frame.over12}; slow GL calls ${slow.length}`);
      const agg={}; for(const s of slow){ const key=s.k+(s.bytes!=null?' bytes='+s.bytes:'')+' OBJ '+(s.obj||'?'); (agg[key]=agg[key]||{n:0,ms:0,max:0}); agg[key].n++; agg[key].ms+=s.ms; agg[key].max=Math.max(agg[key].max,s.ms); }
      for(const [k,v] of Object.entries(agg).sort((a,b)=>b[1].ms-a[1].ms).slice(0,14)) console.log(`  ${v.n}x tot ${v.ms.toFixed(0)}ms max ${v.max}  ${k.slice(0,330)}`);
    }
  } finally { await browser.close(); if(browser._b) await browser._b.close(); server.kill(); }
})();
