// Dedicated Linux fixed-sample CDP viewer probe. No MCP, workspace or Playwright.
// Run under linux-render-watchdog.py: small /work /work/resources isolated.
import {spawn,fork} from 'node:child_process'
import {createReadStream} from 'node:fs'
import {lstat,mkdtemp,readFile,readdir,realpath,rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {basename,dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {createFixedViewerSession} from './cdp-viewer-session.mjs'
import {classifyRejectedViewerURL,fixedViewerPath,fixedMathSupplies} from './cdp-viewer-client.mjs'
import {checkedFixedAsset} from './cdp-viewer-assets.mjs'
import {buildSampleSubsetCSS,selectSampleSubsetFonts,technicalSampleText,fontText,viewerCSP,viewerHTML} from './cdp-viewer-page.mjs'
import {technicalPageFonts} from './cdp-technical-page-fonts.mjs'
import {fixedScreenshotMode} from './cdp-technical-png-mode.mjs'
import {compareFixedEditorSVG,readFixedSVGReference,saveFixedSyntheticSVG} from './compare-fixed-editor-svg.mjs'
import {technicalFontDiagnostics} from './cdp-viewer-font-diagnostic.mjs'
import {createRequire} from 'node:module'

const MiB=1024*1024,root='/sys/fs/cgroup',started=performance.now()
const [sample,compiled,resources,mode,...extra]=process.argv.slice(2)
const ipcMode=mode==='ipc'
const technicalValue=process.env.FLYMIND_CDP_TECHNICAL??'0'
if(!['0','1'].includes(technicalValue))throw Error('ISOLATION_REQUIRED')
const technical=technicalValue==='1'
const parentRestoreValue=process.env.FLYMIND_CDP_PARENT_RESTORE??'0'
if(!['0','1'].includes(parentRestoreValue)||parentRestoreValue==='1'&&(!technical||!ipcMode))throw Error('ISOLATION_REQUIRED')
const parentRestore=parentRestoreValue==='1'
const pageSubsetValue=process.env.FLYMIND_CDP_PAGE_SUBSET??'0'
if(!['0','1'].includes(pageSubsetValue)||pageSubsetValue==='1'&&(!technical||ipcMode&&!parentRestore))throw Error('ISOLATION_REQUIRED')
const pageSubset=pageSubsetValue==='1'
const screenshotValue=process.env.FLYMIND_CDP_SCREENSHOT??'0'
const screenshot=fixedScreenshotMode(screenshotValue,{technical,ipcMode,parentRestore,pageSubset})
const blobValue=process.env.FLYMIND_CDP_BLOB_URI??'0'
if(!['0','1'].includes(blobValue)||blobValue==='1'&&(!technical||ipcMode||screenshot||pageSubset))throw Error('ISOLATION_REQUIRED')
const blobMode=blobValue==='1'
const chunkValue=process.env.FLYMIND_CDP_CHUNK_URI??'0'
if(!['0','1'].includes(chunkValue)||chunkValue==='1'&&(!technical||ipcMode||screenshot||pageSubset||blobMode))throw Error('ISOLATION_REQUIRED')
const chunkMode=chunkValue==='1'
const typedValue=process.env.FLYMIND_CDP_TYPED_URI??'0'
if(!['0','1'].includes(typedValue)||typedValue==='1'&&(!technical||ipcMode||screenshot||pageSubset||blobMode||chunkMode))throw Error('ISOLATION_REQUIRED')
const typedMode=typedValue==='1'
const editorSVGValue=process.env.FLYMIND_CDP_EDITOR_SVG??'0'
if(!['0','1'].includes(editorSVGValue)||editorSVGValue==='1'&&(ipcMode||pageSubset||screenshot||blobMode||chunkMode||typedMode))throw Error('ISOLATION_REQUIRED')
const editorSVG=editorSVGValue==='1'
const editorSVGCompareValue=process.env.FLYMIND_CDP_EDITOR_SVG_COMPARE??'0'
if(!['0','1'].includes(editorSVGCompareValue)||editorSVGCompareValue==='1'&&(!editorSVG||!technical))throw Error('ISOLATION_REQUIRED')
const editorSVGCompare=editorSVGCompareValue==='1'
const normalizeViewValue=process.env.FLYMIND_CDP_NORMALIZE_VIEW??'0'
if(!['0','1'].includes(normalizeViewValue)||normalizeViewValue==='1'&&!editorSVGCompare)throw Error('ISOLATION_REQUIRED')
const normalizeView=normalizeViewValue==='1'
const saveSyntheticValue=process.env.FLYMIND_CDP_SAVE_SYNTHETIC_SVG??'0'
if(!['0','1'].includes(saveSyntheticValue)||saveSyntheticValue==='1'&&!normalizeView)throw Error('ISOLATION_REQUIRED')
const saveSynthetic=saveSyntheticValue==='1'
const technicalXMLSHA='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980'
if(process.platform!=='linux'||process.getuid?.()===0||(ipcMode?(process.ppid<=1||typeof process.send!=='function'||process.env.FLYMIND_CDP_RENDER_CHILD!=='1'):(process.ppid!==1||mode!=='isolated')))throw Error('ISOLATION_REQUIRED')
if(process.env.FLYMIND_DIAG_DEDICATED!=='1'||sample!=='small'||compiled!=='/work'||resources!=='/work/resources'||extra.length||(process.env.FLYMIND_DIAG_WATERMARK_MIB??'560')!=='560')throw Error('ISOLATION_REQUIRED')
const executable='/work/resources/browsers/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell'
const viewerFile='/work/resources/drawio/vendor/js/viewer-static.min.js',fontFile='/work/resources/fonts/NotoSansCJKsc-Regular.otf'
const sha=data=>createHash('sha256').update(data).digest('hex')
const text=async path=>(await readFile(path,'utf8')).trim()
const uint=(value,name)=>{if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('INVALID_'+name);return Number(value)}
const phase=name=>{if(process.env.FLYMIND_DIAG_PHASES==='1')console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)}))}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const fail=code=>Object.assign(Error(code),{code})
const snapshot=async label=>{const values=Object.fromEntries((await text(join(root,'memory.stat'))).split('\n').map(line=>line.trim().split(/\s+/)).filter(([key])=>['anon','file','shmem'].includes(key)).map(([key,value])=>[key,uint(value,key)]));let parentRSS=null;if(ipcMode){const status=await text(`/proc/${process.ppid}/status`),kb=/^VmRSS:\s*(\d+)\s*kB/m.exec(status)?.[1];if(kb)parentRSS=uint(kb,'RSS')*1024}return {phase:label,current:uint(await text(join(root,'memory.current')),'CURRENT'),peak:uint(await text(join(root,'memory.peak')),'PEAK'),nodeRSS:process.memoryUsage().rss,parentRSS,...values}}
const events=async()=>Object.fromEntries((await text(join(root,'memory.events'))).split('\n').map(line=>line.trim().split(/\s+/)).map(([key,value])=>[key,uint(value,key)]))
async function ids(path){const value=await text(path);const result=value?value.split(/\s+/).map(value=>uint(value,'PID')):[];if(result.length>128||result.some(pid=>pid<1))throw fail('PROBE_PROCESS_LIMIT');return result.sort((a,b)=>a-b)}
async function namespacePids(){const names=await readdir('/proc'),numbers=names.filter(name=>/^\d+$/.test(name)).map(Number);if(numbers.length>128)throw fail('PROBE_PROCESS_LIMIT');return numbers.sort((a,b)=>a-b)}
const expectedMembers=[...new Set([1,...(ipcMode?[process.ppid]:[]),process.pid])].sort((a,b)=>a-b)
const exactMembers=values=>values.length===expectedMembers.length&&values.every((value,index)=>value===expectedMembers[index])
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
async function compileFixed(available,childRSS,signal){
 if(await available()<384*MiB)throw fail('HEAVY_WORK_MEMORY_LOW');if(signal.aborted)throw signal.reason
 const worker=fork(fileURLToPath(new URL('./linux-viewer-compile-child.mjs',import.meta.url)),[compiled,resources,technical?'product-technical':'product-small'],{execArgv:['--max-old-space-size=256'],serialization:'advanced',silent:true,env:{...process.env,FLYMIND_VIEWER_RESTORE_CHECK:'1'}})
 worker.stdout?.resume();worker.stderr?.resume()
 return await new Promise((yes,no)=>{
  let reply,error,closed=false,sampling=false;const stop=cause=>{error??=cause;if(!closed)worker.kill('SIGKILL')},cancel=()=>stop(signal.reason??fail('ABORTED'))
  signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
  const timeout=setTimeout(()=>stop(fail('COMPILE_TIMEOUT')),30000),monitor=setInterval(()=>{if(sampling||closed||!worker.pid)return;sampling=true;void Promise.all([available(),childRSS(worker.pid)]).then(([free,rss])=>{if(!closed&&(free<128*MiB||rss!==undefined&&rss>256*MiB))stop(fail('COMPILE_MEMORY_LIMIT'))}).catch(()=>stop(fail('COMPILE_MEMORY_CHECK_FAILED'))).finally(()=>{sampling=false})},100)
  worker.on('message',value=>{if(reply!==undefined||typeof value!=='string'||Buffer.byteLength(value)>1024*1024)return stop(fail('COMPILE_PROTOCOL'));reply=value});worker.once('error',()=>stop(fail('COMPILE_FAILED')))
  worker.once('close',(code,exitSignal)=>{closed=true;clearTimeout(timeout);clearInterval(monitor);signal.removeEventListener('abort',cancel)
   if(error||code!==0||exitSignal||reply===undefined)return no(error??fail('COMPILE_FAILED'))
   try{const result=JSON.parse(reply),project=result.project,xml=project?.rendering?.engine?.xml;if(!result.ok||typeof xml!=='string'||xml!==result.xml||sha(xml)!==(technical?technicalXMLSHA:'c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3')||technical&&Buffer.byteLength(xml)!==85521)throw fail('COMPILE_FIXTURE_MISMATCH');yes(project)}catch(cause){no(cause)}
  })
 })
}

const report={kind:'isolated-cdp-fixed-viewer',ok:false,cleanupVerified:false,samples:[],stages:{modelRestore:'not-started',svgFonts:'not-started'},note:'synthetic component only; not MCP, editor equivalence or host memory limit'}
report.sample=technical?'fixed-technical':'fixed-small';report.pngMode=screenshot?'component-screenshot':'native-canvas';report.svgImageMode=blobMode?'fixed-blob':chunkMode?'fixed-chunk-data-uri':typedMode?'fixed-typed-data-uri':'vendor-data-uri'
const abort=new AbortController(),mathHandles=[],pageFontHandles=[];let child,session,server,viewerHandle,fontHandle,profile,monitor,monitorInFlight,monitoring=false,watchdogAbort=false,childClosed=false,childExit,launchError
let ipcRequestResolve,ipcRequestReject,ipcPayload,received=false
const ipcRequest=ipcMode?new Promise((yes,no)=>{ipcRequestResolve=yes;ipcRequestReject=no}):undefined
if(ipcRequest)void ipcRequest.catch(()=>{})
if(ipcMode){process.on('message',message=>{if(message?.type==='cancel'){const reason=fail('ABORTED');abort.abort(reason);ipcRequestReject?.(reason);return}if(received||message?.type!=='render'){abort.abort(fail('CDP_PROBE_PROTOCOL'));ipcRequestReject?.(fail('CDP_PROBE_PROTOCOL'));return}received=true;ipcRequestResolve(message.project)});process.once('disconnect',()=>{const reason=fail('CDP_PROBE_DISCONNECTED');abort.abort(reason);ipcRequestReject?.(reason)})}
process.on('SIGTERM',()=>{watchdogAbort=true;phase('cancel-requested');abort.abort(fail('WATCHDOG_ABORT'))})
try{
 const limit=uint(await text(join(root,'memory.max')),'LIMIT'),swap=uint(await text(join(root,'memory.swap.max')),'SWAP')
 if(await text('/proc/self/cgroup')!=='0::/'||limit>704*MiB||swap!==0||JSON.stringify(await readdir('/sys/class/net'))!=='["lo"]'||!exactMembers(await ids(join(root,'cgroup.procs')))||!exactMembers(await namespacePids()))throw fail('ISOLATION_REQUIRED')
 const mounts=(await text('/proc/self/mountinfo')).split('\n')
 for(const path of ['/work/lib','/work/resources/browsers','/work/resources/drawio','/work/resources/fonts']){const mount=mounts.find(line=>line.split(' ')[4]===path);if(!mount||!mount.split(' ')[5].split(',').includes('ro')||await realpath(path)!==path)throw fail('FIXED_SUPPLY_REQUIRED')}
 if(await realpath(executable)!==executable||!(await lstat(executable)).isFile())throw fail('FIXED_SUPPLY_REQUIRED')
 report.cgroup={limit,swap};report.initialEvents=await events();report.samples.push(await snapshot('start'))
 const moduleAt=path=>import(pathToFileURL(join(compiled,'lib',path)).href)
 process.env.FLYMIND_RESOURCES_DIR=resources
 const [{createCDPFrameDecoder},{availableHeavyMemory,childRSS},runtime,{BROWSER_FONT_MANIFEST},{restoreCapturedViewerModel},{runHeavyWork},{exportScale}]=await Promise.all([moduleAt('server/rendering/cdp-frames.js'),moduleAt('server/heavy-work/resources.js'),moduleAt('src/drawing/engine/runtime-assets.js'),moduleAt('src/drawing/engine/browser-font-manifest.js'),parentRestore?Promise.resolve({}):moduleAt('server/rendering/viewer-model-restore.js'),parentRestore?Promise.resolve({}):moduleAt('server/heavy-work/runner.js'),moduleAt('server/rendering/budgets.js')])
 if(runtime.RUNTIME_BROWSER_VERSION!=='151.0.7922.34')throw fail('BROWSER_VERSION_MISMATCH')
 let project
 if(ipcMode){let timer;try{project=await Promise.race([ipcRequest,new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail('CDP_PROBE_REQUEST_TIMEOUT')),5000)})])}finally{clearTimeout(timer)}
  if(abort.signal.aborted)throw abort.signal.reason;const xml=project?.rendering?.engine?.xml;if(typeof xml!=='string'||Buffer.byteLength(xml)>5*MiB||(technical?Buffer.byteLength(xml)!==85521||sha(xml)!==technicalXMLSHA:!['c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3','0c25618c6a9494100c838f9ffa13de9ff26c53eef1d65ba89c49161ce4a6ce97'].includes(sha(xml))))throw fail('CDP_PROBE_FIXTURE_MISMATCH')
 }else{phase('compile-start');project=await compileFixed(availableHeavyMemory,childRSS,abort.signal);await confirmEmptyTree(5000);phase('compile-finished');report.samples.push(await snapshot('compile-child-closed'))}
 viewerHandle=await checkedFixedAsset(viewerFile,4234529,'41f8360963bb485db74517ae7ca8ca01e563b587607a82238f901750b14e26d0')
 fontHandle=await checkedFixedAsset(fontFile,16437364,runtime.RUNTIME_FONT_SHA256)
 let checkedText=fontText
 if(technical){const {technicalReferenceContent}=await moduleAt('src/drawing/core/technical-sample.js');checkedText=technicalSampleText(technicalReferenceContent('memory-technical'));if([...checkedText].length!==182)throw fail('COMPILE_FIXTURE_MISMATCH')}
 let pageCSS=runtime.runtimeFontCSS([runtime.RUNTIME_FONT_FAMILY]);const exportCSS=await buildSampleSubsetCSS(BROWSER_FONT_MANIFEST,'/work/resources/fonts',runtime.RUNTIME_FONT_FAMILY,checkedText,technical)
 if(technical)report.fontSelection={faces:14,cssBytes:Buffer.byteLength(exportCSS),cssSHA256:sha(exportCSS),note:'fixed technical fixture only'}
 const assets=new Map([['/drawio/js/viewer-static.min.js',{handle:viewerHandle,size:4234529,type:'application/javascript'}],['/runtime-assets/fonts/NotoSansCJKsc-Regular.otf?v='+runtime.RUNTIME_FONT_SHA256,{handle:fontHandle,size:16437364,type:'font/otf'}]])
 const fontPaths=new Set()
 if(pageSubset){const pageFonts=technicalPageFonts(selectSampleSubsetFonts(BROWSER_FONT_MANIFEST,checkedText,true),runtime.RUNTIME_FONT_FAMILY);pageCSS=pageFonts.css
  for(const file of pageFonts.files){if(abort.signal.aborted)throw abort.signal.reason;const handle=await checkedFixedAsset('/work/resources/fonts/web/'+file.file,file.bytes,file.sha256);pageFontHandles.push(handle);if(abort.signal.aborted)throw abort.signal.reason;fontPaths.add(file.path);assets.set(file.path,{handle,size:file.bytes,type:'font/woff2'})}
  report.pageFontSelection={faces:fontPaths.size,cssBytes:Buffer.byteLength(pageCSS),cssSHA256:sha(pageCSS),note:'fixed technical sample only'}
 }
 for(const file of fixedMathSupplies){const handle=await checkedFixedAsset('/work/resources/drawio/vendor'+file.path.slice('/drawio'.length),file.bytes,file.sha256);mathHandles.push(handle);assets.set(file.path,{handle,size:file.bytes,type:'application/javascript'})}
 let serverFailure,origin;const httpRejections=[];let httpRejectionCount=0
 server=createServer((req,res)=>{
  const record=()=>{httpRejectionCount++;if(httpRejections.length<16)httpRejections.push(classifyRejectedViewerURL('HTTP.request',typeof req.url==='string'?origin+req.url:undefined,origin));report.httpRejections={total:httpRejectionCount,items:[...httpRejections],truncated:httpRejectionCount>httpRejections.length}}
  if(req.method!=='GET'){record();serverFailure=fail('VIEWER_RESOURCE_ERROR');abort.abort(serverFailure);res.writeHead(405).end();return}
  res.setHeader('Content-Security-Policy',viewerCSP);res.setHeader('X-Content-Type-Options','nosniff')
  if(req.url===fixedViewerPath){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':Buffer.byteLength(viewerHTML)});res.end(viewerHTML);return}
  const asset=assets.get(req.url);if(!asset){record();serverFailure=fail('VIEWER_RESOURCE_ERROR');abort.abort(serverFailure);res.writeHead(404).end();return}
  res.writeHead(200,{'Content-Type':asset.type,'Content-Length':asset.size})
  const stream=createReadStream(null,{fd:asset.handle.fd,autoClose:false,start:0,end:asset.size-1});stream.once('error',()=>{serverFailure=fail('VIEWER_RESOURCE_ERROR');abort.abort(serverFailure);res.destroy()});stream.pipe(res)
 })
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes)})
 origin='http://127.0.0.1:'+server.address().port
 report.httpRejections={total:0,items:httpRejections}
 report.samples.push(await snapshot('modules-loaded'));profile=await mkdtemp('/tmp/flymind-cdp-probe-');if(abort.signal.aborted)throw abort.signal.reason
 const free=await availableHeavyMemory();if(abort.signal.aborted)throw abort.signal.reason
 if(!Number.isFinite(free)||free<512*MiB)throw fail('RENDER_MEMORY_LOW')
 // No further module loads or asynchronous allocations between admission and spawn.
 monitor=setInterval(()=>{
  if(monitoring||abort.signal.aborted)return;monitoring=true
  let timer
  monitorInFlight=Promise.race([availableHeavyMemory(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('sample timeout')),500)})]).then(value=>{if(!Number.isFinite(value)||value<0)throw Error('invalid sample');if(value<128*MiB)abort.abort(fail('RENDER_MEMORY_PRESSURE'))}).catch(()=>abort.abort(fail('RENDER_MEMORY_CHECK_FAILED'))).finally(()=>{clearTimeout(timer);monitoring=false})
 },100);monitor.unref()
 phase('browser-start');const browserStarted=performance.now(),timings={browserStartMs:0,loadMs:0,exportMs:0};let loadStarted,exportStarted
 child=spawn(executable,['--headless','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-default-apps','--disable-extensions','--no-first-run','--no-default-browser-check','--force-color-profile=srgb',`--user-data-dir=${profile}`,'--remote-debugging-pipe','--no-startup-window'],{shell:false,stdio:['ignore','ignore','pipe','pipe','pipe']})
 const exited=new Promise(resolve=>{child.once('error',error=>{launchError=error;resolve()});child.once('close',(code,signal)=>{childClosed=true;childExit={code,signal};resolve()})})
 child.stderr.on('data',()=>{})
 session=createFixedViewerSession({readable:child.stdio[4],writable:child.stdio[3],createDecoder:createCDPFrameDecoder,origin,fontSHA:runtime.RUNTIME_FONT_SHA256,signal:abort.signal,abort:error=>abort.abort(error),technical,fontPaths,screenshot,blobMode,chunkMode,typedMode,editorSVG,normalizeView})
 report.samples.push(await snapshot('browser-launched'))
 phase('viewer-start')
 const {output,version,protocolVersion}=await session.run({xml:project.rendering.engine.xml,pageCSS,exportCSS,family:runtime.RUNTIME_FONT_FAMILY,text:checkedText,verifyBrowser:async()=>{report.browser=await browserEvidence(child.pid)},onPhase:name=>{const now=performance.now();if(name==='browser-ready'){timings.browserStartMs=now-browserStarted;loadStarted=now}else if(name==='viewer-ready'){timings.loadMs=now-loadStarted;exportStarted=now}else if(name==='viewer-captured')timings.exportMs=now-exportStarted}});report.browserVersion=version;report.protocolVersion=protocolVersion
 if(pageSubset||screenshot)report.pageFontChecks={normal:[...new Set(checkedText)].length,bold:[...new Set(checkedText)].length,allLoaded:true}
 if(typeof output?.model!=='string'||Buffer.byteLength(output.model)>5*MiB||typeof output.svg!=='string'||Buffer.byteLength(output.svg)>MiB||!/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/.test(output.png?.uri??'')||output.png.uri.length>(technical?512:160)*1024)throw fail('VIEWER_OUTPUT_INVALID')
 const png=Buffer.from(output.png.uri.slice('data:image/png;base64,'.length),'base64'),dim=value=>{if(!/^\d+(?:\.\d+)?(?:px)?$/.test(value??''))throw fail('VIEWER_OUTPUT_INVALID');return Math.ceil(parseFloat(value))}
 const width=output.png.width,height=output.png.height
 if(png.length<24||!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>2048||height>2048||png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height||dim(output.svgWidth)!==width||dim(output.svgHeight)!==height||exportScale(output.bounds.width,output.bounds.height,1)!==1)throw fail('VIEWER_OUTPUT_INVALID')
 report.output={width,height,pngBytes:png.length,pngSHA256:sha(png),rawSVGBytes:Buffer.byteLength(output.svg),rawSVGSHA256:sha(output.svg),modelBytes:Buffer.byteLength(output.model),modelSHA256:sha(output.model)};phase('viewer-captured')
 if(editorSVG){if(typeof output.previousSVG!=='string'||Buffer.byteLength(output.previousSVG)>MiB)throw fail('VIEWER_OUTPUT_INVALID');const previousSHA=sha(output.previousSVG),matchesKnown=previousSHA===(technical?'52d30a8689450ad8b0debb7b79e58462d933044e20563986fba05c405646881f':'bd2fe288a92e3daad865cd7cc124c9e27169829bac2020c2b5a5aca1ff0a25c6');report.output.previousSVG={bytes:Buffer.byteLength(output.previousSVG),sha256:previousSHA,matchesKnown};delete output.previousSVG;report.output.svgPath='fixed vendor editor SVG steps on viewer; not editor equivalence';if(!matchesKnown)throw fail('VIEWER_BASELINE_MISMATCH')}
 if(normalizeView){const evidence=output.viewEvidence,same=(a,b)=>a&&b&&a.scale===b.scale&&a.x===b.x&&a.y===b.y,valid=a=>a&&Number.isFinite(a.scale)&&a.scale>0&&Number.isFinite(a.x)&&Number.isFinite(a.y);if(!valid(evidence?.before)||!valid(evidence?.during)||!valid(evidence?.after)||evidence.during.scale!==1||evidence.before.x!==evidence.during.x||evidence.before.y!==evidence.during.y||!same(evidence.before,evidence.after))throw fail('VIEWER_OUTPUT_INVALID');report.output.viewEvidence=evidence}
 if(blobMode){if(width!==1842||height!==1568||sha(png)!=='8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb'||output.blobEvidence?.created!==1||output.blobEvidence?.revoked!==1||output.blobEvidence?.pending!==0)throw fail('BLOB_BASELINE_MISMATCH');report.blobEvidence=output.blobEvidence}
 if(chunkMode){if(width!==1842||height!==1568||sha(png)!=='8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb'||output.chunkEvidence?.matched!==1||output.chunkEvidence?.restored!==true)throw fail('CHUNK_BASELINE_MISMATCH');report.chunkEvidence=output.chunkEvidence}
 if(typedMode){if(width!==1842||height!==1568||sha(png)!=='8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb'||output.chunkEvidence?.matched!==1||output.chunkEvidence?.restored!==true)throw fail('TYPED_BASELINE_MISMATCH');report.typedEvidence=output.chunkEvidence}
 if(screenshot){if(!ipcMode)report.output.pngDataURI=output.png.uri;report.output.decodedIcons=output.icons;report.output.screenshotNote='fixed component screenshot; not native canvas or editor equivalent'}
 if(technical)report.output.previousViewerComparison={pngSHA256Matches:report.output.pngSHA256==='8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb',rawSVGSHA256Matches:report.output.rawSVGSHA256==='22d7f33ede65e9d4cf48caa9401fc656dfe145062e9c1cef1ca52d80e4fed7de',note:'prior viewer probe; not editor/native OTF baseline'}
 if(abort.signal.aborted||serverFailure)throw abort.signal.reason??serverFailure
 // Browser.close may disconnect before its reply; OS close and the complete
 // isolated namespace check below remain the actual cleanup evidence.
 report.closeCommand='sent';await session.closeBrowser()
 await Promise.race([exited,delay(5000)])
 if(!childClosed||launchError)throw fail('BROWSER_CLEANUP_FAILED')
 if(childExit.code!==0||childExit.signal)throw fail('BROWSER_UNEXPECTED_EXIT')
 await confirmEmptyTree(5000);session.assertSafe();if(serverFailure)throw serverFailure;report.cleanupVerified=true;report.browserExit=childExit;phase('browser-closed')
 server.closeAllConnections();await new Promise(resolve=>server.close(()=>resolve()));server=undefined;await viewerHandle.close();viewerHandle=undefined;await fontHandle.close();fontHandle=undefined;for(const handle of mathHandles)await handle.close();mathHandles.length=0;for(const handle of pageFontHandles)await handle.close();pageFontHandles.length=0;session.assertSafe()
 clearInterval(monitor);await monitorInFlight;if(abort.signal.aborted)throw abort.signal.reason
 if(editorSVGCompare){phase('svg-compare-start');report.stages.svgCompare='running';try{const fixedSHA='c90477bb67273535aae5eccd7b48e516c29cbd14e87eec792aa9321bc27f9da1',baseline=await checkedFixedAsset('/technical-reference.svg',88194,fixedSHA);try{const reference=await readFixedSVGReference(baseline,88194,fixedSHA),{DOMParser}=createRequire(join(compiled,'package.json'))('@xmldom/xmldom');report.output.editorSVGStructuralDiff=compareFixedEditorSVG(reference,output.svg,DOMParser)}finally{await baseline.close()}report.stages.svgCompare='succeeded'}catch(error){report.stages.svgCompare='failed';throw Object.assign(Error('SVG_COMPARE_FAILED'),{code:error?.code==='SVG_REFERENCE_INVALID'?'SVG_REFERENCE_INVALID':'SVG_COMPARE_FAILED'})}phase('svg-compare-finished')}
 if(saveSynthetic){phase('svg-capture-start');report.output.syntheticCapture=await saveFixedSyntheticSVG('/probe-output',output.svg,87639,'06fcad75975c2943d67821db3b9ccb9b631a02c35216ae15551533b0f5932b29');phase('svg-capture-finished')}
 let restored
 if(parentRestore){report.stages.modelRestore='deferred-to-parent';if(Buffer.byteLength(output.model)>MiB)throw fail('CDP_PROBE_OUTPUT_LIMIT')}
 else{report.stages.modelRestore='running';try{restored=await restoreCapturedViewerModel(project,output.model);report.stages.modelRestore='succeeded'}catch(error){report.stages.modelRestore='failed';throw error}
  if(abort.signal.aborted)throw abort.signal.reason
  report.output.nativeXMLBytes=Buffer.byteLength(restored.xml);report.output.nativeXMLSHA256=sha(restored.xml)}
 if(technical&&!ipcMode){
  phase('font-diagnostic-start')
  try{const {svgVisibleCharacters}=await moduleAt('server/rendering/svg-fonts.js'),{DOMParser}=createRequire(join(compiled,'package.json'))('@xmldom/xmldom');report.fontSelectionDiagnostics=await technicalFontDiagnostics(output.svg,DOMParser,svgVisibleCharacters,BROWSER_FONT_MANIFEST,'/work/resources/fonts',abort.signal)}
  catch{if(abort.signal.aborted)throw abort.signal.reason;report.fontSelectionDiagnostics={status:'unavailable'}}
  if(abort.signal.aborted)throw abort.signal.reason
  phase('font-diagnostic-finished')
 }
 if(ipcMode){
  // The owning parent packages the real captured SVG only after this child and
  // every browser descendant have exited. No cross-process proof is sent.
  report.stages.svgFonts='deferred-to-parent'
  if(Buffer.byteLength(output.svg)>MiB||!parentRestore&&Buffer.byteLength(restored.xml)>5*MiB)throw fail('CDP_PROBE_OUTPUT_LIMIT')
  const {DRAWIO_VERSION}=await moduleAt('src/drawing/engine/constants.js');ipcPayload={png,svg:output.svg,...(parentRestore?{model:output.model}:{nativeXML:restored.xml}),width,height,scale:1,runtime:{drawioVersion:DRAWIO_VERSION,browserVersion:runtime.RUNTIME_BROWSER_VERSION,fontFamily:runtime.RUNTIME_FONT_FAMILY,fontSha256:runtime.RUNTIME_FONT_SHA256},timings:{totalMs:performance.now()-started,...timings},warnings:['isolated fixed-sample CDP experiment; not editor-equivalent']}
  phase('raw-render-ready')
 }else{
  report.stages.svgFonts='running';phase('svg-fonts-start')
  try{report.samples.push(await snapshot('before-svg-fonts'))}catch{report.stageSampleError=true}
  let packaged
  try{packaged=await runHeavyWork('svg-fonts',{svg:output.svg,fontFile},{signal:abort.signal,timeoutMs:30000});report.stages.svgFonts='succeeded'}
  catch(error){report.stages.svgFonts='failed';report.stages.svgFontsError=typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)?error.code:'SVG_FONTS_FAILED';throw error}
  finally{report.stages.svgFontsSettled=true}
  if(abort.signal.aborted)throw abort.signal.reason
  report.output.svgBytes=Buffer.byteLength(packaged.svg);report.output.svgSHA256=sha(packaged.svg)
  if(!technical){report.output.matchesPreviousViewer=report.output.pngSHA256==='66724684cd8df55e0a4cb3faa229081d8dbd863e38b53e0d9daafb81e832706a'&&(editorSVG?report.output.previousSVG.matchesKnown:report.output.svgSHA256==='357e5d5fcdd4ff0b65ef4ba08e22502aa2deba1f016fd0c723d91ace0e061fa1')&&report.output.nativeXMLSHA256==='3836e4507723224331de91efe4fad7d22f82211e9528e6b4c1a2276802d97129';if(!report.output.matchesPreviousViewer)throw fail('VIEWER_BASELINE_MISMATCH')}
  if(technical&&editorSVG){report.output.matchesPreviousViewer=report.output.pngSHA256==='8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb'&&report.output.modelSHA256==='50effbb37a80eb6f8d0321216377124527f5ce7809dfb3fd25221b2d986a48f8'&&report.output.nativeXMLSHA256==='7d566d0b6efb6adb72abc5d513c827f6e0b55c6b456deee4c81f549e1a54cb49'&&report.output.previousSVG.matchesKnown;if(!report.output.matchesPreviousViewer)throw fail('VIEWER_BASELINE_MISMATCH');report.output.matchesHistoricalWindowsEditorSVG=report.output.rawSVGSHA256==='c90477bb67273535aae5eccd7b48e516c29cbd14e87eec792aa9321bc27f9da1'}
  phase('font-worker-closed')
 }
 await confirmEmptyTree(5000);report.ok=true
}catch(error){report.error={code:typeof error?.code==='string'?error.code:'PROBE_FAILED'};if(blobMode&&error?.blobDiagnostic)report.blobDiagnostic=error.blobDiagnostic;process.exitCode=1}
finally{
 clearInterval(monitor);await monitorInFlight
 if(profile&&!child){try{await confirmEmptyTree(1000);report.cleanupVerified=true}catch{}}
 if(child&&!report.cleanupVerified){
  // Only issue CDP closure to our own pipe. The watchdog, not this process,
  // owns any forced cleanup if the browser or descendants cannot be verified.
  if(!childClosed)await session?.closeBrowser().catch(()=>{})
  const until=Date.now()+5000;while(!childClosed&&Date.now()<until)await delay(50)
  if(childClosed){try{await confirmEmptyTree(5000);report.cleanupVerified=true;report.browserExit=childExit}catch{}}
 }
 if(session)report.networkRejections=session.rejectionSummary()
 if(blobMode&&session)report.blobCancellationCleanup=session.blobCleanupStatus()
 if(chunkMode&&session)report.chunkCancellationCleanup=session.chunkCleanupStatus()
 if(typedMode&&session)report.typedCancellationCleanup=session.chunkCleanupStatus()
 session?.close();child?.stdio[3]?.destroy();child?.stdio[4]?.destroy();child?.stderr?.destroy()
 if(child&&!childClosed)child.unref()
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(()=>resolve()))}
 const assetCloses=await Promise.allSettled([viewerHandle?.close(),fontHandle?.close(),...mathHandles.map(handle=>handle.close()),...pageFontHandles.map(handle=>handle.close())]);if(assetCloses.some(result=>result.status==='rejected')){report.ok=false;report.cleanupError='ASSET_CLOSE_FAILED';process.exitCode=1}
 if(profile&&report.cleanupVerified){try{if(dirname(resolve(profile))!=='/tmp'||!basename(profile).startsWith('flymind-cdp-probe-')||await realpath(profile)!==profile)throw Error();await rm(profile,{recursive:true,force:true})}catch{report.cleanupVerified=false;report.cleanupError='PROFILE_CLEANUP_FAILED'}}
 if(!report.cleanupVerified&&child){report.ok=false;report.cleanupError??='PROBE_TREE_UNCERTAIN';process.exitCode=1}
 try{report.samples.push(await snapshot('final'));report.finalEvents=await events();if(report.initialEvents&&(report.finalEvents.oom!==report.initialEvents.oom||report.finalEvents.oom_kill!==report.initialEvents.oom_kill)){report.ok=false;report.oomObserved=true;process.exitCode=1}}catch{report.ok=false;report.memoryError=true;process.exitCode=1}
 if(abort.signal.aborted){report.ok=false;report.error??={code:abort.signal.reason?.code??'ABORTED'};process.exitCode=1}
 report.watchdogAbort=watchdogAbort;phase('probe-finished');console.log(JSON.stringify(report))
 if(ipcMode&&process.connected){const evidence={cleanupVerified:report.cleanupVerified,browser:report.browser??null,browserExit:report.browserExit??null,samples:report.samples,stages:report.stages,oomObserved:report.oomObserved===true,...(pageSubset||screenshot?{pageFontSelection:report.pageFontSelection??null,pageFontChecks:report.pageFontChecks??null,exportFontSelection:report.fontSelection??null}:{}),...(screenshot?{screenshotChecks:{decodedIcons:report.output?.decodedIcons??null}}:{})};const message=report.ok&&report.cleanupVerified?{ok:true,value:ipcPayload,evidence}:{ok:false,code:report.error?.code??report.cleanupError??'VIEWER_CHILD_FAILED',evidence};await new Promise(resolve=>process.send(message,()=>resolve()));process.disconnect()}
}
