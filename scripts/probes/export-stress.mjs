// Real end-to-end export stress probe. No mocks: every run walks
// store create -> export enqueue -> NativeExportWorker -> NativeDrawioRenderer
// (hidden Chromium + heavy-work children) -> artifact publish -> status read.
// Local isolated stores only; never touches flyMind/data or user workspaces.
//
// Run:  node --import tsx scripts/probes/export-stress.mjs --plan 1x3,2x2
// Options:
//   --plan <list>        stages "CxR" (C lanes x R rounds each); "seq:N" = 1xN
//   --mode <m>           worker | worker-shared | pool | render   (default worker)
//   --diagram <kind>     flowchart|swimlane|architecture|mindmap|dataflow|technical|mixed (default mixed)
//   --sample-ms <ms>     process-tree memory poll interval        (default 300)
//   --settle-ms <ms>     pause between stages for cleanup/GC      (default 1500)
//   --job-timeout-ms     per-run wall deadline before PROBE_TIMEOUT (default 150000)
//   --shared-renderer    (render mode) all lanes share one NativeDrawioRenderer
//   --browser-idle-ms    renderer idle browser release budget     (default 2000)
//   --out <dir>          report dir (default output/export-stress/<timestamp>)
//   --keep-stores        keep lane workspace dirs after the run   (default delete)
//   --warmup <n>         unrecorded sequential warmup renders     (default 0)
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {freemem,totalmem,cpus} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {fileURLToPath,pathToFileURL} from 'node:url'

const exec=promisify(execFile)
const HERE=dirname(fileURLToPath(import.meta.url))
const ROOT=resolve(HERE,'../..')
const imp=p=>import(pathToFileURL(resolve(ROOT,p)).href)

const {NativeDrawioRenderer}=await imp('server/rendering/renderer.ts')
const {resolveRuntimeAssets}=await imp('server/rendering/assets.ts')
const {DiagramStore}=await imp('server/store.ts')
const {NativeDiagramService}=await imp('server/application/native-diagrams.ts')
const {NativeExportService}=await imp('server/application/native-exports.ts')
const {NativeExportWorker}=await imp('server/exports/worker.ts')
const {CloudExportPool}=await imp('server/cloud/export-pool.ts')
const {compileDrawio}=await imp('src/drawing/engine/drawio/index.ts')
const {createDrawingProject}=await imp('src/drawing/engine/project.ts')
const {sampleFor}=await imp('src/drawing/core/samples.ts')
const {extractContent}=await imp('src/drawing/core/layers.ts')
const {technicalReferenceContent}=await imp('src/drawing/core/technical-sample.ts')
const {HEAVY_MEMORY_PROFILE}=await imp('server/heavy-work/memory-profile.ts')

// ---------- CLI ----------
const args=process.argv.slice(2)
const opt=(name,fallback)=>{const i=args.indexOf('--'+name);return i>=0&&i+1<args.length?args[i+1]:fallback}
const flag=name=>args.includes('--'+name)
const planSpec=opt('plan','1x3'),mode=opt('mode','worker'),diagramOpt=opt('diagram','mixed')
const sampleMs=Math.max(100,Number(opt('sample-ms',300))||300),settleMs=Math.max(0,Number(opt('settle-ms',1500))||1500)
const jobTimeoutMs=Math.max(10000,Number(opt('job-timeout-ms',150000))||150000)
const browserIdleMs=Math.min(60000,Math.max(1,Number(opt('browser-idle-ms',2000))||2000))
const warmup=Math.max(0,Number(opt('warmup',0))||0),keepStores=flag('keep-stores')
if(!['worker','worker-shared','pool','render'].includes(mode))throw Error('unknown --mode '+mode)
const stages=planSpec.split(',').map(token=>{
 const t=token.trim().toLowerCase(),seq=/^seq[:x](\d+)$/.exec(t)
 if(seq)return {concurrency:1,rounds:Number(seq[1]),spec:token.trim()}
 const m=/^(\d+)x(\d+)$/.exec(t)
 if(!m)throw Error('bad --plan token: '+token+' (expect 1x3 / 4x2 / seq:3)')
 const c=Number(m[1]),r=Number(m[2]);if(c<1||c>16||r<1||r>200)throw Error('stage out of range: '+token)
 return {concurrency:c,rounds:r,spec:token.trim()}
})
const out=resolve(process.env.FLYMIND_PROBE_OUTPUT??opt('out',join('output','export-stress',new Date().toISOString().replaceAll(':','-').replace(/\..+/,''))))
const storeBase=join(out,'stores')
await mkdir(storeBase,{recursive:true})
const MiB=1024*1024,sleep=ms=>new Promise(r=>setTimeout(r,ms))
const startedAt=Date.now()

// ---------- diagram content ----------
const KINDS=['flowchart','swimlane','architecture','mindmap','dataflow']
function buildContent(kind,unique){
 if(kind==='technical'||kind==='technical-ref')return {...technicalReferenceContent(unique),id:unique}
 const c=extractContent(sampleFor(kind));c.id=unique;return c
}
const pickKind=i=>diagramOpt==='mixed'?[...KINDS,'technical'][i%(KINDS.length+1)]:diagramOpt

// ---------- Windows process-tree memory sampler ----------
const assets=resolveRuntimeAssets()
async function treeSnapshot(){
 if(process.platform!=='win32')return {processes:[],treeRSS:0,browserRSS:0,nodeChildRSS:0}
 const command=`$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PeakWorkingSetSize; $procs=@{}; Get-Process | ForEach-Object { $procs[[int]($_.Id)]=$_ }; $perf=@{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $perf[[int]($_.IDProcess)]=$_ }; $ids=@(${process.pid}); do {$next=@($all | Where-Object { $_.ProcessId -ne $PID -and $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object {$_.ProcessId});$ids+=$next} while($next.Count); @($all | Where-Object {$ids -contains $_.ProcessId} | ForEach-Object { $p=$perf[[int]($_.ProcessId)]; $gp=$procs[[int]($_.ProcessId)]; $_ | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PeakWorkingSetSize,@{n='PrivateBytes';e={if($gp){$gp.PrivateMemorySize64}else{$p.PrivateBytes}}},@{n='PageFileBytesPeak';e={$p.PageFileBytesPeak}},@{n='WorkingSetPrivate';e={$p.WorkingSetPrivate}} }) | ConvertTo-Json -Compress`
 const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,maxBuffer:8*1024*1024,timeout:15000})
 const parsed=JSON.parse(stdout||'[]'),list=(Array.isArray(parsed)?parsed:[parsed]).filter(p=>p&&typeof p.ProcessId==='number')
 const processes=list.map(p=>({pid:p.ProcessId,parent:p.ParentProcessId,name:String(p.Name||''),rss:Number(p.WorkingSetSize)||0,peakWS:(Number(p.PeakWorkingSetSize)||0)*1024,privateBytes:Number(p.PrivateBytes)||0,privateBytesPeak:Number(p.PageFileBytesPeak)||0,workingSetPrivate:Number(p.WorkingSetPrivate)||0}))
 const treeRSS=processes.reduce((s,p)=>s+p.rss,0)
 const browserRSS=processes.filter(p=>/headless|chrome|chromium/i.test(p.name)).reduce((s,p)=>s+p.rss,0)
 const nodeChildRSS=processes.filter(p=>/node\.exe/i.test(p.name)&&p.pid!==process.pid).reduce((s,p)=>s+p.rss,0)
 const treePrivateBytes=processes.reduce((s,p)=>s+p.privateBytes,0),browserPrivateBytes=processes.filter(p=>/headless|chrome|chromium/i.test(p.name)).reduce((s,p)=>s+p.privateBytes,0),treeWorkingSetPrivate=processes.reduce((s,p)=>s+p.workingSetPrivate,0)
 return {processes,treeRSS,browserRSS,nodeChildRSS,treePrivateBytes,browserPrivateBytes,treeWorkingSetPrivate}
}
const samples=[]
let sampling=false,sampleError=0
async function samplerLoop(){
 while(sampling){
  const t=Date.now()
  try{const snap=await treeSnapshot();samples.push({t,treeRSS:snap.treeRSS,browserRSS:snap.browserRSS,nodeChildRSS:snap.nodeChildRSS,treePrivateBytes:snap.treePrivateBytes,browserPrivateBytes:snap.browserPrivateBytes,treeWorkingSetPrivate:snap.treeWorkingSetPrivate,freeMB:Math.round(freemem()/MiB),procs:snap.processes.map(p=>({pid:p.pid,name:p.name,rss:p.rss,peakWS:p.peakWS,privateBytes:p.privateBytes,privateBytesPeak:p.privateBytesPeak,workingSetPrivate:p.workingSetPrivate})).sort((a,b)=>b.rss-a.rss).slice(0,10)})}
  catch(e){sampleError++;samples.push({t,treeRSS:0,browserRSS:0,nodeChildRSS:0,treePrivateBytes:0,browserPrivateBytes:0,treeWorkingSetPrivate:0,freeMB:Math.round(freemem()/MiB),sampleError:String(e.message||e).slice(0,120)})}
  const spent=Date.now()-t;if(spent<sampleMs)await sleep(sampleMs-spent)
 }
}
function peakBetween(t0,t1){
 let peak=0,browserPeak=0,privatePeak=0,browserPrivatePeak=0,workingSetPrivatePeak=0,minFree=Infinity,peakProcs=[]
 for(const s of samples)if(s.t>=t0-50&&s.t<=t1+50){if(s.treeRSS>peak){peak=s.treeRSS;peakProcs=s.procs||[]}if(s.browserRSS>browserPeak)browserPeak=s.browserRSS;if(s.treePrivateBytes>privatePeak)privatePeak=s.treePrivateBytes;if(s.browserPrivateBytes>browserPrivatePeak)browserPrivatePeak=s.browserPrivateBytes;if(s.treeWorkingSetPrivate>workingSetPrivatePeak)workingSetPrivatePeak=s.treeWorkingSetPrivate;if(s.freeMB<minFree)minFree=s.freeMB}
 return {peakTreeRSS:peak,peakBrowserRSS:browserPeak,peakTreePrivateBytes:privatePeak,peakBrowserPrivateBytes:browserPrivatePeak,peakTreeWorkingSetPrivate:workingSetPrivatePeak,minFreeMB:minFree===Infinity?undefined:minFree,peakProcs}
}
// Per-run peak windows are approximate: poll interval can exceed a fast run.
const peakOfRun=(t0,t1)=>peakBetween(t0-600,t1+600)
async function memorySnapshotMB(){
 const snap=await treeSnapshot()
 return {treeRSSMB:Math.round(snap.treeRSS/MiB),browserRSSMB:Math.round(snap.browserRSS/MiB),nodeChildRSSMB:Math.round(snap.nodeChildRSS/MiB),treePrivateBytesMB:Math.round(snap.treePrivateBytes/MiB),browserPrivateBytesMB:Math.round(snap.browserPrivateBytes/MiB),treeWorkingSetPrivateMB:Math.round(snap.treeWorkingSetPrivate/MiB),processes:snap.processes.length,procs:snap.processes.map(p=>({pid:p.pid,name:p.name,rssMB:Math.round(p.rss/MiB),privateBytesMB:Math.round(p.privateBytes/MiB),workingSetPrivateMB:Math.round(p.workingSetPrivate/MiB)})).sort((a,b)=>b.rssMB-a.rssMB).slice(0,10)}
}

// ---------- zombie browser cleanup ----------
const ownedPids=new Set(),liveRenderers=new Set()
function trackBrowser(renderer){try{const owned=renderer.ownedBrowser;if(owned?.pid)ownedPids.add(owned.pid)}catch{}}
async function killTree(pid){try{await exec('taskkill.exe',['/PID',String(pid),'/T','/F'],{windowsHide:true,timeout:5000})}catch{}}
function alive(pid){try{process.kill(pid,0);return true}catch(e){return e.code==='ESRCH'?false:true}}
async function closeRenderer(renderer){
 if(!renderer)return
 trackBrowser(renderer);try{await renderer.close()}catch{}
 for(const pid of [...ownedPids])if(!alive(pid))ownedPids.delete(pid)
}
async function sweepZombies({scanProfiles=true}={}){
 const killed=[]
 for(const pid of [...ownedPids]){if(alive(pid)){await killTree(pid);killed.push(pid)}ownedPids.delete(pid)}
 if(scanProfiles&&process.platform==='win32'){
  // Fixed headless shell + per-render temp profile marker: precise to our renders.
  const command=`$exe=$env:FM_BROWSER_EXE; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $exe -and $_.CommandLine -like '*flymind-render-browser-*' } | Select-Object ProcessId | ConvertTo-Json -Compress`
  try{
   const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,maxBuffer:1024*1024,timeout:15000,env:{...process.env,FM_BROWSER_EXE:assets.browserExecutable}})
   const parsed=JSON.parse(stdout||'[]');for(const p of Array.isArray(parsed)?parsed:[parsed])if(p?.ProcessId&&p.ProcessId!==process.pid){await killTree(p.ProcessId);killed.push(p.ProcessId)}
  }catch{}
 }
 return killed
}

// ---------- lanes ----------
async function makeLane(i){
 const root=await mkdtemp(join(storeBase,`lane-${i}-`))
 const store=new DiagramStore(root);await store.init()
 const diagrams=new NativeDiagramService(store,true)
 const exports=new NativeExportService(store,true)
 return {i,root,store,diagrams,exports,identity:diagrams.dataRootId,renderer:undefined,worker:undefined}
}
const uid=()=>randomUUID().slice(0,8)
const deadlineRace=ms=>new Promise((_,rej)=>{const t=setTimeout(()=>rej(Object.assign(Error('PROBE_TIMEOUT'),{code:'PROBE_TIMEOUT'})),ms);t.unref()})

// ---------- one measured run ----------
async function runOnce(lane,round,shared){
 const kind=pickKind(round),id=`stress-l${lane.i}-r${round}-${uid()}`
 const rec={lane:lane.i,round,kind,diagramId:id}
 const t0=Date.now()
 try{
  if(mode==='render'){
   const content=buildContent(kind,id),project=await createDrawingProject(content,await compileDrawio(content),{})
   rec.createMs=Date.now()-t0
   const renderer=shared.renderer??lane.renderer
   const t1=Date.now(),rendered=await Promise.race([renderer.render(project),deadlineRace(jobTimeoutMs)])
   trackBrowser(renderer)
   rec.drainMs=Date.now()-t1;rec.totalMs=Date.now()-t0;rec.status='succeeded'
   rec.pngBytes=rendered.png.length;rec.svgBytes=Buffer.byteLength(rendered.svg)
   rec.width=rendered.width;rec.height=rendered.height;rec.scale=rendered.scale;rec.timings=rendered.timings
   return rec
  }
  const content=buildContent(kind,id)
  const record=await lane.diagrams.create({content,requestId:`c-${lane.i}-${round}-${uid()}`})
  rec.createMs=Date.now()-t0;rec.revision=record.revision
  const t1=Date.now()
  let job
  if(mode==='pool'){
   const release=shared.pool.reserve({store:lane.store,dataRootId:lane.identity})
   try{job=await lane.exports.create(id,{expectedRevision:record.revision,requestId:`e-${lane.i}-${round}-${uid()}`},lane.identity)}finally{release()}
  }else{
   job=await lane.exports.create(id,{expectedRevision:record.revision,requestId:`e-${lane.i}-${round}-${uid()}`},lane.identity)
  }
  rec.enqueueMs=Date.now()-t1;rec.jobId=job.id
  const t2=Date.now()
  if(mode==='pool'){
   // Production cloud topology: the pool drains queued jobs serially.
   const end=Date.now()+jobTimeoutMs;let done
   while(Date.now()<end){done=await lane.exports.get(job.id);if(done.status==='succeeded'||done.status==='failed')break;await sleep(200)}
   if(!done||done.status!=='succeeded'&&done.status!=='failed'){rec.status='timeout';rec.error={code:'PROBE_TIMEOUT'};rec.drainMs=Date.now()-t2;rec.totalMs=Date.now()-t0;return rec}
   rec.drainMs=Date.now()-t2;rec.totalMs=Date.now()-t0;rec.status=done.status;rec.error=done.error
   const stored=await lane.store.getNativeExport(job.id).catch(()=>undefined)
   if(stored?.job?.manifest){rec.timings=stored.job.manifest.timings;rec.width=stored.job.manifest.width;rec.height=stored.job.manifest.height;rec.scale=stored.job.manifest.scale;const f=stored.job.manifest.files||{};rec.pngBytes=f.png?.bytes;rec.svgBytes=f.svg?.bytes}
   return rec
  }
  // worker / worker-shared: bounded claim loop; each runOnce drains one attempt.
  let result,lastErr
  const work=(async()=>{
   for(let claim=0;claim<3;claim++){
    try{result=await lane.worker.runOnce()}catch(e){lastErr=e;break}
    if(result)break
    const state=await lane.exports.get(job.id).catch(()=>undefined)
    if(!state||state.status==='succeeded'||state.status==='failed')break
    await sleep(120)
   }
  })()
  await Promise.race([work,deadlineRace(jobTimeoutMs)])
  rec.drainMs=Date.now()-t2;rec.totalMs=Date.now()-t0
  if(lastErr){rec.status='failed';rec.error={code:lastErr.code||'WORKER_ERROR',message:String(lastErr.message||'').slice(0,200)};return rec}
  const done=await lane.exports.get(job.id).catch(()=>undefined)
  rec.status=done?.status??result?.status??'unknown';rec.error=done?.error??result?.error
  const manifest=result?.manifest??(await lane.store.getNativeExport(job.id).catch(()=>undefined))?.job?.manifest
  if(manifest){rec.timings=manifest.timings;rec.width=manifest.width;rec.height=manifest.height;rec.scale=manifest.scale;const f=manifest.files||{};rec.pngBytes=f.png?.bytes;rec.svgBytes=f.svg?.bytes}
  return rec
 }catch(e){rec.totalMs=Date.now()-t0;rec.status='failed';rec.error={code:e.code||e.name||'ERROR',message:String(e.message||'').slice(0,200)};return rec}
}

// ---------- stage ----------
const report={ok:false,generatedAt:new Date().toISOString(),metricNote:'peakTreeRSS sums Windows WorkingSetSize over the probe process tree (renderer Chromium + heavy-work children + this node). Shared pages (fonts/DLLs/drawio bundle) are counted per process, so totals overstate unique bytes; per-run peaks are windowed at the poll interval and miss sub-sample transients. Renderer admission/pressure gates sample availableHeavyMemory() every 100ms — faster than this sampler.',platform:{os:`${process.platform}/${process.arch}`,node:process.version,cpus:cpus().length,totalMemMB:Math.round(totalmem()/MiB),freeAtStartMB:Math.round(freemem()/MiB)},config:{mode,plan:planSpec,diagram:diagramOpt,sampleMs,settleMs,jobTimeoutMs,browserIdleMs,sharedRenderer:mode==='worker-shared'||mode==='pool'||flag('shared-renderer'),memoryProfile:process.env.FLYMIND_MEMORY_PROFILE??'default',heavyProfile:HEAVY_MEMORY_PROFILE},stages:[],warnings:[]}
if(process.platform!=='win32')report.warnings.push('process-tree RSS sampling is Windows-only; memory fields will be empty on this platform')

async function closeLane(lane){
 try{await lane.worker?.close()}catch{}
 if(mode!=='worker-shared'&&lane.renderer){await closeRenderer(lane.renderer);liveRenderers.delete(lane.renderer)}
}

function stats(values){const a=values.slice().sort((x,y)=>x-y);const pick=q=>a.length?a[Math.min(a.length-1,Math.floor(q*(a.length-1)))]:undefined;return {n:a.length,min:a[0],p50:pick(.5),p95:pick(.95),max:a[a.length-1],mean:a.length?Math.round(a.reduce((s,v)=>s+v,0)/a.length):undefined}}

const shared={}
let aborted=false
const onSig=()=>{aborted=true}
process.on('SIGINT',onSig);process.on('SIGTERM',onSig)

try{
 // Warmup (unrecorded): one lane, sequential.
 if(warmup>0){
  const lane=await makeLane(0)
  if(mode!=='pool'){lane.renderer=mode==='worker-shared'?undefined:new NativeDrawioRenderer({browserIdleMs});if(lane.renderer){liveRenderers.add(lane.renderer);if(mode==='worker')lane.worker=new NativeExportWorker(lane.store,lane.renderer,{})}}
  if(mode==='worker-shared'||mode==='pool'){if(!shared.renderer){shared.renderer=new NativeDrawioRenderer({browserIdleMs});liveRenderers.add(shared.renderer)}}
  if(mode==='pool'&&!shared.pool)shared.pool=new CloudExportPool(()=>{const r=new NativeDrawioRenderer({browserIdleMs});liveRenderers.add(r);return r},32)
  if(mode==='worker-shared')lane.worker=new NativeExportWorker(lane.store,{render:(...a)=>shared.renderer.render(...a),renderTracked:(...a)=>shared.renderer.renderTracked(...a),close:async()=>{}},{})
  for(let i=0;i<warmup&&!aborted;i++)await runOnce(lane,i,shared)
  await closeLane(lane);if(!keepStores)await rm(lane.root,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
 }
 samples.length=0;sampling=true;void samplerLoop()
 for(const stage of stages){
  if(aborted)break
  const stageStart=Date.now()
  const lanes=[]
  for(let i=0;i<stage.concurrency;i++){
   const lane=await makeLane(i)
   if(mode==='worker'){lane.renderer=new NativeDrawioRenderer({browserIdleMs});liveRenderers.add(lane.renderer);lane.worker=new NativeExportWorker(lane.store,lane.renderer,{})}
   else if(mode==='render'&&!flag('shared-renderer')){lane.renderer=new NativeDrawioRenderer({browserIdleMs});liveRenderers.add(lane.renderer)}
   lanes.push(lane)
  }
  if(mode==='worker-shared'||mode==='pool'||(mode==='render'&&flag('shared-renderer'))){
   if(!shared.renderer&&mode!=='pool'){shared.renderer=new NativeDrawioRenderer({browserIdleMs});liveRenderers.add(shared.renderer)}
   if(mode==='pool'&&!shared.pool)shared.pool=new CloudExportPool(()=>{const r=new NativeDrawioRenderer({browserIdleMs});liveRenderers.add(r);return r},32)
   if(mode==='worker-shared')for(const lane of lanes)lane.worker=new NativeExportWorker(lane.store,{render:(...a)=>shared.renderer.render(...a),renderTracked:(...a)=>shared.renderer.renderTracked(...a),close:async()=>{}},{})
  }
  // Each lane runs `rounds` sequential create+export cycles; lanes run in parallel.
  const laneRuns=lanes.map(lane=>(async()=>{
   const out=[]
   for(let r=0;r<stage.rounds&&!aborted;r++){
    const rec=await runOnce(lane,r,shared);trackBrowser(lane.renderer);if(shared.renderer)trackBrowser(shared.renderer)
    Object.assign(rec,peakOfRun(Date.now()-rec.totalMs,Date.now()))
    out.push(rec)
    await sleep(200)
   }
   return out
  })())
  const runs=(await Promise.all(laneRuns)).flat()
  const stageEnd=Date.now()
  // lane teardown + zombie check
  for(const lane of lanes)await closeLane(lane)
  // A shared pool renderer intentionally survives lane teardown between stages;
  // do not misclassify its live temp-profile children as zombies. Profile-wide
  // orphan scanning is valid only after that shared renderer has been closed.
  const killed=await sweepZombies({scanProfiles:!shared.pool&&!shared.renderer})
  const succeeded=runs.filter(r=>r.status==='succeeded'),failed=runs.filter(r=>r.status!=='succeeded')
  const errors={};for(const r of failed){const c=r.error?.code||'UNKNOWN';errors[c]=(errors[c]||0)+1}
  const mem=peakBetween(stageStart,stageEnd)
  const s={spec:stage.spec,concurrency:stage.concurrency,roundsPerLane:stage.rounds,runs:runs.length,succeeded:succeeded.length,failed:failed.length,errors,
   latencyMs:stats(runs.map(r=>r.totalMs)),createMs:stats(runs.map(r=>r.createMs).filter(Number.isFinite)),enqueueMs:stats(runs.map(r=>r.enqueueMs).filter(Number.isFinite)),drainMs:stats(runs.map(r=>r.drainMs).filter(Number.isFinite)),
   memory:{peakTreeRSSMB:Math.round(mem.peakTreeRSS/MiB),peakBrowserRSSMB:Math.round(mem.peakBrowserRSS/MiB),peakTreePrivateBytesMB:Math.round(mem.peakTreePrivateBytes/MiB),peakBrowserPrivateBytesMB:Math.round(mem.peakBrowserPrivateBytes/MiB),peakTreeWorkingSetPrivateMB:Math.round(mem.peakTreeWorkingSetPrivate/MiB),minFreeMB:mem.minFreeMB,peakProcs:mem.peakProcs},
   zombiePidsKilled:killed,stageWallMs:stageEnd-stageStart,
   runsDetail:runs}
  report.stages.push(s)
  for(const lane of lanes)if(!keepStores)await rm(lane.root,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
  console.error(`stage ${stage.spec}: ${succeeded.length}/${runs.length} ok, p50=${s.latencyMs.p50}ms max=${s.latencyMs.max}ms peakRSS=${s.memory.peakTreeRSSMB}MB minFree=${s.memory.minFreeMB}MB errors=${JSON.stringify(errors)}`)
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2))
  if(settleMs)await sleep(settleMs)
  samples.length=0
 }
 sampling=false
 // final teardown of shared resources, with an explicit release measurement.
 // TASK-014 cares about post-completion release, not only peak admission.
 const beforeFinalClose=await memorySnapshotMB().catch(error=>({error:String(error?.message??error)}))
 if(shared.pool)await shared.pool.close().catch(()=>{})
 for(const r of liveRenderers)await closeRenderer(r)
 const afterRendererClose=await memorySnapshotMB().catch(error=>({error:String(error?.message??error)}))
 await sleep(750)
 const afterSettle=await memorySnapshotMB().catch(error=>({error:String(error?.message??error)}))
 const killed=await sweepZombies();if(killed.length)report.warnings.push('killed leftover browser pids: '+killed.join(','))
 const afterZombieSweep=await memorySnapshotMB().catch(error=>({error:String(error?.message??error)}))
 report.memoryRelease={beforeFinalClose,afterRendererClose,afterSettle,afterZombieSweep,zombiePidsKilled:killed}
 report.ok=!aborted
 // ---------- summary table ----------
 const rows=[['stage','C','R','runs','ok','fail','success%','p50 ms','max ms','peakRSS MB','minFree MB','errors']]
 const summary=[]
 for(const s of report.stages){
  const rate=s.runs?Math.round(1000*s.succeeded/s.runs)/10:0
  rows.push([s.spec,s.concurrency,s.roundsPerLane,s.runs,s.succeeded,s.failed,rate+'%',s.latencyMs.p50??'-',s.latencyMs.max??'-',s.memory.peakTreeRSSMB,s.memory.minFreeMB??'-',JSON.stringify(s.errors)])
  summary.push({stage:s.spec,concurrency:s.concurrency,runs:s.runs,succeeded:s.succeeded,successRate:rate,p50ms:s.latencyMs.p50,maxMs:s.latencyMs.max,peakTreeRSSMB:s.memory.peakTreeRSSMB,minFreeMB:s.memory.minFreeMB})
 }
 // concurrency recommendation: largest fully-successful C; per-lane incremental RSS.
 const baseline=report.stages.find(s=>s.concurrency===1)
 const fullOK=report.stages.filter(s=>s.runs>0&&s.failed===0)
 const maxOK=fullOK.length?Math.max(...fullOK.map(s=>s.concurrency)):0
 let perLaneMB
 const biggest=fullOK.sort((a,b)=>b.concurrency-a.concurrency)[0]
 if(biggest&&baseline)perLaneMB=Math.round(((biggest.memory.peakTreeRSSMB-baseline.memory.peakTreeRSSMB)/Math.max(1,biggest.concurrency-1))||baseline.memory.peakTreeRSSMB)
 else if(baseline)perLaneMB=baseline.memory.peakTreeRSSMB
 const budgetMB=1740 // 1.7 GiB
 let estimate
 if(perLaneMB&&baseline)estimate=Math.max(0,Math.floor((budgetMB-baseline.memory.peakTreeRSSMB-256)/perLaneMB)+1)
 report.recommendation={observedMaxFullSuccessConcurrency:maxOK,perLanePeakRSSMB:perLaneMB,baselinePeakRSSMB:baseline?.memory.peakTreeRSSMB,budget17GiB:{note:'baseline keeps one warm renderer + probe node; extra lanes ≈ perLanePeakRSSMB each; 256MB OS reserve retained',estimatedMaxConcurrency:estimate}}
 report.summary=summary
 await writeFile(join(out,'report.json'),JSON.stringify(report,null,2))
 const widths=rows[0].map((_,c)=>Math.max(...rows.map(r=>String(r[c]).length)))
 const table=rows.map(r=>r.map((c,i)=>String(c).padEnd(widths[i])).join('  ')).join('\n')
 console.log('\n===== export-stress summary =====\n'+table)
 console.log('\nrecommendation: '+JSON.stringify(report.recommendation))
 console.log('report: '+join(out,'report.json'))
}catch(e){
 report.error=String(e.stack||e);process.exitCode=1
 try{await writeFile(join(out,'report.json'),JSON.stringify(report,null,2))}catch{}
 console.error('export-stress failed:',e)
}finally{
 sampling=false
 try{if(shared.pool)await shared.pool.close().catch(()=>{})}catch{}
 for(const r of liveRenderers)await closeRenderer(r)
 await sweepZombies()
 if(!keepStores)await rm(storeBase,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
}
