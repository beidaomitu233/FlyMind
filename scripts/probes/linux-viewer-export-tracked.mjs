// Fixed synthetic product-small only. Run under linux-render-watchdog.py in a
// private, non-root, loopback-only container; this is not an MCP or product test.
// Usage: node linux-viewer-export-tracked.mjs small /work /work/resources isolated
import {createHash} from 'node:crypto'
import {fork} from 'node:child_process'
import {readFile,readdir,realpath} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {createViewerProbeRenderer} from './linux-viewer-export-renderer.mjs'
import {createFixedViewerDriver} from './linux-viewer-export-driver.mjs'

const MiB=1024*1024, started=performance.now()
const [sample,compiledArg,resourcesArg,mode,...extra]=process.argv.slice(2)
if(process.platform!=='linux'||process.getuid?.()===0||process.ppid!==1||process.env.FLYMIND_DIAG_DEDICATED!=='1'||sample!=='small'||compiledArg!=='/work'||resourcesArg!=='/work/resources'||mode!=='isolated'||extra.length)throw Error('requires dedicated watchdog and fixed sample')
const compiled=resolve(compiledArg),resources=resolve(resourcesArg),root='/sys/fs/cgroup'
process.env.FLYMIND_RESOURCES_DIR=resources
process.env.FLYMIND_VIEWER_RESTORE_CHECK='1'
const sha=value=>createHash('sha256').update(value).digest('hex')
const phase=name=>{if(process.env.FLYMIND_DIAG_PHASES==='1')console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)}))}
const text=async path=>(await readFile(path,'utf8')).trim()
const num=(value,name)=>{if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error(`invalid ${name}`);return Number(value)}
const events=async()=>Object.fromEntries((await text(join(root,'memory.events'))).split('\n').map(line=>line.trim().split(/\s+/)).map(([key,value])=>[key,num(value,key)]))
const snapshot=async name=>({phase:name,current:num(await text(join(root,'memory.current')),'memory.current'),peak:num(await text(join(root,'memory.peak')),'memory.peak'),events:await events(),nodeRSS:process.memoryUsage().rss})
const moduleAt=path=>import(pathToFileURL(join(compiled,'lib',path)).href)
const abort=new AbortController();let compileChild,renderer,watchdogAbort=false
process.on('SIGTERM',()=>{watchdogAbort=true;phase('cancel-requested');abort.abort();compileChild?.kill('SIGKILL')})

async function compileFixed(availableHeavyMemory,childRSS){
 if(await availableHeavyMemory()<384*MiB)throw Error('HEAVY_WORK_MEMORY_LOW')
 if(abort.signal.aborted)throw Error('ABORTED')
 const child=fork(fileURLToPath(new URL('./linux-viewer-compile-child.mjs',import.meta.url)),[compiled,resources,'product-small'],{execArgv:['--max-old-space-size=256'],serialization:'advanced',silent:true})
 compileChild=child;child.stdout?.resume();child.stderr?.resume()
 return await new Promise((yes,no)=>{
  let payload,failure,closed=false,measuring=false
  const stop=error=>{failure??=error;if(!closed)child.kill('SIGKILL')}
  const timeout=setTimeout(()=>stop(Error('COMPILE_TIMEOUT')),30000)
  const timer=setInterval(()=>{if(measuring||closed||!child.pid)return;measuring=true
   void Promise.all([availableHeavyMemory(),childRSS(child.pid)]).then(([free,rss])=>{if(closed)return;if(free<128*MiB)stop(Error('HEAVY_WORK_MEMORY_PRESSURE'));else if(rss!==undefined&&rss>256*MiB)stop(Error('HEAVY_WORK_MEMORY_LIMIT'))}).catch(()=>stop(Error('HEAVY_WORK_MEMORY_CHECK_FAILED'))).finally(()=>{measuring=false})
  },100)
  child.on('message',value=>{if(payload!==undefined||typeof value!=='string'||Buffer.byteLength(value)>8*MiB)return stop(Error('COMPILE_PROTOCOL'));payload=value})
  child.once('error',()=>stop(Error('COMPILE_START_FAILED')))
  child.once('close',(code,signal)=>{closed=true;clearTimeout(timeout);clearInterval(timer);compileChild=undefined
   if(failure||abort.signal.aborted)return no(failure??Error('ABORTED'))
   if(code!==0||signal||payload===undefined)return no(Error('COMPILE_FAILED'))
   try{const result=JSON.parse(payload),project=result.project,xml=project?.rendering?.engine?.xml
    if(!result.ok||typeof xml!=='string'||xml!==result.xml||Buffer.byteLength(xml)>5*MiB||sha(xml)!=='c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3'||result.contentHash!==project.rendering.engine.contentHash)throw Error('COMPILE_FIXTURE_MISMATCH')
    yes(project)
   }catch(error){no(error)}
  })
 })
}

const report={sample:'product-small',kind:'isolated-viewer-tracked',ok:false,watchdogAbort:false,samples:[],note:'fixed-sample component experiment; not MCP, editor equivalence or host memory limit'}
try{
 const max=num(await text(join(root,'memory.max')),'memory.max'),swap=num(await text(join(root,'memory.swap.max')),'memory.swap.max')
 if(await text('/proc/self/cgroup')!=='0::/'||max>704*MiB||swap!==0||JSON.stringify(await readdir('/sys/class/net'))!=='["lo"]'||!(await text(join(root,'cgroup.procs'))).split(/\s+/).includes(String(process.pid)))throw Error('ISOLATION_REQUIRED')
 const mount=(await text('/proc/self/mountinfo')).split('\n').find(line=>line.split(' ')[4]==='/work/lib')
 if(!mount||!mount.split(' ')[5].split(',').includes('ro')||await realpath('/work/lib')!=='/work/lib')throw Error('READ_ONLY_LIB_REQUIRED')
 report.cgroup={max,swap};report.samples.push(await snapshot('start'))
 const {availableHeavyMemory,childRSS}=await moduleAt('server/heavy-work/resources.js')
 phase('compile-start');const project=await compileFixed(availableHeavyMemory,childRSS);phase('compile-finished');report.samples.push(await snapshot('compile-child-closed'))
 const driver=await createFixedViewerDriver(compiled,resources,{onFontDiagnostics:summary=>{report.fontSelectionDiagnostics=summary}});renderer=createViewerProbeRenderer({driver,sha256:sha});if(abort.signal.aborted)throw Error('ABORTED')
 phase('render-start');const tracked=renderer.renderTracked(project,{background:'white',scale:1,signal:abort.signal})
 let rendered,resultError,quiescenceError
 try{rendered=await tracked.result;phase('result-success')}catch(error){resultError=error;phase('result-error')}
 try{await tracked.quiescence;report.quiescence='settled';phase('quiescence-settled')}catch(error){quiescenceError=error;report.quiescence='rejected';phase('quiescence-rejected')}
 if(resultError)throw resultError
 if(quiescenceError)throw quiescenceError
 if(!Buffer.isBuffer(rendered.png)||rendered.png.length<24||rendered.width!==753||rendered.height!==359||rendered.png.readUInt32BE(16)!==rendered.width||rendered.png.readUInt32BE(20)!==rendered.height||typeof rendered.svg!=='string'||typeof rendered.nativeXML!=='string')throw Error('OUTPUT_MISMATCH')
 report.output={width:rendered.width,height:rendered.height,scale:rendered.scale,pngBytes:rendered.png.length,pngSHA256:sha(rendered.png),svgBytes:Buffer.byteLength(rendered.svg),svgSHA256:sha(rendered.svg),nativeXMLBytes:Buffer.byteLength(rendered.nativeXML),nativeXMLSHA256:sha(rendered.nativeXML)}
 report.ok=true
}catch(error){report.error={code:typeof error?.code==='string'?error.code:'PROBE_FAILED'};process.exitCode=1}
finally{
 try{await renderer?.close()}catch{report.cleanupError='VIEWER_CLEANUP_UNCERTAIN';report.ok=false;process.exitCode=1}
 try{report.samples.push(await snapshot('final'));const first=report.samples[0]?.events,last=report.samples.at(-1)?.events;if(first&&last&&(last.oom!==first.oom||last.oom_kill!==first.oom_kill)){report.oomObserved=true;report.ok=false;process.exitCode=1}}catch{report.memoryError=true;report.ok=false;process.exitCode=1}
 report.watchdogAbort=watchdogAbort;phase('probe-finished');console.log(JSON.stringify(report))
}
