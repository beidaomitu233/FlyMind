// Dedicated Linux component probe: CDP pipe/version/cleanup only. No page,
// navigation, drawing, MCP, application workspace or Playwright import.
// Run under linux-render-watchdog.py: small /work /work/resources isolated.
import {spawn} from 'node:child_process'
import {lstat,mkdtemp,readFile,readdir,realpath,rm} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {createProbeCDPClient} from './cdp-pipe-client.mjs'

const MiB=1024*1024,root='/sys/fs/cgroup',started=performance.now()
const [sample,compiled,resources,mode,...extra]=process.argv.slice(2)
if(process.platform!=='linux'||process.getuid?.()===0||process.ppid!==1||process.env.FLYMIND_DIAG_DEDICATED!=='1'||sample!=='small'||compiled!=='/work'||resources!=='/work/resources'||mode!=='isolated'||extra.length||(process.env.FLYMIND_DIAG_WATERMARK_MIB??'560')!=='560')throw Error('ISOLATION_REQUIRED')
const executable='/work/resources/browsers/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell'
const text=async path=>(await readFile(path,'utf8')).trim()
const uint=(value,name)=>{if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('INVALID_'+name);return Number(value)}
const phase=name=>{if(process.env.FLYMIND_DIAG_PHASES==='1')console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)}))}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const fail=code=>Object.assign(Error(code),{code})
const snapshot=async label=>{const values=Object.fromEntries((await text(join(root,'memory.stat'))).split('\n').map(line=>line.trim().split(/\s+/)).filter(([key])=>['anon','file','shmem'].includes(key)).map(([key,value])=>[key,uint(value,key)]));return {phase:label,current:uint(await text(join(root,'memory.current')),'CURRENT'),peak:uint(await text(join(root,'memory.peak')),'PEAK'),nodeRSS:process.memoryUsage().rss,...values}}
const events=async()=>Object.fromEntries((await text(join(root,'memory.events'))).split('\n').map(line=>line.trim().split(/\s+/)).map(([key,value])=>[key,uint(value,key)]))
async function ids(path){const value=await text(path);const result=value?value.split(/\s+/).map(value=>uint(value,'PID')):[];if(result.length>128||result.some(pid=>pid<1))throw fail('PROBE_PROCESS_LIMIT');return result.sort((a,b)=>a-b)}
async function namespacePids(){const names=await readdir('/proc'),numbers=names.filter(name=>/^\d+$/.test(name)).map(Number);if(numbers.length>128)throw fail('PROBE_PROCESS_LIMIT');return numbers.sort((a,b)=>a-b)}
const exactMembers=values=>values.length===2&&values[0]===1&&values[1]===process.pid
async function confirmEmptyTree(timeoutMs){const until=Date.now()+timeoutMs;do{if(exactMembers(await ids(join(root,'cgroup.procs')))&&exactMembers(await namespacePids()))return;await delay(50)}while(Date.now()<until);throw fail('PROBE_TREE_UNCERTAIN')}
async function browserEvidence(pid){
 if(await realpath(`/proc/${pid}/exe`)!==executable)throw fail('BROWSER_IDENTITY_FAILED')
 const status=await text(`/proc/${pid}/status`),field=name=>new RegExp(`^${name}:\\s*(\\S+)`,'m').exec(status)?.[1]
 const args=(await readFile(`/proc/${pid}/cmdline`)).toString('utf8').split('\0').filter(Boolean)
 if(Number(field('PPid'))!==process.pid||args.length<2||args[0]!==executable||args.some(a=>a.startsWith('--type=')))throw fail('BROWSER_IDENTITY_FAILED')
 const forbidden=['--no-sandbox','--disable-sandbox','--disable-seccomp-filter-sandbox','--disable-namespace-sandbox','--disable-setuid-sandbox','--no-zygote','--single-process']
 if(args.some(arg=>forbidden.some(flag=>new RegExp(`(?:^|\\s)${flag}(?:=|\\s|$)`).test(arg)))||!args.includes('--remote-debugging-pipe')||field('Seccomp')!=='2'||field('NoNewPrivs')!=='1')throw fail('BROWSER_SANDBOX_FAILED')
 return {mainBrowserVerified:true,seccomp:Number(field('Seccomp')),noNewPrivs:Number(field('NoNewPrivs')),forbiddenFlags:false,note:'main browser argv and outer seccomp only; not proof of every sandbox layer'}
}

const report={kind:'isolated-cdp-pipe',ok:false,cleanupVerified:false,samples:[],note:'no page or drawing; cgroup charge is not host/WSL process-tree RSS'}
const abort=new AbortController();let child,client,profile,monitor,monitorInFlight,monitoring=false,watchdogAbort=false,childClosed=false,childExit,launchError
process.on('SIGTERM',()=>{watchdogAbort=true;phase('cancel-requested');abort.abort(fail('WATCHDOG_ABORT'))})
try{
 const limit=uint(await text(join(root,'memory.max')),'LIMIT'),swap=uint(await text(join(root,'memory.swap.max')),'SWAP')
 if(await text('/proc/self/cgroup')!=='0::/'||limit>704*MiB||swap!==0||JSON.stringify(await readdir('/sys/class/net'))!=='["lo"]'||!exactMembers(await ids(join(root,'cgroup.procs')))||!exactMembers(await namespacePids()))throw fail('ISOLATION_REQUIRED')
 const mount=(await text('/proc/self/mountinfo')).split('\n').find(line=>line.split(' ')[4]==='/work/lib')
 if(!mount||!mount.split(' ')[5].split(',').includes('ro')||await realpath('/work/lib')!=='/work/lib'||await realpath(executable)!==executable||!(await lstat(executable)).isFile())throw fail('FIXED_SUPPLY_REQUIRED')
 report.cgroup={limit,swap};report.initialEvents=await events();report.samples.push(await snapshot('start'))
 const moduleAt=path=>import(pathToFileURL(join(compiled,'lib',path)).href)
 const [{createCDPFrameDecoder},{availableHeavyMemory},{RUNTIME_BROWSER_VERSION}]=await Promise.all([moduleAt('server/rendering/cdp-frames.js'),moduleAt('server/heavy-work/resources.js'),moduleAt('src/drawing/engine/runtime-assets.js')])
 if(RUNTIME_BROWSER_VERSION!=='151.0.7922.34')throw fail('BROWSER_VERSION_MISMATCH')
 report.samples.push(await snapshot('modules-loaded'));profile=await mkdtemp('/tmp/flymind-cdp-probe-');if(abort.signal.aborted)throw abort.signal.reason
 const free=await availableHeavyMemory();if(abort.signal.aborted)throw abort.signal.reason
 if(!Number.isFinite(free)||free<512*MiB)throw fail('RENDER_MEMORY_LOW')
 // No further module loads or asynchronous allocations between admission and spawn.
 monitor=setInterval(()=>{
  if(monitoring||abort.signal.aborted)return;monitoring=true
  let timer
  monitorInFlight=Promise.race([availableHeavyMemory(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('sample timeout')),500)})]).then(value=>{if(!Number.isFinite(value)||value<0)throw Error('invalid sample');if(value<128*MiB)abort.abort(fail('RENDER_MEMORY_PRESSURE'))}).catch(()=>abort.abort(fail('RENDER_MEMORY_CHECK_FAILED'))).finally(()=>{clearTimeout(timer);monitoring=false})
 },100);monitor.unref()
 phase('browser-start')
 child=spawn(executable,['--headless','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-default-apps','--disable-extensions','--no-first-run','--no-default-browser-check','--force-color-profile=srgb',`--user-data-dir=${profile}`,'--remote-debugging-pipe','--no-startup-window'],{shell:false,stdio:['ignore','ignore','pipe','pipe','pipe']})
 const exited=new Promise(resolve=>{child.once('error',error=>{launchError=error;resolve()});child.once('close',(code,signal)=>{childClosed=true;childExit={code,signal};resolve()})})
 child.stderr.on('data',()=>{})
 client=createProbeCDPClient({readable:child.stdio[4],writable:child.stdio[3],createDecoder:createCDPFrameDecoder})
 report.samples.push(await snapshot('browser-launched'))
 const version=await client.send('Browser.getVersion',{signal:abort.signal,timeoutMs:15000})
 if(!/^(?:HeadlessChrome|Chrome)\/151\.0\.7922\.34$/.test(version.product??''))throw fail('BROWSER_VERSION_MISMATCH')
 report.browserVersion=version.product;report.protocolVersion=version.protocolVersion;report.browser=await browserEvidence(child.pid);phase('version-verified')
 if(abort.signal.aborted)throw abort.signal.reason
 report.result='version-verified'
 // Browser.close may disconnect before its reply; OS close and the complete
 // isolated namespace check below remain the actual cleanup evidence.
 report.closeCommand='sent';await client.send('Browser.close',{timeoutMs:2000}).catch(()=>{})
 await Promise.race([exited,delay(5000)])
 if(!childClosed||launchError)throw fail('BROWSER_CLEANUP_FAILED')
 if(childExit.code!==0||childExit.signal)throw fail('BROWSER_UNEXPECTED_EXIT')
 await confirmEmptyTree(5000);report.cleanupVerified=true;report.browserExit=childExit;phase('browser-closed')
 report.ok=true
}catch(error){report.error={code:typeof error?.code==='string'?error.code:'PROBE_FAILED'};process.exitCode=1}
finally{
 clearInterval(monitor);await monitorInFlight
 if(profile&&!child){try{await confirmEmptyTree(1000);report.cleanupVerified=true}catch{}}
 if(child&&!report.cleanupVerified){
  // Only issue CDP closure to our own pipe. The watchdog, not this process,
  // owns any forced cleanup if the browser or descendants cannot be verified.
  if(!childClosed)await client?.send('Browser.close',{timeoutMs:1500}).catch(()=>{})
  const until=Date.now()+5000;while(!childClosed&&Date.now()<until)await delay(50)
  if(childClosed){try{await confirmEmptyTree(5000);report.cleanupVerified=true;report.browserExit=childExit}catch{}}
 }
 client?.close();child?.stdio[3]?.destroy();child?.stdio[4]?.destroy();child?.stderr?.destroy()
 if(child&&!childClosed)child.unref()
 if(profile&&report.cleanupVerified){try{if(dirname(resolve(profile))!=='/tmp'||!basename(profile).startsWith('flymind-cdp-probe-')||await realpath(profile)!==profile)throw Error();await rm(profile,{recursive:true,force:true})}catch{report.cleanupVerified=false;report.cleanupError='PROFILE_CLEANUP_FAILED'}}
 if(!report.cleanupVerified&&child){report.ok=false;report.cleanupError??='PROBE_TREE_UNCERTAIN';process.exitCode=1}
 try{report.samples.push(await snapshot('final'));report.finalEvents=await events();if(report.initialEvents&&(report.finalEvents.oom!==report.initialEvents.oom||report.finalEvents.oom_kill!==report.initialEvents.oom_kill)){report.ok=false;report.oomObserved=true;process.exitCode=1}}catch{report.ok=false;report.memoryError=true;process.exitCode=1}
 if(abort.signal.aborted){report.ok=false;report.error??={code:abort.signal.reason?.code??'ABORTED'};process.exitCode=1}
 report.watchdogAbort=watchdogAbort;phase('probe-finished');console.log(JSON.stringify(report))
}
