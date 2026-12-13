// Isolated Linux renderer probe. No workspace store, MCP, network or image files.
// Run only inside a dedicated cgroup-v2 container with loopback-only networking.
// Example (inside that container):
// node scripts/probes/linux-native-render.mjs small /work/flyMind /work/resources [isolated|inline]
// Default: compile and construct the synthetic project in a bounded child.
// Optional FLYMIND_DIAG_TRACKED_MODE=cancel|pressure observes renderTracked;
// requires a pinned FLYMIND_DIAG_RENDERER_SHA256 and the dedicated watchdog.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,readdir,readlink,realpath} from 'node:fs/promises'
import {join,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {fileURLToPath} from 'node:url'
import {fork} from 'node:child_process'
import {performance} from 'node:perf_hooks'

const MiB=1024*1024
const childMode=process.argv[2]==='--compile-child',args=process.argv.slice(childMode?3:2)
const [sample,compiledArgument,resourcesArgument,mode='isolated',...extra]=args
if(process.platform!=='linux'||!['small','complex'].includes(sample)||!compiledArgument||!resourcesArgument||!['isolated','inline'].includes(mode)||extra.length)throw Error('usage: node linux-native-render.mjs small|complex COMPILED_ROOT RESOURCES_ROOT [isolated|inline] (Linux only)')
if(process.getuid()===0)throw Error('probe must run as a non-root user')
const compiled=resolve(compiledArgument),resources=resolve(resourcesArgument)
const trackedMode=process.env.FLYMIND_DIAG_TRACKED_MODE??'off'
if(!['off','cancel','pressure'].includes(trackedMode))throw Error('invalid tracked probe mode')
if(!childMode&&trackedMode!=='off'&&(sample!=='small'||mode!=='isolated'||process.ppid!==1||process.env.FLYMIND_DIAG_DEDICATED!=='1'||compiled!=='/work'||resources!=='/work/resources'||!/^[a-f0-9]{64}$/.test(process.env.FLYMIND_DIAG_RENDERER_SHA256??'')))throw Error('tracked mode requires fixed small sample, watchdog and pinned compiled renderer')
process.env.FLYMIND_RESOURCES_DIR=resources
const report={sample,compileMode:mode,trackedMode,node:process.version,metric:'cgroup v2 memory charge; not host or WSL process-tree RSS',sandboxEvidence:'command line and proc status are signals, not proof of each Chromium sandbox layer',samples:[],browserProcesses:[],ok:false}

const moduleAt=path=>import(pathToFileURL(join(compiled,'lib',path)).href)
async function buildSyntheticProject(){
 const [{compileDrawio},{createDrawingProject},{technicalReferenceContent}]=await Promise.all([moduleAt('src/drawing/engine/drawio/index.js'),moduleAt('src/drawing/engine/project.js'),moduleAt('src/drawing/core/technical-sample.js')])
 const content=sample==='small'?{schemaVersion:1,id:'isolated-probe-small',kind:'flowchart',title:'隔离样本',nodes:[{id:'a',kind:'task',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}:technicalReferenceContent('isolated-probe-complex')
 return createDrawingProject(content,await compileDrawio(content),{createdAt:1,updatedAt:1})
}
async function buildInChild(){
 const child=fork(fileURLToPath(import.meta.url),['--compile-child',sample,compiled,resources,'isolated'],{execArgv:['--max-old-space-size=256'],serialization:'advanced',silent:true})
 child.stdout?.resume();child.stderr?.resume()
 return new Promise((resolve,reject)=>{
  let payload,error,closed=false,timedOut=false
  const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL')},30000)
  child.on('message',value=>{if(payload!==undefined){error??=Error('compile child sent multiple replies');child.kill('SIGKILL');return}if(typeof value!=='string'||Buffer.byteLength(value)>8*MiB){error??=Error('invalid compile child reply');child.kill('SIGKILL');return}payload=value})
  child.once('error',e=>{error??=e})
  child.once('close',(code,signal)=>{if(closed)return;closed=true;clearTimeout(timer)
   if(timedOut)return reject(Error('compile child timed out and was terminated'))
   if(error)return reject(error)
   if(code!==0||signal||payload===undefined)return reject(Error('compile child exited without a valid reply'))
   try{const reply=JSON.parse(payload);if(!reply.ok)throw Error(reply.error||'compile child failed');resolve(reply.project)}catch(e){reject(e)}
  })
 })
}

function uint(value,name){const s=value.trim();if(!/^\d+$/.test(s))throw Error(`${name} unavailable or not bounded`);const n=Number(s);if(!Number.isSafeInteger(n))throw Error(`${name} outside safe range`);return n}
function eventValues(text){const out={};for(const line of text.trim().split('\n')){const m=/^(\S+)\s+(\d+)$/.exec(line);if(m)out[m[1]]=uint(m[2],m[1])}return out}
const text=path=>readFile(path,'utf8')
async function cgroupRoot(){
 const lines=(await text('/proc/self/cgroup')).trim().split('\n'),line=lines.find(v=>v.startsWith('0::'))
 if(!line)throw Error('cgroup v2 membership unavailable')
 const membership=line.slice(3);if(!membership.startsWith('/')||membership.split('/').some(p=>p==='..'))throw Error('invalid cgroup path')
 const base='/sys/fs/cgroup',root=resolve(base,'.'+membership)
 if(root!==base&&!root.startsWith(base+sep))throw Error('cgroup outside mounted root')
 const procs=(await text(join(root,'cgroup.procs'))).trim().split(/\s+/).map(Number)
 if(!procs.includes(process.pid))throw Error('cgroup mount does not contain the probe')
 return root
}
async function snapshot(root,phase){
 const [current,peak,events]=await Promise.all([text(join(root,'memory.current')),text(join(root,'memory.peak')),text(join(root,'memory.events'))])
 const parsed=eventValues(events);if(!Object.hasOwn(parsed,'oom')||!Object.hasOwn(parsed,'oom_kill'))throw Error('cgroup OOM event counters unavailable')
 return {phase,elapsedMs:Math.round(performance.now()-started),current:uint(current,'memory.current'),peak:uint(peak,'memory.peak'),events:parsed,nodeRSS:process.memoryUsage().rss}
}
function jsonStringSHA(value){
 const hash=createHash('sha256')
 for(let start=0;start<value.length;){let end=Math.min(start+65536,value.length);if(end<value.length&&value.charCodeAt(end-1)>=0xd800&&value.charCodeAt(end-1)<=0xdbff&&value.charCodeAt(end)>=0xdc00&&value.charCodeAt(end)<=0xdfff)end++;hash.update(value.slice(start,end));start=end}
 return hash.digest('hex')
}
function statusFields(value){
 const fields={};for(const key of ['PPid','Seccomp','Seccomp_filters','NoNewPrivs','CapEff']){const m=new RegExp(`^${key}:\\s*(\\S+)`,'m').exec(value);if(m)fields[key]=m[1]}
 return fields
}
const forbidden=new Set(['--no-sandbox','--disable-sandbox','--disable-seccomp-filter-sandbox','--disable-namespace-sandbox','--disable-setuid-sandbox','--no-zygote','--single-process'])
async function ownedBrowserProcesses(root,browserExecutable){
 const pids=(await text(join(root,'cgroup.procs'))).trim().split(/\s+/).filter(Boolean).map(Number)
 if(pids.length>256||pids.some(pid=>!Number.isSafeInteger(pid)||pid<1))throw Error('unexpected cgroup process count')
 const rows=[]
 for(const pid of pids){try{const status=statusFields(await text(`/proc/${pid}/status`));rows.push({pid,ppid:Number(status.PPid),status})}catch(error){if(error.code!=='ENOENT'&&error.code!=='ESRCH')throw error}}
 const descendants=new Set([process.pid]);for(let changed=true;changed;){changed=false;for(const row of rows)if(descendants.has(row.ppid)&&!descendants.has(row.pid)){descendants.add(row.pid);changed=true}}
 const found=[]
 for(const row of rows){if(!descendants.has(row.pid)||row.pid===process.pid)continue
  try{
   const executable=await realpath(`/proc/${row.pid}/exe`);if(executable!==browserExecutable)continue
   const argv=(await readFile(`/proc/${row.pid}/cmdline`)).toString('utf8').split('\0').filter(Boolean)
   if(!argv.length)continue
   // Chromium may rewrite a child title into one space-separated argv entry.
   // Inspect both normal argv and the combined title; never infer a main
   // browser from a rewritten title alone.
   for(const arg of argv)for(const flag of forbidden)if(new RegExp(`(?:^|\\s)${flag}(?:=|\\s|$)`).test(arg))throw Error(`browser uses forbidden flag ${flag}`)
   const userNS=await readlink(`/proc/${row.pid}/ns/user`).catch(()=>undefined)
   const safeArgv=argv.map(arg=>arg.startsWith('--user-data-dir=')?'--user-data-dir=<redacted>':arg)
   found.push({pid:row.pid,ppid:row.ppid,argv:safeArgv,status:row.status,userNS})
  }catch(error){if(error.code!=='ENOENT'&&error.code!=='ESRCH')throw error}
 }
 return found
}

const started=performance.now();let renderer,interval,root,observing=false,observationError,observations=0,inflight,trackedStarted=false,trackedCancelIssued=false
const browserRecords=new Map()
function rememberBrowsers(browsers){for(const browser of browsers)browserRecords.set(browser.pid,browser)}
const diagnosticAbort=new AbortController()
function phase(name){const value={type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)};if(typeof process.send==='function'&&process.connected)process.send(value,()=>{});if(process.env.FLYMIND_DIAG_PHASES==='1')console.error(JSON.stringify(value))}
if(childMode){
 if(typeof process.send!=='function')throw Error('compile child must use a private IPC channel')
 let reply
 try{reply=JSON.stringify({ok:true,project:await buildSyntheticProject()});if(Buffer.byteLength(reply)>8*MiB)throw Error('compile result exceeds probe IPC budget')}
 catch(error){reply=JSON.stringify({ok:false,error:String(error?.message??error).slice(0,500)})}
 await new Promise((yes,no)=>process.send(reply,error=>error?no(error):yes()))
 process.disconnect()
}else{
process.on('SIGTERM',()=>{if(trackedMode!=='off')report.watchdogSignal=true;diagnosticAbort.abort();phase('cancel-requested')})
try{
 root=await cgroupRoot()
 const limit=uint(await text(join(root,'memory.max')),'memory.max'),swap=uint(await text(join(root,'memory.swap.max')),'memory.swap.max')
 if(limit>704*MiB||swap!==0)throw Error('dedicated cgroup must have memory.max <=704 MiB and memory.swap.max=0')
 const interfaces=await readdir('/sys/class/net');if(interfaces.length!==1||interfaces[0]!=='lo')throw Error('probe requires loopback-only network namespace')
 report.cgroup={root,limit,swap,interfaces};report.samples.push(await snapshot(root,'start'))
 if(trackedMode!=='off'){
  if((await text('/proc/self/cgroup')).trim()!=='0::/')throw Error('tracked mode requires a private cgroup')
  const mount=(await text('/proc/self/mountinfo')).trim().split('\n').find(line=>line.split(' ')[4]==='/work/lib')
  if(!mount||!mount.split(' ')[5].split(',').includes('ro'))throw Error('tracked mode requires read-only compiled lib mount')
  const rendererPath=join(compiled,'lib/server/rendering/renderer.js');if(await realpath(rendererPath)!==rendererPath)throw Error('compiled renderer path must not contain symlinks')
  const source=await readFile(rendererPath)
  const sha256=createHash('sha256').update(source).digest('hex');if(sha256!==process.env.FLYMIND_DIAG_RENDERER_SHA256)throw Error('compiled renderer SHA mismatch')
  report.compiledRenderer={bytes:source.length,sha256,note:'pins compiled artifact; source/build correspondence requires independent verification'}
 }
 phase('compile-start');report.samples.push(await snapshot(root,'before-compile'))
 const project=mode==='isolated'?await buildInChild():await buildSyntheticProject()
 phase('compile-finished')
 report.samples.push(await snapshot(root,mode==='isolated'?'compile-child-closed':'compile-inline-complete'))
 const [{NativeDrawioRenderer},{resolveRuntimeAssets},{projectDrawio,drawioRenderSignature},{RUNTIME_BROWSER_VERSION}]=await Promise.all([
  moduleAt('server/rendering/renderer.js'),moduleAt('server/rendering/assets.js'),moduleAt('src/drawing/engine/drawio/index.js'),moduleAt('src/drawing/engine/runtime-assets.js')
 ])
 const assets=resolveRuntimeAssets(),browserExecutable=await realpath(assets.browserExecutable)
 renderer=new NativeDrawioRenderer({assets,browserIdleMs:15000})
 interval=setInterval(()=>{
  if(observing)return;observing=true
  inflight=(async()=>{const [memory,browsers]=await Promise.all([snapshot(root,'periodic'),ownedBrowserProcesses(root,browserExecutable)]);observations++;if(report.samples.length<700)report.samples.push(memory);rememberBrowsers(browsers)
   if(trackedMode==='cancel'&&trackedStarted&&!trackedCancelIssued&&browsers.some(p=>p.ppid===process.pid&&p.argv.length>1&&p.argv[0]===browserExecutable&&!p.argv.some(a=>a.startsWith('--type=')))){trackedCancelIssued=true;phase('tracked-cancel-after-browser');diagnosticAbort.abort()}
  })().catch(error=>{observationError??=error}).finally(()=>{observing=false})
 },100)
 phase('render-start');report.samples.push(await snapshot(root,'before-render'))
 if(trackedMode!=='off'){
  if(typeof renderer.renderTracked!=='function')throw Error('compiled renderer lacks renderTracked')
  const tracked=renderer.renderTracked(project,{timeoutMs:60000,scale:1,background:'white',signal:diagnosticAbort.signal});trackedStarted=true
  if(!tracked||typeof tracked.result?.then!=='function'||typeof tracked.quiescence?.then!=='function')throw Error('tracked renderer contract invalid')
  const outcome=tracked.result.then(()=>({ok:true,at:Math.round(performance.now()-started)}),error=>({ok:false,code:error?.code??null,at:Math.round(performance.now()-started),message:String(error?.message??error).slice(0,300)}))
  const quiet=tracked.quiescence.then(()=>{phase('tracked-quiescence-settled');return {ok:true,at:Math.round(performance.now()-started)}},error=>{phase('tracked-quiescence-failed');return {ok:false,at:Math.round(performance.now()-started),message:String(error?.message??error).slice(0,300)}})
  const result=await outcome;phase('tracked-result-settled');report.tracked={result}
  if(result.ok||!['ABORTED','RENDER_MEMORY_PRESSURE'].includes(result.code))throw Error('tracked result was not an expected cancellation or memory pressure')
  let timeout;const quiescence=await Promise.race([quiet,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('tracked quiescence timed out; cleanup is unverified')),12000)})]).finally(()=>clearTimeout(timeout))
  report.tracked.quiescence=quiescence
  if(!quiescence.ok||quiescence.at<result.at)throw Error('tracked quiescence failed or preceded result')
  if(trackedMode==='cancel'&&!trackedCancelIssued)throw Error('planned browser-observed cancellation was not issued')
  await renderer.close();renderer=undefined;phase('tracked-renderer-closed')
  clearInterval(interval);await inflight;if(observationError)throw observationError
  report.browserProcesses=[...browserRecords.values()]
  const main=report.browserProcesses.find(p=>p.ppid===process.pid&&p.argv.length>1&&p.argv[0]===browserExecutable&&!p.argv.some(a=>a.startsWith('--type=')))
  if(!main||main.status.Seccomp!=='2'||main.status.NoNewPrivs!=='1')throw Error('owned sandboxed browser not observed')
  report.tracked.ownedBrowserDescendantsAfterClose=(await ownedBrowserProcesses(root,browserExecutable)).length
  if(report.tracked.ownedBrowserDescendantsAfterClose)throw Error('owned browser descendants remain after close')
  report.samples.push(await snapshot(root,'tracked-closed'));report.observations=observations
  if(report.samples.at(-1).events.oom!==report.samples[0].events.oom||report.samples.at(-1).events.oom_kill!==report.samples[0].events.oom_kill)throw Error('cgroup OOM event observed')
  report.tracked.limitations='result and quiescence are observed at JS promise boundaries; browser descendant scan is non-atomic and watchdog independently verifies final cleanup; no proof for arbitrary failure paths'
  report.ok=true
 }else{
 const result=await renderer.render(project,{timeoutMs:60000,scale:1,background:'white',signal:diagnosticAbort.signal})
 phase('render-finished')
 rememberBrowsers(await ownedBrowserProcesses(root,browserExecutable))
 report.samples.push(await snapshot(root,'rendered'))
 assert.equal(result.runtime.browserVersion,RUNTIME_BROWSER_VERSION)
 assert.ok(result.png.length>=24&&result.png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))
 assert.equal(result.png.readUInt32BE(16),result.width);assert.equal(result.png.readUInt32BE(20),result.height)
 assert.equal((await projectDrawio(result.nativeXML)).contentHash,project.rendering.engine.contentHash)
 assert.equal(drawioRenderSignature(result.nativeXML),drawioRenderSignature(project.rendering.engine.xml))
 assert.ok(result.svg.includes('data-runtime-font="canonical"'))
 report.output={width:result.width,height:result.height,scale:result.scale,pngBytes:result.png.length,pngSHA256:createHash('sha256').update(result.png).digest('hex'),svgBytes:Buffer.byteLength(result.svg),svgSHA256:jsonStringSHA(result.svg),nativeSnapshotUnchanged:true,validation:'PNG signature/IHDR and SVG font marker; no full decode or pixel comparison',runtime:result.runtime,timings:result.timings}
 await renderer.close();renderer=undefined
 clearInterval(interval);await inflight
 if(observationError)throw observationError
 report.browserProcesses=[...browserRecords.values()]
 const mainBrowser=report.browserProcesses.find(p=>p.ppid===process.pid&&p.argv.length>1&&p.argv[0]===browserExecutable&&!p.argv.some(a=>a.startsWith('--type=')))
 if(!mainBrowser)throw Error('owned browser command line not observed')
 if(mainBrowser.status.Seccomp!=='2'||mainBrowser.status.NoNewPrivs!=='1')throw Error('outer seccomp or no-new-privileges not observed')
 report.samples.push(await snapshot(root,'closed'));report.observations=observations
 if(report.samples.at(-1).events.oom!==report.samples[0].events.oom||report.samples.at(-1).events.oom_kill!==report.samples[0].events.oom_kill)throw Error('cgroup OOM event observed')
 report.ok=true
 }
}catch(error){phase('probe-error');report.error={name:error?.name??'Error',code:error?.code,message:String(error?.message??error).slice(0,500)};process.exitCode=1}
finally{
 phase('cleanup-start')
 clearInterval(interval)
 await inflight
 if(renderer)try{await renderer.close()}catch(error){report.cleanupError=String(error?.message??error).slice(0,500);report.ok=false;process.exitCode=1}
 report.browserProcesses=[...browserRecords.values()]
 if(root)try{report.finalMemory=await snapshot(root,'final')}catch(error){report.memoryError=String(error?.message??error).slice(0,500);report.ok=false;process.exitCode=1}
 phase('cleanup-finished');console.log(JSON.stringify(report))
}
}
