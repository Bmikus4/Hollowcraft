// THE SESSION GATE: the only sanctioned commit and push for this repo.
//   node scripts/session.mjs -m "subject" -- <paths...>
// 1 CONFIRM  syntax check, two-client co-op replication, quick frame-time bench. Any failure exits non-zero
//            having written nothing, so a broken build never reaches the feed.
// 2 TICKET   one entry appended to data/feed.json with the numbers as they stood.
// 3 COMMIT   by pathspec (index.html always whole: two sessions co-edit it), body carries "Ticket <id>", push.
// The ticket holds no sha because it is committed inside the commit it would name; `git log --grep "Ticket <id>"`
// is the join. The fps floor is 90 at the 1% low (p99 frame <= 11.1 ms): that is the claim this repo rests on.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')), '..');
const argv = process.argv.slice(2);
const mi = argv.indexOf('-m'); const subject = mi>=0 ? argv[mi+1] : null;
const bi = argv.indexOf('-b'); const bodyText = bi>=0 ? argv[bi+1] : '';   // what was broken, what happens now, the invisible constraint
const dd = argv.indexOf('--'); const paths = dd>=0 ? argv.slice(dd+1) : [];
const NOPERF = argv.includes('--no-perf');                 // only for commits that cannot move a frame (docs, server config)
const ADVISORY = argv.includes('--perf-advisory');         // measure and ticket the numbers, but do not judge the floor: for a host too loaded to measure fairly (the ticket says so)
const FLOOR = 90;
if(!subject || subject.length>80){ console.error('need -m "<subject, <= 80 chars>"'); process.exit(2); }
if(!paths.length){ console.error('need -- <paths> (commit is by pathspec, never -A)'); process.exit(2); }
const run = (args, opts={}) => { const r = spawnSync(process.execPath, args, {cwd:ROOT, encoding:'utf8', maxBuffer:64<<20, ...opts});
  return { code:r.status, out:(r.stdout||'')+(r.stderr||'') }; };
const die = m => { console.error('GATE: '+m); process.exit(1); };

// 1 CONFIRM
let r = run(['--experimental-vm-modules','bench/syntax-check.mjs']); if(r.code!==0) die('syntax check failed\n'+r.out.slice(-2000));
console.log('syntax ok');
r = run(['bench/assert-coop-replication.mjs']);
const mpPass=(r.out.match(/^PASS/gm)||[]).length, mpFail=(r.out.match(/^FAIL/gm)||[]).length;
if(r.code!==0 || mpFail>0 || mpPass===0) die(`co-op replication: ${mpPass} pass / ${mpFail} fail\n`+r.out.slice(-3000));
console.log(`co-op ${mpPass}/${mpPass}`);
let perf=null;
if(!NOPERF){
  const label='gate'+Date.now();
  r = run(['bench/perf-run.mjs','--quick','--label',label]);
  const f = fs.readdirSync(path.join(ROOT,'bench/results')).filter(n=>n.startsWith('perf-'+label)&&n.endsWith('.json'))[0];
  if(r.code!==0 || !f) die('perf bench failed\n'+r.out.slice(-2000));
  const res = JSON.parse(fs.readFileSync(path.join(ROOT,'bench/results',f),'utf8')).results;
  perf = Object.fromEntries(Object.entries(res).map(([k,v])=>{ const r=v.summary||v; return [k,{fps:r.fpsMedian, low1:r.onePctLow, p99:r.p99Ms}]; }));   // the bench keeps a scene's numbers under .summary; the first ticket read the scene itself and recorded NaN
  const worst = Math.min(...Object.values(perf).map(v=>v.low1));
  console.log('perf', JSON.stringify(perf));
  const loadLine = (r.out.match(/HOST LOAD \d+% busy[^\n]*/)||[''])[0]; if(loadLine) console.log(loadLine);
  perf.hostLoadPct = +((loadLine.match(/(\d+)%/)||[])[1]||0);
  perf.floorMet = worst>=FLOOR;
  if(!perf.floorMet && !ADVISORY) die(`1% low ${worst} fps is under the ${FLOOR} fps floor`);
  if(!perf.floorMet) console.log(`ADVISORY: 1% low ${worst} fps is under the ${FLOOR} fps floor (host load ${perf.hostLoadPct}%) -- ticketed as unmet, not claimed`);
}

// 2 TICKET
const feedPath = path.join(ROOT,'data','feed.json'); fs.mkdirSync(path.dirname(feedPath),{recursive:true});
const feed = fs.existsSync(feedPath) ? JSON.parse(fs.readFileSync(feedPath,'utf8')) : [];
const id = 'H-'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
const low = perf ? Math.min(...Object.values(perf).filter(v=>v&&typeof v==='object').map(v=>v.low1)) : null;   // hostLoadPct and floorMet sit beside the scenes; the first advisory ticket read them as scenes and wrote NaN
const headline = subject + (perf ? ` | 1% low ${low} fps${perf.floorMet?'':' (FLOOR UNMET, host load '+perf.hostLoadPct+'%)'}` : '') + ` | co-op ${mpPass}/${mpPass}`;
feed.push({ id, at:new Date().toISOString(), headline, perf, coop:{pass:mpPass, fail:mpFail}, tests:mpPass+1 });
fs.writeFileSync(feedPath, JSON.stringify(feed,null,1)+'\n');

// 3 COMMIT AND PUSH
const git = (...a) => { const x=spawnSync('git',a,{cwd:ROOT,encoding:'utf8'}); if(x.status!==0) die('git '+a[0]+' failed\n'+x.stderr); return x.stdout; };
git('add','--',...paths,'data/feed.json');
const body = `${subject}\n\n${bodyText?bodyText+'\n\n':''}${headline}\nTicket ${id}\n\nCo-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>\n`;
const msgFile = path.join(ROOT,'.git','GATE_MSG'); fs.writeFileSync(msgFile, body);
git('commit','-F',msgFile,'--',...paths,'data/feed.json');
git('push');
console.log('shipped '+id+'  '+headline);
