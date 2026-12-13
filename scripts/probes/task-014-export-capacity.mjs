// TASK-014 export-capacity harness. This is a thin reproducible driver around
// scripts/probes/export-stress.mjs (the real Chromium/store/worker/pool probe),
// then adds the TASK-014 1 GiB interpretation separately. It never uses production data.
import {spawn} from 'node:child_process'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {freemem,totalmem,cpus} from 'node:os'

const args=process.argv.slice(2)
const opt=(name,fallback)=>{const i=args.indexOf('--'+name);return i>=0&&i+1<args.length?args[i+1]:fallback}
const plan=opt('plan',process.env.TASK014_EXPORT_PLAN??'5x1')
const mode=opt('mode',process.env.TASK014_EXPORT_MODE??'pool')
const diagram=opt('diagram',process.env.TASK014_EXPORT_DIAGRAM??'mixed')
const output=resolve(process.env.FLYMIND_PROBE_OUTPUT??opt('out',join('output','playwright','task-014','export-capacity')))
const raw=join(output,'export-stress-raw')
await mkdir(raw,{recursive:true})
const stress=resolve('scripts/probes/export-stress.mjs')
const childArgs=['--import','tsx',stress,'--plan',plan,'--mode',mode,'--diagram',diagram,'--out',raw]
for(const name of ['sample-ms','settle-ms','job-timeout-ms','browser-idle-ms','warmup']){
 const value=opt(name,undefined)
 if(value!==undefined)childArgs.push('--'+name,value)
}
if(args.includes('--keep-stores'))childArgs.push('--keep-stores')
if(args.includes('--shared-renderer'))childArgs.push('--shared-renderer')
const command=[process.execPath,...childArgs]
const started=new Date().toISOString()
const child=spawn(process.execPath,childArgs,{cwd:resolve('.'),stdio:'inherit',env:process.env,windowsHide:true})
const exitCode=await new Promise((resolvePromise,reject)=>{child.once('error',reject);child.once('exit',code=>resolvePromise(code??1))})
let stressReport
try{stressReport=JSON.parse(await readFile(join(raw,'report.json'),'utf8'))}catch{}
const stages=(stressReport?.stages??[]).map(stage=>({
 spec:stage.spec,concurrency:stage.concurrency,roundsPerLane:stage.roundsPerLane,runs:stage.runs,succeeded:stage.succeeded,failed:stage.failed,errors:stage.errors,
 drainMs:stage.drainMs,latencyMs:stage.latencyMs,memory:stage.memory,zombiePidsKilled:stage.zombiePidsKilled,stageWallMs:stage.stageWallMs,
 peakTreeWithin1GiB:typeof stage.memory?.peakTreeRSSMB==='number'?stage.memory.peakTreeRSSMB<1024:undefined,
 peakTreePrivateWithin1GiB:typeof stage.memory?.peakTreePrivateBytesMB==='number'?stage.memory.peakTreePrivateBytesMB<1024:undefined
}))
const summary={
 startedAt:started,finishedAt:new Date().toISOString(),command:command.join(' '),exitCode,
 scope:'isolated export-stress process tree; not a combined production application+gateway+Java cgroup measurement',
 config:{plan,mode,diagram,memoryProfile:process.env.FLYMIND_MEMORY_PROFILE??'default'},
 environment:{platform:`${process.platform}/${process.arch}`,node:process.version,cpus:cpus().length,totalMemoryMB:Math.round(totalmem()/1024/1024),freeAtStartMB:Math.round(freemem()/1024/1024)},
 task014:{
  combinedBudgetBytes:1024**3,
  interpretation:'peakTreeWithin1GiB/peakTreePrivateWithin1GiB cover only the local probe tree (store/worker/renderer/probe Node), not the full application+gateway+Java tree. Windows WorkingSetSize over-counts shared pages; PrivateBytes/WorkingSetPrivate are additional non-PSS evidence, not Linux cgroup acceptance. The nested export-stress report.recommendation.budget17GiB is historical U41 context and is not TASK-014 acceptance.',
  heavyRenderConcurrency:'pool mode uses one shared renderer and the pool serializes claimed jobs; drainMs includes queue waiting. Durable queue admission is bounded at 16 pending/running jobs per workspace and 64 per store; idempotent replay is evaluated before admission.',
  stages
 },
 stressReportPath:join(raw,'report.json'),
 stressOk:stressReport?.ok,
 stressSummary:stressReport?.summary,
 stressWarnings:stressReport?.warnings,
 memoryRelease:stressReport?.memoryRelease
}
await writeFile(join(output,'export-capacity-summary.json'),JSON.stringify(summary,null,2))
console.log('\n===== task-014 export-capacity interpretation =====')
console.log(JSON.stringify(summary.task014,null,2))
console.log('summary: '+join(output,'export-capacity-summary.json'))
process.exitCode=exitCode
