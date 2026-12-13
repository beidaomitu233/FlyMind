// Fixed-artifact SVG-as-image component diagnostic; not a product render.
// Run only under linux-render-watchdog.py, in its dedicated non-root container.
// Interface: small COMPILED_ROOT RESOURCES_ROOT isolated (provided by watchdog).
// Default: bind the pre-existing synthetic small.optimized.svg read-only at
// /probe-input/small.optimized.svg. Explicit FLYMIND_SVG_PROBE_MODE=full uses
// the fixed small.full.svg read-only at /probe-input/small.full.svg instead.
// Only the pinned synthetic files below are accepted; no user files are used.
// FLYMIND_SVG_DISPLAY_MODE=img (default), iframe, or html-font. iframe is a
// standalone SVG document; html-font tests the exact SVG font CSS in HTML.
// FLYMIND_SVG_IMG_WAIT_MS is 0 (default) or 2000, for img only.
// FLYMIND_SVG_ROUTE_MODE=all (default Playwright context.route), http-only
// (CDP Fetch patterns for HTTP(S)), or observe-only (no request interception;
// dedicated network-none namespace and CSP remain the external boundaries).
// FLYMIND_SVG_FONT_SOURCE=original (default), application-woff2 or http. The
// latter two are fixed-subset/html-font experiments, not product changes.
// FLYMIND_SVG_BINARY_FONT_DIAGNOSTIC=1 explicitly fetches the five local font
// bytes and tries detached FontFace(ArrayBuffer) on the fixed HTML/HTTP case.
// FLYMIND_SVG_FONT_TIMING=after-load inserts the identical fixed CSS after
// navigation and explicitly loads fonts before revealing the synthetic text.
// FLYMIND_SVG_FONT_DISPLAY=block adds font-display:block to only the five
// canonical faces of the fixed subset SVG, in memory, for img/iframe only.
// FLYMIND_SVG_HTML_BUFFERED=1 sends the fixed inline HTML/HTTP sample in one
// bounded response with Content-Length, rather than the default streaming path.
// This does not prove equivalence with product rendering or host/WSL RSS limits.
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {open,readFile,readdir,realpath} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'

const MiB=1024*1024,svgMode=process.env.FLYMIND_SVG_PROBE_MODE??'subset'
if(!['subset','full'].includes(svgMode))throw Error('FLYMIND_SVG_PROBE_MODE must be subset or full')
const displayMode=process.env.FLYMIND_SVG_DISPLAY_MODE??'img',imgWaitValue=process.env.FLYMIND_SVG_IMG_WAIT_MS??'0'
if(!['img','iframe','html-font'].includes(displayMode)||!['0','2000'].includes(imgWaitValue)||displayMode!=='img'&&imgWaitValue!=='0')throw Error('display must be img, iframe or html-font; img wait must be 0 or 2000 and only applies to img')
const imgWaitMs=Number(imgWaitValue)
const routeMode=process.env.FLYMIND_SVG_ROUTE_MODE??'all'
if(!['all','http-only','observe-only'].includes(routeMode))throw Error('FLYMIND_SVG_ROUTE_MODE must be all, http-only or observe-only')
const fontSource=process.env.FLYMIND_SVG_FONT_SOURCE??'original'
if(!['original','application-woff2','http'].includes(fontSource)||fontSource!=='original'&&(displayMode!=='html-font'||svgMode!=='subset'))throw Error('font source experiment requires subset/html-font')
const binaryFontValue=process.env.FLYMIND_SVG_BINARY_FONT_DIAGNOSTIC??'0'
if(!['0','1'].includes(binaryFontValue)||binaryFontValue==='1'&&(displayMode!=='html-font'||svgMode!=='subset'||fontSource!=='http'))throw Error('binary font diagnostic requires subset/html-font/http')
const binaryFontDiagnostic=binaryFontValue==='1'
const fontTiming=process.env.FLYMIND_SVG_FONT_TIMING??'inline'
if(!['inline','after-load'].includes(fontTiming)||fontTiming==='after-load'&&(displayMode!=='html-font'||svgMode!=='subset'||!['http','original'].includes(fontSource)))throw Error('after-load font timing requires subset/html-font with http or original font source')
const fontDisplay=process.env.FLYMIND_SVG_FONT_DISPLAY??'original'
if(!['original','block'].includes(fontDisplay)||fontDisplay==='block'&&(svgMode!=='subset'||!['img','iframe'].includes(displayMode)))throw Error('font-display experiment requires subset/img or subset/iframe')
const htmlBufferedValue=process.env.FLYMIND_SVG_HTML_BUFFERED??'0'
if(!['0','1'].includes(htmlBufferedValue)||htmlBufferedValue==='1'&&(svgMode!=='subset'||displayMode!=='html-font'||fontSource!=='http'||fontTiming!=='inline'))throw Error('buffered HTML experiment requires subset/html-font/http/inline')
const htmlBuffered=htmlBufferedValue==='1'
const inputPath=svgMode==='full'?'/probe-input/small.full.svg':'/probe-input/small.optimized.svg'
const expectedSHA=svgMode==='full'?'833a1ec642cc13d410404dcbb86b6cc522a2af121a4d54bed0e05689db94eb5b':'86751ca753f1611decbe2edf284623d98818cac6e059388fd55cc438d7e0ee92'
const expectedBytes=svgMode==='full'?21922693:675196,expectedWidth=753,expectedHeight=359
const [sample,compiledArgument,resourcesArgument,mode,...extra]=process.argv.slice(2)
if(process.platform!=='linux'||process.getuid()===0||process.ppid!==1||process.env.FLYMIND_DIAG_DEDICATED!=='1'||sample!=='small'||!compiledArgument||!resourcesArgument||mode!=='isolated'||extra.length)throw Error('requires dedicated watchdog: small COMPILED_ROOT RESOURCES_ROOT isolated')
const compiled=resolve(compiledArgument),resources=resolve(resourcesArgument),moduleAt=p=>import(pathToFileURL(join(compiled,'lib',p)).href)
process.env.FLYMIND_RESOURCES_DIR=resources
const root='/sys/fs/cgroup',text=p=>readFile(p,'utf8'),started=performance.now(),samples=[]
const uint=(s,name)=>{s=s.trim();if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s)))throw Error(`${name} must be finite`);return Number(s)}
const phase=name=>{if(process.env.FLYMIND_DIAG_PHASES==='1')console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)}))}
const report={ok:false,kind:'fixed-svg-image-component',svgMode,displayMode,imgWaitMs,routeMode,fontSource,fontTiming,fontDisplay,htmlBuffered,binaryFontDiagnostic,limitations:'not a product render or host/WSL memory bound; iframe and html-font are standalone documents, not SVG images; fontconfig checks only this sample and cannot prove all browser font sources absent; samples non-atomic',samples}
async function snapshot(name){
 const [current,peak,events,stat]=await Promise.all(['memory.current','memory.peak','memory.events','memory.stat'].map(p=>text(join(root,p))))
 const pairs=s=>Object.fromEntries(s.trim().split('\n').map(line=>line.trim().split(/\s+/)).filter(x=>x.length===2&&/^\d+$/.test(x[1])).map(([k,v])=>[k,Number(v)])),memory=pairs(stat),ev=pairs(events)
 if(!['anon','file','shmem'].every(k=>Number.isSafeInteger(memory[k]))||!['oom','oom_kill'].every(k=>Number.isSafeInteger(ev[k])))throw Error('required cgroup counters missing')
 return {phase:name,elapsedMs:Math.round(performance.now()-started),current:uint(current,'memory.current'),peak:uint(peak,'memory.peak'),anon:memory.anon,file:memory.file,shmem:memory.shmem,events:ev,nodeRSS:process.memoryUsage().rss}
}
async function browserEvidence(executable){
 const expected=await realpath(executable),pids=(await text(join(root,'cgroup.procs'))).trim().split(/\s+/).filter(Boolean)
 if(pids.length>256)throw Error('unexpected cgroup process count')
 for(const pid of pids){try{
  const status=await text(`/proc/${pid}/status`),field=key=>new RegExp(`^${key}:\\s*(\\S+)`,'m').exec(status)?.[1]
  if(Number(field('PPid'))!==process.pid||await realpath(`/proc/${pid}/exe`)!==expected)continue
  const argv=(await readFile(`/proc/${pid}/cmdline`)).toString('utf8').split('\0').filter(Boolean)
  if(argv.length<2||argv[0]!==expected||argv.some(arg=>arg.startsWith('--type=')))continue
  const forbidden=['--no-sandbox','--disable-sandbox','--disable-seccomp-filter-sandbox','--disable-namespace-sandbox','--disable-setuid-sandbox','--no-zygote','--single-process']
  if(argv.some(arg=>forbidden.some(flag=>new RegExp(`(?:^|\\s)${flag}(?:=|\\s|$)`).test(arg))))throw Error('forbidden browser sandbox flag')
  if(field('Seccomp')!=='2'||field('NoNewPrivs')!=='1')throw Error('outer seccomp or no-new-privileges absent')
  return {pid:Number(pid),seccomp:field('Seccomp'),noNewPrivs:field('NoNewPrivs'),forbiddenFlags:false,note:'main browser/outer status only, not proof of every sandbox layer'}
 }catch(error){if(error.code!=='ENOENT'&&error.code!=='ESRCH')throw error}}
 throw Error('owned main browser not observed')
}
async function loadFixedSVG(){
 if(await realpath(inputPath)!==inputPath)throw Error('input path must not resolve through a symlink')
 const mounts=(await text('/proc/self/mountinfo')).trim().split('\n').map(line=>line.split(' ')),mount=mounts.find(parts=>parts[4]===inputPath)
 if(!mount||!mount[5].split(',').includes('ro'))throw Error('fixed SVG must be a read-only file bind mount')
 const fd=await open(inputPath,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 try{const info=await fd.stat();if(!info.isFile()||info.size!==expectedBytes)throw Error('fixed SVG size or type mismatch')
  const bytes=await fd.readFile();if(bytes.length!==expectedBytes||createHash('sha256').update(bytes).digest('hex')!==expectedSHA)throw Error('fixed SVG SHA mismatch')
  return bytes
 }finally{await fd.close()}
}
function extractFixedFontCSS(svg){
 const tag=Buffer.from('<style type="text/css" data-runtime-font="canonical">'),endTag=Buffer.from('</style>')
 const start=svg.indexOf(tag);if(start<0||svg.indexOf(tag,start+tag.length)!==-1)throw Error('expected exactly one canonical style')
 const contentStart=start+tag.length,end=svg.indexOf(endTag,contentStart)
 if(end<0||end-contentStart>24*MiB)throw Error('canonical CSS boundary or budget')
 const css=svg.subarray(contentStart,end)
 // This pinned CSS is ASCII font-face data. Reject HTML/XML metacharacters so
 // passing the exact bytes into an HTML style element cannot alter the page.
 for(const byte of css)if(byte!==9&&byte!==10&&(byte<32||byte>126||byte===38||byte===60||byte===62))throw Error('unexpected canonical CSS byte')
 return css
}
function addFixedFontDisplay(svg){
 const css=extractFixedFontCSS(svg),text=css.toString('ascii'),pattern=/@font-face\{/g,matches=[...text.matchAll(pattern)]
 if(matches.length!==5||/\bfont-display\s*:/i.test(text))throw Error('unexpected fixed canonical font rules')
 const changed=Buffer.from(text.replace(pattern,'@font-face{font-display:block;'),'ascii')
 const start=css.byteOffset-svg.byteOffset
 if(start<0||start+css.length>svg.length)throw Error('canonical CSS boundary mismatch')
 const derived=Buffer.concat([svg.subarray(0,start),changed,svg.subarray(start+css.length)])
 return {derived,info:{faces:matches.length,originalCSSBytes:css.length,originalCSSSHA256:createHash('sha256').update(css).digest('hex'),derivedCSSBytes:changed.length,derivedCSSSHA256:createHash('sha256').update(changed).digest('hex'),derivedSVGBytes:derived.length,derivedSVGSHA256:createHash('sha256').update(derived).digest('hex')}}
}
function makeFontSourceExperiment(css,source,manifest){
 if(!manifest||!Array.isArray(manifest.files))throw Error('font manifest missing')
 const pattern=/data:font\/woff2;base64,([A-Za-z0-9+/]+={0,2})/g,original=css.toString('ascii'),matches=[...original.matchAll(pattern)],files=new Map(),seen=new Set(),verified=[]
 if(matches.length!==5)throw Error('fixed sample must have five canonical font URIs')
 for(const [index,match] of matches.entries()){
  const bytes=Buffer.from(match[1],'base64'),sha256=createHash('sha256').update(bytes).digest('hex'),entry=manifest.files.find(file=>file.sha256===sha256&&file.bytes===bytes.length)
  if(!entry||seen.has(sha256)||bytes.length>256*1024||bytes.toString('base64')!==match[1]||bytes.subarray(0,4).toString('ascii')!=='wOF2')throw Error('fixed sample font data did not match manifest')
  seen.add(sha256);verified.push({file:entry.file,bytes:bytes.length,sha256})
  files.set(`/probe-font/${index}.woff2`,bytes)
 }
 let index=0
 const changed=original.replace(pattern,(_match,base64)=>source==='application-woff2'?`data:application/font-woff2;base64,${base64}`:`/probe-font/${index++}.woff2`)
 return {css:Buffer.from(changed,'ascii'),files,verified}
}
async function checkFontconfig(){
 // These are all distinct non-ASCII characters in the fixed, SHA-pinned SVG.
 // One charset query per scalar prevents a font covering just one from being missed.
 const chars=[...new Set('内存隔离核验对中文需求完成通过')],run=promisify(execFile),checked=[]
 for(const char of chars){
  const hex=char.codePointAt(0).toString(16).toUpperCase()
  const {stdout}=await run('fc-list',['--format','%{file}\\n',`:charset=${hex}`],{encoding:'utf8',timeout:5000,maxBuffer:64*1024,env:{...process.env,LC_ALL:'C'}})
  if(stdout.trim())throw Error(`FONTCONFIG_SAMPLE_GLYPH_PRESENT U+${hex}`)
  checked.push(`U+${hex}`)
 }
 return {method:'fc-list --format %{file} per :charset=CODEPOINT',checkedCodepoints:checked,matchingSystemFontFiles:0,note:'fontconfig observation only; does not cover unregistered or browser-internal font sources'}
}
const csp="default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob:; form-action 'none'; base-uri 'self'"
const htmlSample='<div class="title">内存隔离核验</div><div class="node">核对中文需求</div><div class="edge">通过</div><div class="node">完成</div>'
const htmlBaseStyle='<style>html,body{margin:0;background:white}#sample{box-sizing:border-box;width:753px;height:359px;overflow:hidden;background:white;color:#333;font-family:"Noto Sans CJK SC"}.title{font-size:25px;font-weight:bold}.node{font-size:16px;margin-top:36px}.edge{font-size:13px;margin-top:20px}</style>'
// Keep only a short prefix, and never emit a data URI or long encoded token.
const safeMessage=value=>{const s=String(value??'').slice(0,2048),i=s.search(/data\s*:/i);return (i<0?s:s.slice(0,i)+'[data URI redacted]').replace(/[A-Za-z0-9+/_=-]{48,}/g,'[long token redacted]').slice(0,300)}
let server,browser,context,timer,inflight,monitorError,stopReason,observing=false,cdp
const blocked=[],pageErrors=[],failedResources=[],browserConsole=[],cspResponses=[]
const cdpPending=new Set(),cdpStats={paused:0,allowed:0,blocked:0,unexpectedProtocol:0,errors:0}
const observedRequests={total:0,local:0,data:0,blob:0,nonlocal:0,unexpectedProtocol:0}
const fontHttpRequests=new Map(),fontServerResponses=[],fontRequestFailed=[],fontRequestFinished=[],fontBrowserResponses=[]
const htmlResponses=[];let droppedHtmlResponses=0
const fontDiagnosticsDropped={server:0,failed:0,finished:0,response:0}
const boundedFontRecord=(items,key,value)=>{if(items.length<32)items.push(value);else fontDiagnosticsDropped[key]++}
const stop=reason=>{stopReason??=reason},check=()=>{if(stopReason)throw stopReason;if(monitorError)throw monitorError}
process.on('SIGTERM',()=>{phase('cancel-requested');stop(Error('watchdog cancellation'))})
try{
 if((await text('/proc/self/cgroup')).trim()!=='0::/'||!(await text(join(root,'cgroup.procs'))).trim().split(/\s+/).includes(String(process.pid)))throw Error('private cgroup required')
 const limit=uint(await text(join(root,'memory.max')),'memory.max'),swap=uint(await text(join(root,'memory.swap.max')),'memory.swap.max'),interfaces=await readdir('/sys/class/net')
 if(limit>704*MiB||swap!==0||interfaces.length!==1||interfaces[0]!=='lo')throw Error('requires <=704 MiB, no swap, loopback-only network')
 report.cgroup={limit,swap};samples.push(await snapshot('start'))
 let svg=await loadFixedSVG();check();report.input={bytes:svg.length,sha256:expectedSHA,readOnlyFileMount:true}
 if(fontDisplay==='block'){const experiment=addFixedFontDisplay(svg);svg=experiment.derived;report.fontDisplayExperiment=experiment.info}
 let htmlFontCSS=displayMode==='html-font'?extractFixedFontCSS(svg):undefined
 if(htmlFontCSS)report.htmlFontCSS={originalBytes:htmlFontCSS.length,originalSHA256:createHash('sha256').update(htmlFontCSS).digest('hex'),note:'CSS content omitted; source experiment changes only font URL prefix/source'}
 phase('fontconfig-check');report.fontconfig=await checkFontconfig();check()
 const [{resolveRuntimeAssets,checkRuntimeAssets},{availableHeavyMemory},{RUNTIME_BROWSER_VERSION,RUNTIME_FONT_FAMILY}]=await Promise.all([moduleAt('server/rendering/assets.js'),moduleAt('server/heavy-work/resources.js'),moduleAt('src/drawing/engine/runtime-assets.js')])
 const assets=resolveRuntimeAssets();await checkRuntimeAssets(assets);check()
 let experimentFontFiles=new Map(),experimentVerified=[]
 if(fontSource!=='original'){
  const {BROWSER_FONT_MANIFEST}=await moduleAt('src/drawing/engine/browser-font-manifest.js')
  const experiment=makeFontSourceExperiment(htmlFontCSS,fontSource,BROWSER_FONT_MANIFEST)
  htmlFontCSS=experiment.css;experimentFontFiles=experiment.files;experimentVerified=experiment.verified;report.experimentFonts=experiment.verified
 }
 if(htmlFontCSS){report.htmlFontCSS.servedBytes=htmlFontCSS.length;report.htmlFontCSS.servedSHA256=createHash('sha256').update(htmlFontCSS).digest('hex')}
 const require=createRequire(join(compiled,'package.json')),{chromium}=require('playwright-core')
 server=createServer((req,res)=>{
  res.setHeader('Content-Security-Policy',csp);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store')
  if(req.method!=='GET'){res.writeHead(405).end();return}
  if(fontTiming==='after-load'&&req.url==='/probe-style.css'){res.setHeader('Content-Type','text/css; charset=utf-8');res.setHeader('Content-Length',htmlFontCSS.length);res.end(htmlFontCSS);return}
  if(fontSource==='http'&&experimentFontFiles.has(req.url)){
   const bytes=experimentFontFiles.get(req.url);fontHttpRequests.set(req.url,(fontHttpRequests.get(req.url)??0)+1)
   const row={path:req.url,bodyBytesQueued:0,expectedBodyBytes:bytes.length,finish:false,close:false,closedBeforeFinish:null,requestAborted:false}
   boundedFontRecord(fontServerResponses,'server',row)
   req.once('aborted',()=>{row.requestAborted=true})
   res.once('finish',()=>{row.finish=true;row.finishMs=Math.round(performance.now()-started)})
   res.once('close',()=>{row.close=true;row.closedBeforeFinish=!res.writableFinished;row.closeMs=Math.round(performance.now()-started)})
   res.once('error',error=>{row.error=safeMessage(error?.message??error)})
   res.setHeader('Content-Type','font/woff2');res.setHeader('Content-Length',bytes.length)
   res.end(bytes);row.bodyBytesQueued=bytes.length;return
  }
  if(req.url==='/offline.svg'){res.setHeader('Content-Type','image/svg+xml');res.setHeader('Content-Length',svg.length);res.end(svg);return}
  if(req.url==='/probe'){
   res.setHeader('Content-Type','text/html; charset=utf-8')
   if(displayMode==='html-font'){
    if(fontTiming==='after-load'){res.end('<!doctype html><meta charset="utf-8">'+htmlBaseStyle+'<main id="sample"></main>');return}
    const prefix='<!doctype html><meta charset="utf-8"><style type="text/css" data-runtime-font="canonical">',suffix='</style>'+htmlBaseStyle+'<main id="sample">'+htmlSample+'</main>'
    if(svgMode==='subset'&&fontSource==='http'){
     const head=Buffer.from(prefix,'utf8'),tail=Buffer.from(suffix,'utf8'),total=head.length+htmlFontCSS.length+tail.length
     if(total>2*MiB){res.writeHead(500).end();return}
     const row={mode:htmlBuffered?'buffered':'streaming',bytes:total,sha256:createHash('sha256').update(head).update(htmlFontCSS).update(tail).digest('hex'),contentLength:htmlBuffered?total:null,bodyBytesQueued:0,finish:false,close:false,closedBeforeFinish:null,requestAborted:false}
     if(htmlResponses.length<8)htmlResponses.push(row);else droppedHtmlResponses++
     req.once('aborted',()=>{row.requestAborted=true})
     res.once('finish',()=>{row.finish=true;row.finishMs=Math.round(performance.now()-started)})
     res.once('close',()=>{row.close=true;row.closedBeforeFinish=!res.writableFinished;row.closeMs=Math.round(performance.now()-started)})
     res.once('error',error=>{row.error=safeMessage(error?.message??error)})
     if(htmlBuffered){res.setHeader('Content-Length',total);res.end(Buffer.concat([head,htmlFontCSS,tail],total));row.bodyBytesQueued=total;return}
     res.write(prefix);row.bodyBytesQueued+=head.length
     res.write(htmlFontCSS);row.bodyBytesQueued+=htmlFontCSS.length
     res.end(suffix);row.bodyBytesQueued+=tail.length;return
    }
    res.write(prefix)
    res.write(htmlFontCSS)
    res.end(suffix);return
   }
   const element=displayMode==='img'?'<img id="sample" src="/offline.svg" alt="">':'<iframe id="sample" src="/offline.svg" width="753" height="359" title="fixed SVG" style="display:block;border:0;width:753px;height:359px"></iframe>'
   res.end('<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:white}img{display:block}</style>'+element);return
  }
  res.writeHead(404).end()
 })
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes)});const origin=`http://127.0.0.1:${server.address().port}`
 const available=await availableHeavyMemory();report.prelaunchAvailable=available
 if(available<512*MiB)throw Error('RENDER_MEMORY_LOW: original 512 MiB browser admission')
 check();phase('browser-start');samples.push(await snapshot('before-browser'))
 timer=setInterval(()=>{if(observing)return;observing=true;inflight=(async()=>{const [memory,free]=await Promise.all([snapshot('periodic'),availableHeavyMemory()]);if(samples.length<300)samples.push(memory);if(free<128*MiB)stop(Error('RENDER_MEMORY_PRESSURE: original 128 MiB reserve'))})().catch(error=>{monitorError??=error}).finally(()=>{observing=false})},200)
 browser=await chromium.launch({executablePath:assets.browserExecutable,headless:true,chromiumSandbox:true,args:['--disable-background-networking','--disable-component-update']});check()
 if(browser.version()!==RUNTIME_BROWSER_VERSION)throw Error('BROWSER_VERSION_MISMATCH')
 report.browser=await browserEvidence(assets.browserExecutable);check()
 context=await browser.newContext({viewport:{width:1800,height:1200},serviceWorkers:'block'});check()
 const page=await context.newPage()
 if(routeMode==='all'){
  await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||url.startsWith('data:')||url.startsWith('blob:'))return route.continue();if(blocked.length<16)blocked.push(url.slice(0,256));return route.abort()})
 }else if(routeMode==='http-only'){
  // Playwright context.route enables CDP Fetch with '*' even if its JS URL
  // matcher is HTTP-only. Use explicit CDP patterns so data:/blob: are not
  // intercepted; the dedicated network-none namespace and CSP remain active.
  cdp=await context.newCDPSession(page)
  cdp.on('Fetch.requestPaused',event=>{
   cdpStats.paused++
   const work=(async()=>{
    let parsed;try{parsed=new URL(event.request.url)}catch{}
    const http=parsed&&(parsed.protocol==='http:'||parsed.protocol==='https:')
    if(!http){cdpStats.unexpectedProtocol++;await cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});throw Error('unexpected non-HTTP CDP pause')}
    if(parsed.origin===origin){cdpStats.allowed++;await cdp.send('Fetch.continueRequest',{requestId:event.requestId})}
    else{cdpStats.blocked++;if(blocked.length<16)blocked.push(safeMessage(event.request.url));await cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'})}
   })().catch(error=>{cdpStats.errors++;stop(Error('HTTP interception failed: '+safeMessage(error?.message??error)))})
   cdpPending.add(work);void work.finally(()=>cdpPending.delete(work))
  })
  await cdp.send('Fetch.enable',{patterns:[{urlPattern:'http://*',requestStage:'Request'},{urlPattern:'https://*',requestStage:'Request'}]});check()
 }else{
  // This is an observation, not an active network block. The watchdog's
  // fresh network-none namespace and fixed CSP remain independent controls.
  page.on('request',request=>{
   const url=request.url();observedRequests.total++
   if(url.startsWith('data:')){observedRequests.data++;return}
   if(url.startsWith('blob:')){observedRequests.blob++;return}
   let parsed;try{parsed=new URL(url)}catch{}
   if(parsed&&(parsed.protocol==='http:'||parsed.protocol==='https:')){
    if(parsed.origin===origin){observedRequests.local++;return}
    observedRequests.nonlocal++
   }else observedRequests.unexpectedProtocol++
   if(blocked.length<16)blocked.push('observed unexpected request: '+safeMessage(url))
   stop(Error('observe-only encountered a nonlocal or unexpected request'))
  })
 }
 page.on('pageerror',error=>{if(pageErrors.length<16)pageErrors.push(safeMessage(error.message))})
 page.on('console',message=>{if(browserConsole.length<20)browserConsole.push({type:message.type(),message:safeMessage(message.text())})})
 const localFontPath=url=>{if(!url.startsWith(origin+'/probe-font/'))return;try{const path=new URL(url).pathname;return experimentFontFiles.has(path)?path:undefined}catch{return}}
 page.on('requestfailed',request=>{const path=localFontPath(request.url());if(path)boundedFontRecord(fontRequestFailed,'failed',{path,resourceType:request.resourceType(),errorText:safeMessage(request.failure()?.errorText??'unavailable'),elapsedMs:Math.round(performance.now()-started)})})
 page.on('requestfinished',request=>{const path=localFontPath(request.url());if(path)boundedFontRecord(fontRequestFinished,'finished',{path,resourceType:request.resourceType(),elapsedMs:Math.round(performance.now()-started)})})
 page.on('response',response=>{
  const url=response.url()
  if((url===origin+'/probe'||url===origin+'/offline.svg'||url===origin+'/probe-style.css')&&cspResponses.length<4)cspResponses.push({path:new URL(url).pathname,status:response.status(),policy:response.headers()['content-security-policy']??null})
  const path=localFontPath(url);if(path){const headers=response.headers();boundedFontRecord(fontBrowserResponses,'response',{path,status:response.status(),contentLength:headers['content-length']??null,contentType:headers['content-type']??null,elapsedMs:Math.round(performance.now()-started)})}
  if(response.status()>=400&&failedResources.length<16)failedResources.push({status:response.status(),url:safeMessage(url)})
 })
 phase(displayMode==='img'?'svg-image-load':displayMode==='iframe'?'svg-iframe-load':'html-font-load');samples.push(await snapshot('before-image'));check()
 await page.goto(origin+'/probe',{waitUntil:'load',timeout:30000});check()
 if(fontTiming==='after-load'){
  phase('font-after-load');samples.push(await snapshot('before-after-load-fonts'));check()
  report.fontTimingExperiment=await page.evaluate(async ({expectedBytes,expectedSHA256,family,sample})=>{
   if(!crypto.subtle||document.querySelector('style[data-runtime-font="canonical"]'))throw Error('expected no canonical style before timing experiment')
   const safe=value=>{const s=String(value??'').slice(0,2048),i=s.search(/data\s*:/i);return (i<0?s:s.slice(0,i)+'[data URI redacted]').replace(/[A-Za-z0-9+/_=-]{48,}/g,'[long token redacted]').slice(0,300)}
   const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
   const response=await fetch('/probe-style.css',{cache:'no-store',mode:'same-origin'})
   if(!response.ok||response.headers.get('content-length')!==String(expectedBytes)||expectedBytes>2*1024*1024)throw Error('unexpected timing CSS response')
   const bytes=await response.arrayBuffer(),receivedSHA256=await hash(bytes)
   if(bytes.byteLength!==expectedBytes||receivedSHA256!==expectedSHA256)throw Error('timing CSS received bytes mismatch')
   const style=document.createElement('style');style.setAttribute('type','text/css');style.setAttribute('data-runtime-font','canonical')
   style.textContent=new TextDecoder('utf-8',{fatal:true}).decode(bytes);document.head.appendChild(style)
   const inserted=new TextEncoder().encode(style.textContent??''),insertedSHA256=await hash(inserted)
   if(inserted.length!==expectedBytes||insertedSHA256!==expectedSHA256)throw Error('timing CSS inserted bytes mismatch')
   const fonts=document.fonts
   const states=()=>{if(fonts.size>32)throw Error('timing font face diagnostic budget');return [...fonts].map(face=>({family:safe(face.family).slice(0,100),status:face.status,weight:safe(face.weight).slice(0,40)}))}
   const initialFaces=states(),loads=[]
   const load=async (weight,text)=>{const spec=`${weight} ${weight==='bold'?25:16}px "${family}"`,row={weight,text}
    try{const faces=await fonts.load(spec,text);row.faceCount=faces.length;row.statuses=faces.map(face=>face.status)}catch(error){row.error={name:safe(error?.name??'Error').slice(0,80),message:safe(error?.message??error)}}
    loads.push(row)
   }
   await load('normal','中文流程');await fonts.ready
   const afterFirstLoad=states(),sampleText='内存隔离核验核对中文需求完成通过中文流程核对中文需求完成通过'
   for(const weight of ['normal','bold'])for(const char of new Set(sampleText))await load(weight,char)
   const finalFaces=states(),target=document.getElementById('sample')
   if(!target||target.childNodes.length)throw Error('synthetic text appeared before timing experiment')
   target.innerHTML=sample
   return {css:{bytes:inserted.length,receivedSHA256,insertedSHA256,matchesServer:true},initialFaces,afterFirstLoad,finalFaces,loads,note:'CSS inserted after navigation; preloads and vendor scripts are not installed'}
  },{expectedBytes:report.htmlFontCSS.servedBytes,expectedSHA256:report.htmlFontCSS.servedSHA256,family:RUNTIME_FONT_FAMILY,sample:htmlSample});check()
 }
 let size
 if(displayMode==='img'){
  size=await page.locator('#sample').evaluate(async img=>{await img.decode();const r=img.getBoundingClientRect();return {naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,width:r.width,height:r.height}});check()
  if(size.naturalWidth!==expectedWidth||size.naturalHeight!==expectedHeight)throw Error('unexpected SVG natural dimensions')
 }else if(displayMode==='iframe'){
  size=await page.locator('#sample').evaluate(async frame=>{
   const doc=frame.contentDocument,svg=doc?.documentElement
   if(!doc||doc.location.origin!==location.origin||doc.location.pathname!=='/offline.svg'||svg?.localName!=='svg'||svg.namespaceURI!=='http://www.w3.org/2000/svg')throw Error('expected same-origin standalone SVG document')
   svg.getBoundingClientRect() // Trigger layout before waiting for document fonts.
   const fonts=doc.fonts;let fontStatus='unavailable',fontFaces=[]
   if(fonts){
    await fonts.ready;fontStatus=fonts.status;if(fonts.size>32)throw Error('iframe font face diagnostic budget')
    // Sanitize within the frame before anything crosses the browser protocol.
    const safe=value=>{const s=String(value??'').slice(0,2048),i=s.search(/data\s*:/i);return (i<0?s:s.slice(0,i)+'[data URI redacted]').replace(/[A-Za-z0-9+/_=-]{48,}/g,'[long token redacted]').slice(0,300)}
    for(const face of fonts){let failure
     try{await face.load()}catch(error){failure={name:safe(error?.name??'Error').slice(0,80),message:safe(error?.message??error)}}
     fontFaces.push({family:safe(face.family).slice(0,100),status:face.status,weight:safe(face.weight).slice(0,40),...(failure?{loadError:failure}:{})})
    }
   }
   const r=frame.getBoundingClientRect();return {width:r.width,height:r.height,svgWidth:svg.getAttribute('width'),svgHeight:svg.getAttribute('height'),fontStatus,fontFaces}
  });check()
  if(!['753','753px'].includes(size.svgWidth)||!['359','359px'].includes(size.svgHeight))throw Error('unexpected standalone SVG dimensions')
  report.iframe={fontStatus:size.fontStatus,fontFaces:size.fontFaces}
 }else{
  size=await page.locator('#sample').evaluate(async element=>{
   if(element.localName!=='main'||location.pathname!=='/probe')throw Error('expected synthetic HTML sample')
   const r=element.getBoundingClientRect(),fonts=document.fonts
   if(fonts.size>32)throw Error('HTML font face diagnostic budget')
   const safe=value=>{const s=String(value??'').slice(0,2048),i=s.search(/data\s*:/i);return (i<0?s:s.slice(0,i)+'[data URI redacted]').replace(/[A-Za-z0-9+/_=-]{48,}/g,'[long token redacted]').slice(0,300)}
   const initialFaces=[...fonts].map(face=>({family:safe(face.family).slice(0,100),status:face.status,weight:safe(face.weight).slice(0,40)}))
   await fonts.ready
   if(fonts.size>32)throw Error('HTML font face diagnostic budget')
   const fontFaces=[]
   for(const face of fonts){let failure
    try{await face.load()}catch(error){failure={name:safe(error?.name??'Error').slice(0,80),message:safe(error?.message??error)}}
    fontFaces.push({family:safe(face.family).slice(0,100),status:face.status,weight:safe(face.weight).slice(0,40),...(failure?{loadError:failure}:{})})
   }
   return {width:r.width,height:r.height,fontStatus:fonts.status,initialFaces,fontFaces}
  });check()
  report.htmlFont={fontStatus:size.fontStatus,initialFaces:size.initialFaces,fontFaces:size.fontFaces}
  if(binaryFontDiagnostic){
   phase('binary-font-diagnostic');samples.push(await snapshot('before-binary-fonts'));check()
   report.binaryFonts=await page.evaluate(async ({expected,cssBytes,cssSHA256})=>{
    if(!crypto.subtle||!Array.isArray(expected)||expected.length!==5)throw Error('binary diagnostic prerequisites missing')
    const safe=value=>{const s=String(value??'').slice(0,2048),i=s.search(/data\s*:/i);return (i<0?s:s.slice(0,i)+'[data URI redacted]').replace(/[A-Za-z0-9+/_=-]{48,}/g,'[long token redacted]').slice(0,300)}
    const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
    const styles=[...document.querySelectorAll('style[data-runtime-font="canonical"]')]
    if(styles.length!==1)throw Error('canonical HTML style count mismatch')
    const text=styles[0].textContent??'';if(text.length>2*1024*1024)throw Error('HTML CSS diagnostic budget')
    const encoded=new TextEncoder().encode(text),styleSHA256=await hash(encoded)
    const style={bytes:encoded.length,sha256:styleSHA256,matchesSent:encoded.length===cssBytes&&styleSHA256===cssSHA256}
    const fonts=[]
    for(const [index,item] of expected.entries()){
     if(!Number.isSafeInteger(item.bytes)||item.bytes<1||item.bytes>256*1024||!/^[0-9a-f]{64}$/.test(item.sha256))throw Error('font diagnostic manifest budget')
     const row={path:`/probe-font/${index}.woff2`,file:item.file,expectedBytes:item.bytes,expectedSHA256:item.sha256}
     try{
      const response=await fetch(row.path,{cache:'no-store',mode:'same-origin'})
      row.httpStatus=response.status;row.contentLength=response.headers.get('content-length')
      if(!response.ok||row.contentLength!==String(item.bytes))throw Error('unexpected font response metadata')
      const bytes=await response.arrayBuffer();if(bytes.byteLength>256*1024)throw Error('font binary diagnostic budget')
      row.bytes=bytes.byteLength;row.sha256=await hash(bytes);row.matchesExpected=row.bytes===item.bytes&&row.sha256===item.sha256
      try{const font=new FontFace(`FlyMindProbeBinary${index}`,bytes);await font.load();row.binaryFont={status:font.status,loaded:font.status==='loaded'}}
      catch(error){row.binaryFont={loaded:false,error:{name:safe(error?.name??'Error').slice(0,80),message:safe(error?.message??error)}}}
     }catch(error){row.fetchError={name:safe(error?.name??'Error').slice(0,80),message:safe(error?.message??error)}}
     fonts.push(row)
    }
    return {style,fonts,allBytesMatch:fonts.every(font=>font.matchesExpected===true),allBinaryFontsLoaded:fonts.every(font=>font.binaryFont?.loaded===true),note:'FontFace instances use isolated temporary families and are not added to the document'}
   },{expected:experimentVerified,cssBytes:report.htmlFontCSS.servedBytes,cssSHA256:report.htmlFontCSS.servedSHA256});check()
  }
 }
 if(size.width!==expectedWidth||size.height!==expectedHeight||size.width*size.height>1024*1024)throw Error('unexpected SVG display dimensions')
 if(routeMode==='http-only'&&(cdpStats.allowed<(displayMode==='html-font'?1:2)||cdpStats.unexpectedProtocol||cdpStats.errors))throw Error('HTTP-only interception was not confirmed')
 if(routeMode==='observe-only'&&(observedRequests.local<1||observedRequests.nonlocal||observedRequests.unexpectedProtocol))throw Error('passive request observation failed')
 report.csp={expected:csp,responses:cspResponses}
 if(!(fontTiming==='after-load'?['/probe','/probe-style.css']:displayMode==='html-font'?['/probe']:['/probe','/offline.svg']).every(path=>cspResponses.some(response=>response.path===path&&response.status===200&&response.policy===csp)))throw Error('expected CSP response missing or changed')
 if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
 if(imgWaitMs){phase('image-wait');const deadline=performance.now()+imgWaitMs;while(performance.now()<deadline){check();await new Promise(resolve=>setTimeout(resolve,Math.min(100,Math.max(1,deadline-performance.now()))))}check();samples.push(await snapshot('after-image-wait'));check()}
 phase('image-screenshot');samples.push(await snapshot('before-screenshot'));check()
 const png=await page.locator('#sample').screenshot({type:'png',scale:'css',animations:'disabled',timeout:10000});check()
 if(png.length<24||png.length>384*1024||!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||png.readUInt32BE(16)!==expectedWidth||png.readUInt32BE(20)!==expectedHeight)throw Error('invalid PNG or output budget')
 if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
 samples.push(await snapshot('rendered'));phase('render-finished')
 report.output={width:expectedWidth,height:expectedHeight,pngBytes:png.length,pngSHA256:createHash('sha256').update(png).digest('hex'),pngDataURI:'data:image/png;base64,'+png.toString('base64'),validation:'PNG signature/IHDR only; visual text coverage and pixel comparison not established'}
 report.ok=true
}catch(error){phase('probe-error');report.error={name:safeMessage(error?.name??'Error').slice(0,80),message:safeMessage(error?.message??error)};process.exitCode=1}
finally{
 phase('cleanup-start');clearInterval(timer);await inflight
 try{await context?.close();await browser?.close()}catch(error){report.cleanupError=String(error?.message??error).slice(0,500);report.ok=false;process.exitCode=1}
 await Promise.allSettled([...cdpPending]);if(routeMode==='http-only')report.httpInterception={...cdpStats,patterns:['http://*','https://*'],note:'page CDP session; network-none and CSP remain independent outer controls'}
 if(routeMode==='observe-only')report.requestObservation={...observedRequests,note:'passive Playwright page events may omit data URLs or other browser-internal requests; not a network firewall'}
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
 if(blocked.length||pageErrors.length||failedResources.length){report.resourceErrors={blocked,pageErrors,failedResources};report.ok=false;process.exitCode=1}
 report.browserConsole=browserConsole;report.csp??={expected:csp,responses:cspResponses}
 if(svgMode==='subset'&&displayMode==='html-font'&&fontSource==='http'&&fontTiming==='inline')report.htmlHTTP={responses:htmlResponses,dropped:droppedHtmlResponses,note:'SHA is over body bytes; finish means submitted to the underlying system, not verified received by Chromium'}
 if(fontSource==='http')report.fontHTTP={served:[...fontHttpRequests].map(([path,count])=>({path,count})),contentType:'font/woff2',serverResponses:fontServerResponses,browserResponses:fontBrowserResponses,requestFailed:fontRequestFailed,requestFinished:fontRequestFinished,dropped:fontDiagnosticsDropped,note:'bodyBytesQueued is submitted to Node; finish only means written to the underlying system, not verified received by Chromium'}
 try{report.finalMemory=await snapshot('final');if(samples[0]&&(report.finalMemory.events.oom!==samples[0].events.oom||report.finalMemory.events.oom_kill!==samples[0].events.oom_kill))throw Error('cgroup OOM event observed')}catch(error){report.memoryError=String(error?.message??error).slice(0,500);report.ok=false;process.exitCode=1}
 if(stopReason||monitorError){report.stopReason=String((stopReason??monitorError)?.message??'monitor error').slice(0,500);report.ok=false;process.exitCode=1}
 phase('cleanup-finished');console.log(JSON.stringify(report))
}
