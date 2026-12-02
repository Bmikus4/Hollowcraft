// BLACK BLOTCHES ON TREES (Ben 1 Dec 23:53: the orange canopy pocked with black, "other things rendering like this
// everywhere"). The holes in a leaf shell show the faces behind them, which get no sun by angle and one step less
// ambient than the face in front, and the grade takes that to black. _uLeafFill (index.html) is the fix: irradiance on
// the leaf material that scales with the sun, gated by the sky bake and the canopy depth.
// This pins it at the vantage the finding was made from: a fixed stand on the ground looking up at an autumn crown
// between two trunks, at dusk, the hour of Ben's frame. One boot, the dial flipped in place:
//   1 the term reached the compiled leaf program (a string replace that misses fails silently)
//   2 with the fill at its default the crown holds at most 80% of the dark pixels it holds with the fill at 0
//   3 and the lit side did not blow out: the orange count moved by less than a third
// Dark = max channel under 30 of 255 inside a fixed crop over the crown; the crop and the stand are from
// bench/tmp-blotch.mjs, where the vantage was chosen by line of sight and then frozen so boots compare.
// node bench/assert-leaf-fill.mjs
import { openWorld, sleep, OUT, pin } from './lib/rig.mjs';
import { decodePNG } from './pngprobe.mjs';
import fs from 'node:fs'; import path from 'node:path';
const STAND={x:292.5, z:124.5, y:44}, CROWN={x:307.4, y:51.7, z:124.2}, CROP=[560,0,300,160], T=0.47;
let pass=0, fail=0;
const chk=(c,n,d)=>{ if(c){pass++;console.log('  PASS  '+n+(d?'   '+d:''));} else {fail++;console.log('  FAIL  '+n+(d?'   '+d:''));} };
function count(file){ const P=decodePNG(fs.readFileSync(file)); const d=P.data, w=P.w, ch=P.ch; let dark=0, or=0;
  for(let y=CROP[1];y<CROP[1]+CROP[3];y++) for(let x=CROP[0];x<CROP[0]+CROP[2];x++){ const i=(y*w+x)*ch;
    if(Math.max(d[i],d[i+1],d[i+2])<30) dark++; if(d[i]>55&&d[i]>d[i+1]+12&&d[i+1]>d[i+2]+6) or++; }
  return {dark, orange:or}; }
(async()=>{ const W=await openWorld({rd:8});
  try{ const mev=s=>W.page.evaluate('__hc.ev('+JSON.stringify(s)+')');
    await mev('__hc.hud(false)'); await mev('__hc.lock(true)');
    const hold=()=>mev(`__hc.tpExact(${STAND.x}, ${STAND.z}, ${STAND.y}); player.vel.set(0,0,0); __hc.look(${CROWN.x}, ${CROWN.y}, ${CROWN.z})`);
    // the stand is 30 chunks from spawn: on a loaded GPU the ring takes over a minute to mesh, so this waits for it rather than racing it
    let here=false; for(let i=0;i<300;i++){ await hold(); const f=await mev('__hc.fill()'); const pr=await mev('__hc.probe()'); if(f.meshed>=f.want*0.9 && pr.chunkHere){ here=true; break; } await sleep(400); }
    chk(here, 'the stand loaded');
    const src=await mev(`(()=>{ let m=null; scene.traverse(o=>{ if(!m&&o.isMesh&&o.userData.baseMat===leafMat) m=o; }); if(!m) return {err:'no leaf mesh'};
      const pr=renderer.properties.get(m.material).currentProgram; const f=pr&&pr.fragmentShader&&renderer.getContext().getShaderSource(pr.fragmentShader);
      return { term:!!(f&&f.indexOf('uLeafFill * directionalLights[0].color')>=0), dial:__hc.folTrans() }; })()`);
    chk(src.term===true, 'the fill term is in the compiled leaf program', JSON.stringify(src.dial));
    const def=src.dial&&src.dial.fill;
    const shoot=async(fill,tag)=>{ await mev('__hc.folTrans({fill:'+fill+'})'); await pin(W,T); await hold(); await sleep(1500);
      const r=[]; for(let i=0;i<3;i++){ await hold(); await sleep(250); const f=path.join(OUT,'leaf-fill-'+tag+'-'+i+'.png'); await W.page.screenshot({path:f}); r.push(count(f)); }
      r.sort((a,b)=>a.dark-b.dark); return r[1]; };
    const off=await shoot(0,'off'), on=await shoot(def,'on');
    await mev('__hc.folTrans({fill:'+def+'})');
    console.log('  fill 0 '+JSON.stringify(off)+'   fill '+def+' '+JSON.stringify(on));
    chk(off.orange>5000, 'the crown is in the crop', off.orange+' orange pixels');
    chk(on.dark<=off.dark*0.80, 'the fill clears at least a fifth of the dark pixels in the crown', on.dark+' vs '+off.dark);
    chk(Math.abs(on.orange-off.orange)<off.orange*0.34, 'the lit side did not blow out', on.orange+' vs '+off.orange+' orange');
    console.log('\n'+pass+'/'+(pass+fail)+' passed');
  } finally { await W.close(); }
  process.exit(fail?1:0); })().catch(e=>{ console.error(e); process.exit(1); });
