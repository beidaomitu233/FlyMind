// Dedicated namespace, fixed technical fixture, no Playwright. This driver is
// only injected into the isolated MCP probe; it is not a product renderer.
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {createReadStream} from 'node:fs'
import {mkdtemp,readFile,readdir,realpath,rm,lstat} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {checkedFixedAsset} from './cdp-viewer-assets.mjs'
import {buildSampleSubsetCSS,technicalSampleText,viewerCSP,viewerHTML} from './cdp-viewer-page.mjs'
import {classifyRejectedViewerURL,fixedViewerPath,fixedMathSupplies} from './cdp-viewer-client.mjs'
import {createFixedViewerSession} from './cdp-viewer-session.mjs'

const MiB=1024*1024,root='/sys/fs/cgroup',fail=code=>Object.assign(Error(code),{code})
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),text=async path=>(await readFile(path,'utf8')).trim()
const sha=data=>createHash('sha256').update(data).digest('hex')
const executable='/work/resources/browsers/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell'
async function processIds(path){const value=await text(path),ids=value?value.split(/\s+/).map(Number):[];if(ids.length>128||ids.some(id=>!Number.isSafeInteger(id)||id<1))throw fail('PROBE_PROCESS_LIMIT');return ids.sort((a,b)=>a-b)}
async function confirmEmptyTree(){const expected=[1,process.pid].sort((a,b)=>a-b),until=Date.now()+5000
 do{const members=await processIds(join(root,'cgroup.procs')),procs=(await readdir('/proc')).filter(x=>/^\d+$/.test(x)).map(Number).sort((a,b)=>a-b)
  if([members,procs].every(items=>items.length===2&&items.every((value,index)=>value===expected[index])))return
  await delay(50)
 }while(Date.now()<until);throw fail('VIEWER_CLEANUP_UNCERTAIN')
}
async function browserEvidence(pid){
 if(await realpath(`/proc/${pid}/exe`)!==executable)throw fail('BROWSER_IDENTITY_FAILED')
 const status=await text(`/proc/${pid}/status`),field=name=>new RegExp(`^${name}:\\s*(\\S+)`,'m').exec(status)?.[1],args=(await readFile(`/proc/${pid}/cmdline`)).toString('utf8').split('\0').filter(Boolean)
 const forbidden=['--no-sandbox','--disable-sandbox','--disable-seccomp-filter-sandbox','--disable-namespace-sandbox','--disable-setuid-sandbox','--no-zygote','--single-process']
 if(Number(field('PPid'))!==process.pid||args[0]!==executable||args.some(value=>value.startsWith('--type='))||args.some(value=>forbidden.some(flag=>new RegExp(`(?:^|\\s)${flag}(?:=|\\s|$)`).test(value)))||!args.includes('--remote-debugging-pipe')||field('Seccomp')!=='2'||field('NoNewPrivs')!=='1')throw fail('BROWSER_SANDBOX_FAILED')
 return {mainBrowserVerified:true,seccomp:2,noNewPrivs:1,note:'outer main process evidence, not every sandbox layer'}
}
export function createInProcessTechnicalDriver({runtime,manifest,technicalContent,createDecoder,availableMemory,exportScale,drawioVersion,onEvidence=()=>{}}){
 if(typeof availableMemory!=='function'||typeof createDecoder!=='function'||typeof exportScale!=='function')throw fail('CDP_PROBE_CONFIG')
 return {create(){
  const handles=[];let server,child,session,profile,monitor,inflight,sampling=false,childClose,childClosed=false,childExit,spawnError,serverFailure,closed=false,taskSignal,renderCompleted=false
  const note=value=>{try{onEvidence(value)}catch{}}
  async function render(project,signal,cancel){
   taskSignal=signal
   const check=()=>signal.throwIfAborted(),started=performance.now(),timings={browserStartMs:0,loadMs:0,exportMs:0};let loadStarted,exportStarted
   check();if(await text('/proc/self/cgroup')!=='0::/'||(await readdir('/sys/class/net')).join(',')!=='lo')throw fail('ISOLATION_REQUIRED')
   const max=Number(await text(join(root,'memory.max'))),swap=Number(await text(join(root,'memory.swap.max')));if(!Number.isSafeInteger(max)||max>704*MiB||swap!==0)throw fail('ISOLATION_REQUIRED')
   const mounts=(await text('/proc/self/mountinfo')).split('\n');for(const path of ['/work/lib','/work/resources/browsers','/work/resources/drawio','/work/resources/fonts']){const mount=mounts.find(line=>line.split(' ')[4]===path);if(!mount||!mount.split(' ')[5].split(',').includes('ro')||await realpath(path)!==path)throw fail('FIXED_SUPPLY_REQUIRED')}
   if(await realpath(executable)!==executable||!(await lstat(executable)).isFile()||runtime.RUNTIME_BROWSER_VERSION!=='151.0.7922.34')throw fail('FIXED_SUPPLY_REQUIRED')
   await confirmEmptyTree();check()
   const viewer=await checkedFixedAsset('/work/resources/drawio/vendor/js/viewer-static.min.js',4234529,'41f8360963bb485db74517ae7ca8ca01e563b587607a82238f901750b14e26d0',{signal});handles.push(viewer);check()
   const font=await checkedFixedAsset('/work/resources/fonts/NotoSansCJKsc-Regular.otf',16437364,runtime.RUNTIME_FONT_SHA256,{signal});handles.push(font);check()
   const checkedText=technicalSampleText(technicalContent);if([...checkedText].length!==182)throw fail('CDP_PROBE_FIXTURE_MISMATCH')
   const pageCSS=runtime.runtimeFontCSS([runtime.RUNTIME_FONT_FAMILY]),exportCSS=await buildSampleSubsetCSS(manifest,'/work/resources/fonts',runtime.RUNTIME_FONT_FAMILY,checkedText,true,{cooperative:true,signal});check()
   const assets=new Map([['/drawio/js/viewer-static.min.js',{handle:viewer,size:4234529,type:'application/javascript'}],['/runtime-assets/fonts/NotoSansCJKsc-Regular.otf?v='+runtime.RUNTIME_FONT_SHA256,{handle:font,size:16437364,type:'font/otf'}]])
   for(const file of fixedMathSupplies){check();const handle=await checkedFixedAsset('/work/resources/drawio/vendor'+file.path.slice('/drawio'.length),file.bytes,file.sha256,{signal});handles.push(handle);assets.set(file.path,{handle,size:file.bytes,type:'application/javascript'})}
   let origin;server=createServer((req,res)=>{
    if(req.method!=='GET'){serverFailure=fail('VIEWER_RESOURCE_ERROR');cancel(serverFailure);res.writeHead(405).end();return}
    res.setHeader('Content-Security-Policy',viewerCSP);res.setHeader('X-Content-Type-Options','nosniff')
    if(req.url===fixedViewerPath){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':Buffer.byteLength(viewerHTML)});res.end(viewerHTML);return}
    const asset=assets.get(req.url);if(!asset){note({rejected:classifyRejectedViewerURL('HTTP.request',typeof req.url==='string'?origin+req.url:undefined,origin)});serverFailure=fail('VIEWER_RESOURCE_ERROR');cancel(serverFailure);res.writeHead(404).end();return}
    res.writeHead(200,{'Content-Type':asset.type,'Content-Length':asset.size});const stream=createReadStream(null,{fd:asset.handle.fd,autoClose:false,start:0,end:asset.size-1});stream.once('error',()=>{serverFailure=fail('VIEWER_RESOURCE_ERROR');cancel(serverFailure);res.destroy()});stream.pipe(res)
   })
   await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes)});origin='http://127.0.0.1:'+server.address().port;check()
   profile=await mkdtemp('/tmp/flymind-cdp-probe-');check();const available=await availableMemory();check();note({stage:'before-browser-admission',available})
   if(!Number.isFinite(available)||available<512*MiB)throw fail('RENDER_MEMORY_LOW')
   monitor=setInterval(()=>{if(sampling||signal.aborted)return;sampling=true;let timer
    inflight=Promise.race([availableMemory(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('sample timeout')),500)})]).then(value=>{if(!Number.isFinite(value)||value<0)throw Error('invalid sample');if(value<128*MiB)cancel(fail('RENDER_MEMORY_PRESSURE'))}).catch(()=>cancel(fail('RENDER_MEMORY_CHECK_FAILED'))).finally(()=>{clearTimeout(timer);sampling=false})
   },100);monitor.unref()
   const browserStarted=performance.now();child=spawn(executable,['--headless','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-default-apps','--disable-extensions','--no-first-run','--no-default-browser-check','--force-color-profile=srgb',`--user-data-dir=${profile}`,'--remote-debugging-pipe','--no-startup-window'],{shell:false,stdio:['ignore','ignore','pipe','pipe','pipe']})
   childClose=new Promise(resolve=>{child.once('error',error=>{spawnError=error});child.once('close',(code,signal)=>{childClosed=true;childExit={code,signal};resolve()})});child.stderr.on('data',()=>{})
   session=createFixedViewerSession({readable:child.stdio[4],writable:child.stdio[3],createDecoder,origin,fontSHA:runtime.RUNTIME_FONT_SHA256,signal,abort:cancel,technical:true})
   const {output,version}=await session.run({xml:project.rendering.engine.xml,pageCSS,exportCSS,family:runtime.RUNTIME_FONT_FAMILY,text:checkedText,verifyBrowser:async()=>note({browser:await browserEvidence(child.pid)}),onPhase:name=>{const now=performance.now();if(name==='browser-ready'){timings.browserStartMs=now-browserStarted;loadStarted=now}else if(name==='viewer-ready'){timings.loadMs=now-loadStarted;exportStarted=now}else if(name==='viewer-captured')timings.exportMs=now-exportStarted;note({stage:name})}});check()
   if(typeof output?.model!=='string'||Buffer.byteLength(output.model)>MiB||typeof output.svg!=='string'||Buffer.byteLength(output.svg)>MiB||!/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/.test(output.png?.uri??'')||output.png.uri.length>512*1024)throw fail('VIEWER_OUTPUT_INVALID')
   const png=Buffer.from(output.png.uri.slice('data:image/png;base64,'.length),'base64'),width=output.png.width,height=output.png.height,dimension=value=>{if(!/^\d+(?:\.\d+)?(?:px)?$/.test(value??''))throw fail('VIEWER_OUTPUT_INVALID');return Math.ceil(parseFloat(value))}
   if(png.length<24||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||width!==1842||height!==1568||png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height||dimension(output.svgWidth)!==width||dimension(output.svgHeight)!==height||exportScale(output.bounds.width,output.bounds.height,1)!==1||sha(png)!=='8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb')throw fail('VIEWER_OUTPUT_INVALID')
   if(serverFailure)throw serverFailure;session.assertSafe()
   renderCompleted=true;return {model:output.model,svg:output.svg,png,width,height,scale:1,runtime:{drawioVersion,browserVersion:version,fontFamily:runtime.RUNTIME_FONT_FAMILY,fontSha256:runtime.RUNTIME_FONT_SHA256},timings:{totalMs:performance.now()-started,...timings},warnings:['isolated fixed-sample CDP experiment; not editor-equivalent']}
  }
  async function close(){
   if(closed)return;closed=true;clearInterval(monitor);await inflight;let failure,treeConfirmed=!child
   try{if(child){if(!childClosed)await session?.closeBrowser().catch(()=>{});await Promise.race([childClose,delay(5000)]);if(!childClosed)throw fail('VIEWER_CLEANUP_UNCERTAIN');await confirmEmptyTree();treeConfirmed=true;if(renderCompleted&&(spawnError||childExit?.code!==0||childExit?.signal))throw fail('BROWSER_UNEXPECTED_EXIT');if(!taskSignal?.aborted)session?.assertSafe()}}catch(error){failure??=error}
   try{session?.close();child?.stdio[3]?.destroy();child?.stdio[4]?.destroy();child?.stderr?.destroy()}catch(error){failure??=error}
   try{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}}catch(error){failure??=error}
   const results=await Promise.allSettled(handles.map(handle=>handle.close()));if(results.some(result=>result.status==='rejected'))failure??=fail('VIEWER_CLEANUP_UNCERTAIN')
   try{if(profile&&treeConfirmed){if(dirname(resolve(profile))!=='/tmp'||!basename(profile).startsWith('flymind-cdp-probe-')||await realpath(profile)!==profile)throw fail('VIEWER_CLEANUP_UNCERTAIN');await rm(profile,{recursive:true,force:true})}}catch(error){failure??=error}
   if(failure)throw failure
  }
  return {render,close}
 }}
}
