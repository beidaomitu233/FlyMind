// Isolated component experiment, NOT the product renderer or an equivalence test.
// Run only under linux-render-watchdog.py in a fresh, non-root, loopback-only
// container, with memory.max <= 704 MiB and memory.swap.max = 0. The watchdog
// owns the process tree, watermark cancellation and final cleanup verification.
// Interface matches the existing watchdog: small COMPILED_ROOT RESOURCES_ROOT isolated.
// FLYMIND_VIEWER_PNG_MODE=native (default) or screenshot (experimental).
// FLYMIND_VIEWER_SAMPLE=static (default), product-small or product-technical.
// FLYMIND_VIEWER_TECHNICAL_FULL=1 enables a full-size technical screenshot.
// FLYMIND_VIEWER_ROUNDTRIP=1 captures the viewer model for an isolated
// post-browser comparison; it never substitutes input XML for a saved model.
// FLYMIND_VIEWER_ROUNDTRIP_ONLY=1 is restricted to one fixed sample-{kind}.
// FLYMIND_VIEWER_DOM_DIAGNOSTIC=1 is restricted to the fixed flowchart restore.
// FLYMIND_VIEWER_FONT_MODE=otf (default), sample-subsets, or the fixed
// product-small/native otf-page-subset-export or otf-page-full-woff2-export;
// technical-subset-export is only the full-size fixed technical sample.
// FLYMIND_VIEWER_TECHNICAL_NATIVE_ONLY=1 saves a bounded native PNG data URI
// without a same-process OTF screenshot, for a separate offline comparison.
// FLYMIND_VIEWER_REPEAT_NATIVE=1 repeats fixed product-small/native/subsets at
// nominal 0, 1, 3 seconds, sequentially on the same Editor (actual times logged).
// Subsets cover only the literal fixed sample and probe font-check strings;
// this experiment is not suitable for arbitrary user XML or production use.
// product-small compiles the exact fixed renderer-memory.mjs sample in a
// bounded child, waits for its exit, then sends only its generated XML to viewer.
// Screenshot captures this fixed synthetic SVG in the page; it is not equivalent
// to the product's native canvas PNG export, including fonts and rasterization.
// No workspace, external data, persistent image file, or production route is used.
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {open,readFile,readdir,realpath} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {fork} from 'node:child_process'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'

const MiB=1024*1024
const [sample,compiledArgument,resourcesArgument,mode,...extra]=process.argv.slice(2)
if(process.platform!=='linux'||process.getuid()===0||process.ppid!==1||process.env.FLYMIND_DIAG_DEDICATED!=='1'||sample!=='small'||!compiledArgument||!resourcesArgument||mode!=='isolated'||extra.length)throw Error('requires watchdog: small COMPILED_ROOT RESOURCES_ROOT isolated')
const pngMode=process.env.FLYMIND_VIEWER_PNG_MODE??'native'
if(!['native','screenshot'].includes(pngMode))throw Error('FLYMIND_VIEWER_PNG_MODE must be native or screenshot')
const viewerSample=process.env.FLYMIND_VIEWER_SAMPLE??'static'
const manualSample=viewerSample==='sample-manual-flowchart',sampleKinds=['flowchart','swimlane','mindmap','architecture','dataflow'],sampleKind=manualSample?'flowchart':viewerSample.startsWith('sample-')?viewerSample.slice(7):undefined,isFixedSample=sampleKinds.includes(sampleKind)
if(!['static','product-small','product-technical'].includes(viewerSample)&&!isFixedSample)throw Error('invalid fixed viewer sample')
const fontMode=process.env.FLYMIND_VIEWER_FONT_MODE??'otf'
const technicalSubset=fontMode==='technical-subset-export'
const temporaryExportFont=['otf-page-subset-export','otf-page-full-woff2-export','technical-subset-export'].includes(fontMode)
if(!['otf','sample-subsets','otf-page-subset-export','otf-page-full-woff2-export','technical-subset-export'].includes(fontMode)||fontMode!=='otf'&&!technicalSubset&&viewerSample!=='product-small'||temporaryExportFont&&pngMode!=='native'||technicalSubset&&viewerSample!=='product-technical')throw Error('invalid sample, font or PNG mode combination')
if(viewerSample==='product-technical'&&!technicalSubset&&(fontMode!=='otf'||pngMode!=='screenshot'))throw Error('technical sample requires OTF screenshot or fixed subset export')
const technicalFullValue=process.env.FLYMIND_VIEWER_TECHNICAL_FULL??'0'
if(!['0','1'].includes(technicalFullValue)||technicalFullValue==='1'&&viewerSample!=='product-technical')throw Error('full scale requires technical screenshot')
const technicalFull=technicalFullValue==='1'
const roundtripValue=process.env.FLYMIND_VIEWER_ROUNDTRIP??'0'
if(!['0','1'].includes(roundtripValue)||roundtripValue==='1'&&viewerSample!=='product-technical'&&!isFixedSample)throw Error('roundtrip probe requires a fixed sample')
const roundtrip=roundtripValue==='1'
const roundtripOnlyValue=process.env.FLYMIND_VIEWER_ROUNDTRIP_ONLY??'0'
if(!['0','1'].includes(roundtripOnlyValue)||roundtripOnlyValue==='1'&&(!isFixedSample||!roundtrip||fontMode!=='otf')||isFixedSample&&roundtripOnlyValue!=='1')throw Error('model-only roundtrip requires an enumerated fixed sample and OTF')
const roundtripOnly=roundtripOnlyValue==='1'
const restoreCheckValue=process.env.FLYMIND_VIEWER_RESTORE_CHECK??'0'
if(!['0','1'].includes(restoreCheckValue)||restoreCheckValue==='1'&&!roundtripOnly)throw Error('restore check requires the fixed sample roundtrip')
const restoreCheck=restoreCheckValue==='1'
const domDiagnosticValue=process.env.FLYMIND_VIEWER_DOM_DIAGNOSTIC??'0'
if(!['0','1'].includes(domDiagnosticValue)||domDiagnosticValue==='1'&&(!restoreCheck||!roundtripOnly||viewerSample!=='sample-flowchart'))throw Error('DOM diagnostic requires the fixed flowchart restore check')
const domDiagnostic=domDiagnosticValue==='1'
if(technicalSubset&&!technicalFull)throw Error('technical subset export requires full scale')
const technicalNativeOnlyValue=process.env.FLYMIND_VIEWER_TECHNICAL_NATIVE_ONLY??'0'
if(!['0','1'].includes(technicalNativeOnlyValue)||technicalNativeOnlyValue==='1'&&!technicalSubset)throw Error('native-only requires the fixed technical subset export')
const technicalNativeOnly=technicalNativeOnlyValue==='1'
const repeatNativeValue=process.env.FLYMIND_VIEWER_REPEAT_NATIVE??'0'
if(!['0','1'].includes(repeatNativeValue)||repeatNativeValue==='1'&&(viewerSample!=='product-small'||pngMode!=='native'||fontMode!=='sample-subsets'))throw Error('repeat requires product-small/native/sample-subsets')
const repeatNative=repeatNativeValue==='1'
if(temporaryExportFont&&repeatNative)throw Error('temporary export font is limited to one native export')
const compiled=resolve(compiledArgument),resources=resolve(resourcesArgument),moduleAt=p=>import(pathToFileURL(join(compiled,'lib',p)).href)
process.env.FLYMIND_RESOURCES_DIR=resources
const text=p=>readFile(p,'utf8')
const number=(s,name)=>{s=s.trim();if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s)))throw Error(`${name} must be finite`);return Number(s)}
const root='/sys/fs/cgroup',started=performance.now(),samples=[]
const report={ok:false,kind:'viewer-static-component',sample:viewerSample==='static'?'fixed-synthetic-two-nodes':`renderer-memory-${viewerSample}`,pngMode,fontMode,repeatNative,technicalNativeOnly,roundtripOnly,scale:viewerSample==='product-technical'&&!technicalFull?0.5:1,limitations:'not the product renderer; screenshot differs from native PNG export; sample-subsets covers fixed probe text only; no equivalence, offline SVG packaging, or host/WSL memory guarantee; samples are non-atomic',samples}
// All display labels/title from renderer-memory.mjs's fixed small sample and
// both strings used by this probe's font readiness checks. No user input.
const sampleFontText='内存隔离核验核对中文需求完成通过中文流程核对中文需求完成通过'
// Diagnostic only: never alters either DOM or authorizes an application path.
// Paths are element indices; all text and nonnumeric attribute values are hashes.
function diagnoseRestoreDOM(source,captured){
 const maxNodes=4096,maxDifferences=128,maxOperations=20000,maxDigestBytes=8*MiB,issues=[];let visits=0,total=0,operations=0,digestBytes=0,truncated=false
 const tags=new Set(['root','mxCell','UserObject','object','mxGeometry','mxPoint','mxRectangle','Array'])
 const modelNames=new Set(['arrows','background','connect','fmAdapter','fmDocumentId','fmKind','fmProfile','fmProfileVersion','fold','grid','gridSize','guides','math','page','pageScale','shadow','tooltips'])
 const flags=new Set(['arrows','connect','fold','grid','guides','math','page','shadow','tooltips']),numeric=new Set(['x','y','width','height','relative','gridSize','pageScale'])
 const name=value=>typeof value==='string'&&/^[a-zA-Z_][a-zA-Z0-9_.:-]{0,63}$/.test(value)?value:'[unsupported-name]'
 const summary=(key,value)=>{if(value===undefined)return null;const text=String(value);if(numeric.has(key)&&text.length<=24&&/^-?(?:\d+)(?:\.\d+)?$/.test(text)&&Number.isFinite(Number(text)))return {numeric:text};const bytes=Buffer.byteLength(text);if(digestBytes+bytes>maxDigestBytes){truncated=true;return {bytes,digestOmitted:true}}digestBytes+=bytes;return {bytes,sha256:createHash('sha256').update(text).digest('hex')}}
 const add=issue=>{total++;if(issues.length<maxDifferences)issues.push(issue);else truncated=true}
 const charge=()=>{if(operations>=maxOperations){truncated=true;return false}operations++;return true}
 const envelope=(element,path,allowed)=>{if(element.namespaceURI||element.prefix)add({path,kind:'unsupported-envelope-namespace'});for(let i=0;i<element.attributes.length&&charge();i++){const a=element.attributes.item(i);if(!allowed.has(a.name)||a.namespaceURI||a.prefix||a.value.length>4096)add({path,kind:'unsupported-envelope-attribute',attribute:name(a.name),value:summary(a.name,a.value)})}for(let i=0;i<element.childNodes.length&&charge();i++){const c=element.childNodes.item(i);if(c.nodeType!==1&&(c.nodeType!==3||c.nodeValue?.trim()))add({path,kind:'unsupported-envelope-child',nodeType:c.nodeType,text:summary('text',c.nodeValue??'')})}}
 envelope(source.file,'/file',new Set(['host','modified','agent','etag','version','type','compressed','pages','fmAdapter']))
 envelope(source.diagram,'/file/diagram',new Set(['id','name']))
 envelope(source.model,'/file/diagram/model',modelNames);envelope(captured.model,'/captured-model',modelNames)
 const modelValue=(key,value)=>{if(!modelNames.has(key)||value.length>256)return false;if(flags.has(key))return value==='0'||value==='1';if(key==='background')return /^(?:none|#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8})$/i.test(value);if(key==='gridSize'||key==='pageScale'){const n=Number(value);return /^(?:\d+)(?:\.\d+)?$/.test(value)&&Number.isFinite(n)&&n>0&&n<=10000}return /^[a-zA-Z0-9_.:-]{1,128}$/.test(value)}
 const modelAttrs=element=>{const map=new Map();for(let i=0;i<element.attributes.length&&charge();i++){const a=element.attributes.item(i);map.set(a.name,a.value);if(!modelValue(a.name,a.value)||a.namespaceURI||a.prefix)add({path:'model',kind:'unsupported-model-attribute',attribute:name(a.name),value:summary(a.name,a.value)})}return map}
 const leftModel=modelAttrs(source.model),rightModel=modelAttrs(captured.model)
 for(const key of new Set([...leftModel.keys(),...rightModel.keys()])){const before=leftModel.get(key),after=rightModel.get(key);if(before!==after)add({path:'model',kind:after===undefined?'source-only-model-attribute':before===undefined?'captured-only-model-attribute':'changed-model-attribute',attribute:name(key),before:summary(key,before),after:summary(key,after)})}
 const elements=(parent,path,side)=>{const found=[];for(let i=0;i<parent.childNodes.length&&charge();i++){const child=parent.childNodes.item(i);if(child.nodeType===1)found.push(child);else if(child.nodeType!==3||child.nodeValue?.trim())add({path,side,kind:'unsupported-child-node',nodeType:child.nodeType,text:summary('text',child.nodeValue??'')})}return found}
 const stack=[{left:source.root,right:captured.root,path:'/root'}]
 while(stack.length){
  if(++visits>maxNodes||operations>=maxOperations){truncated=true;break}
  const {left,right,path}=stack.pop(),leftTag=name(left.nodeName),rightTag=name(right.nodeName)
  if(left.nodeName!==right.nodeName||!tags.has(left.nodeName)||left.namespaceURI||right.namespaceURI||left.prefix||right.prefix)add({path,kind:'element-type-or-namespace',sourceTag:leftTag,capturedTag:rightTag})
  const attrs=element=>{const map=new Map();for(let i=0;i<element.attributes.length&&charge();i++){const a=element.attributes.item(i);map.set(a.name,a);if(a.namespaceURI||a.prefix||/^on/i.test(a.name)||['href','src','xlink:href','link','poster'].includes(a.name.toLowerCase()))add({path,kind:'unsupported-cell-attribute',attribute:name(a.name)})}return map}
  const a=attrs(left),b=attrs(right)
  for(const key of new Set([...a.keys(),...b.keys()])){const x=a.get(key)?.value,y=b.get(key)?.value
   if(x!==y)add({path,kind:x===undefined?'captured-only-attribute':y===undefined?'source-only-attribute':'changed-attribute',attribute:name(key),before:summary(key,x),after:summary(key,y)})
   if(['mxGeometry','mxPoint','mxRectangle'].includes(left.nodeName)&&['x','y','width','height','relative'].includes(key)&&x!==undefined){const n=Number(x);if(!x.trim()||!Number.isFinite(n)||Math.abs(n)>50000||(['width','height'].includes(key)&&n<0)||key==='relative'&&n!==0&&n!==1)add({path,kind:'invalid-source-geometry',attribute:name(key),value:summary(key,x)})}
  }
  const l=elements(left,path,'source'),r=elements(right,path,'captured');if(l.length!==r.length)add({path,kind:'element-child-count',sourceCount:l.length,capturedCount:r.length})
  for(let i=Math.min(l.length,r.length)-1;i>=0;i--)stack.push({left:l[i],right:r[i],path:(path+'/'+i).slice(0,1024)})
 }
 return {visitedNodes:Math.min(visits,maxNodes),maxNodes,operations,maxOperations,digestBytes,maxDigestBytes,totalDifferences:total,maxDifferences,truncated,issues,limitations:'structural diagnostic only; source-only model attributes may be restorable; no permission or rendering conclusion'}
}
function sampleSubsetFonts(manifest,family,fontText){
 if(!manifest||!Array.isArray(manifest.files)||!manifest.files.length||typeof family!=='string')throw Error('invalid browser font manifest')
 const wanted=[...new Set([...fontText].map(c=>c.codePointAt(0)))],matches=new Map(wanted.map(cp=>[cp,[]])),selected=[]
 for(const file of manifest.files){
  if(!/^FlyMindCJKWeb-[A-Za-z0-9-]+\.woff2$/.test(file.file)||!/^\d+$/.test(String(file.bytes))||!Number.isSafeInteger(file.bytes)||file.bytes<1||!/^[0-9a-f]{64}$/.test(file.sha256)||typeof file.unicodeRange!=='string')throw Error('invalid browser font entry')
  let hit=false
  for(const piece of file.unicodeRange.split(',')){
   const match=/^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/.exec(piece)
   if(!match)throw Error('unsupported font unicode range')
   const first=parseInt(match[1],16),last=match[2]?parseInt(match[2],16):first
   if(first>last||last>0x10ffff||first<=0xdfff&&last>=0xd800)throw Error('invalid font unicode range')
   for(const cp of wanted)if(cp>=first&&cp<=last){matches.get(cp).push(file.file);hit=true}
  }
  if(hit)selected.push(file)
 }
 if([...matches.values()].some(files=>files.length!==1))throw Error('fixed sample glyph missing or ambiguous in font manifest')
 const css=selected.map(file=>`@font-face{font-family:"${family}";src:url("/runtime-assets/fonts/web/${file.file}?v=${file.sha256}") format("woff2");font-style:normal;font-weight:400;font-display:block;unicode-range:${file.unicodeRange};}`).join('\n')
 return {css,files:selected.map(file=>({file:file.file,bytes:file.bytes,sha256:file.sha256})),expected:selected.map(file=>({file:file.file,bytes:file.bytes,sha256:file.sha256,unicodeRange:file.unicodeRange})),allowed:new Set(selected.map(file=>`/runtime-assets/fonts/web/${file.file}`))}
}
async function makeSubsetDataCSS(fontRoot,files,family,technical=false){
 if(technical?files.length<1||files.length>32:files.length!==5)throw Error('unexpected fixed sample subsets')
 const rules=[]
 for(const file of files){
  if(!/^FlyMindCJKWeb-[A-Za-z0-9-]+\.woff2$/.test(file.file)||file.bytes>256*1024)throw Error('invalid fixed subset')
  const fd=await open(join(fontRoot,'web',file.file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{const stat=await fd.stat();if(!stat.isFile()||stat.size!==file.bytes)throw Error('subset size mismatch')
   const bytes=await fd.readFile();if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('subset SHA mismatch')
   rules.push(`@font-face{font-family:"${family}";src:url("data:application/font-woff2;charset=utf-8;base64,${bytes.toString('base64')}") format("woff2");font-style:normal;font-weight:400;font-display:block;unicode-range:${file.unicodeRange};}`)
  }finally{await fd.close()}
 }
 const css=rules.join('\n');if(Buffer.byteLength(css)>(technical?8:2)*MiB)throw Error('subset CSS budget')
 return css
}
async function makeFullFontDataCSS(family){
 const path='/probe-input/NotoSansCJKsc-full.woff2',expectedBytes=13402348,sha256='1c3991f4b46c54a73adb930978a28777f8a56f09fb275a85ffd8eb6dad46045d'
 const mount=(await text('/proc/self/mountinfo')).trim().split('\n').find(line=>line.split(' ')[4]===path)
 if(!mount||!mount.split(' ')[5].split(',').includes('ro')||await realpath(path)!==path)throw Error('full font must be a read-only fixed bind mount')
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 try{const stat=await fd.stat();if(!stat.isFile()||stat.size!==expectedBytes)throw Error('full WOFF2 size mismatch')
  const bytes=await fd.readFile();if(bytes.length!==expectedBytes||createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('full WOFF2 SHA mismatch')
  const css=`@font-face{font-family:"${family}";src:url("data:application/font-woff2;charset=utf-8;base64,${bytes.toString('base64')}") format("woff2");font-style:normal;font-weight:400;font-display:block;}`
  return {css,bytes:expectedBytes,sha256,cssBytes:Buffer.byteLength(css),cssSHA256:createHash('sha256').update(css).digest('hex')}
 }finally{await fd.close()}
}
const phase=name=>{if(process.env.FLYMIND_DIAG_PHASES==='1')console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)}))}
async function snapshot(name){
 const [current,peak,events,stat]=await Promise.all(['memory.current','memory.peak','memory.events','memory.stat'].map(p=>text(join(root,p))))
 const pairs=s=>Object.fromEntries(s.trim().split('\n').map(line=>line.trim().split(/\s+/)).filter(x=>x.length===2&&/^\d+$/.test(x[1])).map(([k,v])=>[k,Number(v)]))
 const memory=pairs(stat),ev=pairs(events)
 if(!['anon','file','shmem'].every(k=>Number.isSafeInteger(memory[k]))||!['oom','oom_kill'].every(k=>Number.isSafeInteger(ev[k])))throw Error('required memory counters missing')
 return {phase:name,elapsedMs:Math.round(performance.now()-started),current:number(current,'memory.current'),peak:number(peak,'memory.peak'),anon:memory.anon,file:memory.file,shmem:memory.shmem,events:ev,nodeRSS:process.memoryUsage().rss}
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
  return {pid:Number(pid),seccomp:field('Seccomp'),noNewPrivs:field('NoNewPrivs'),forbiddenFlags:false,note:'main browser command and outer status only; not proof of every sandbox layer'}
 }catch(error){if(error.code!=='ENOENT'&&error.code!=='ESRCH')throw error}}
 throw Error('owned main browser not observed')
}
let xml='<mxGraphModel dx="0" dy="0" grid="0" guides="0" tooltips="0" connect="0" arrows="0" fold="0" page="0" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="核对中文需求" vertex="1" parent="1" style="rounded=1;whiteSpace=wrap;html=0;fontFamily=Noto Sans CJK SC;fontSize=16;fillColor=#eef0ff;strokeColor=#596fea;"><mxGeometry x="40" y="40" width="200" height="64" as="geometry"/></mxCell><mxCell id="b" value="完成" vertex="1" parent="1" style="ellipse;whiteSpace=wrap;html=0;fontFamily=Noto Sans CJK SC;fontSize=16;fillColor=#eef0ff;strokeColor=#596fea;"><mxGeometry x="320" y="40" width="100" height="56" as="geometry"/></mxCell></root></mxGraphModel>'
const csp="default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob:; form-action 'none'; base-uri 'self'"
// All vendor defaults must be overridden before viewer-static executes.
const html=`<!doctype html><meta charset="utf-8"><div id="graph" style="width:1800px;height:1200px;pointer-events:none"></div><script>window.DRAWIO_BASE_URL='/drawio';window.PROXY_URL='/blocked-proxy';window.STYLE_PATH='/drawio/styles';window.SHAPES_PATH='/drawio/shapes';window.STENCIL_PATH='/drawio/stencils';window.DRAW_MATH_URL='/drawio/math4/es5';window.GRAPH_IMAGE_PATH='/drawio/img';window.mxImageBasePath='/drawio/mxgraph/images';window.mxBasePath='/drawio/mxgraph/';</script><script src="/drawio/js/viewer-static.min.js"></script>`
let server,browser,context,timer,inflight,monitorError,stopReason,observing=false,compileChild,capturedXML,reconciledXML,expectedContentHash,manualEvidence,inputProject
const blocked=[],pageErrors=[],failedResources=[]
const stop=reason=>{stopReason??=reason;if(compileChild)compileChild.kill('SIGKILL')}
const check=()=>{if(stopReason)throw stopReason;if(monitorError)throw monitorError}
process.on('SIGTERM',()=>{phase('cancel-requested');stop(Error('watchdog cancellation'))})
async function compileProductSample(availableHeavyMemory,childRSS){
 const free=await availableHeavyMemory();check()
 if(free<384*MiB)throw Error('HEAVY_WORK_MEMORY_LOW: original compile admission')
 phase('compile-start');samples.push(await snapshot('before-compile'));check()
 const child=fork(fileURLToPath(new URL('./linux-viewer-compile-child.mjs',import.meta.url)),[compiled,resources,viewerSample],{execArgv:['--max-old-space-size=256'],serialization:'advanced',silent:true})
 compileChild=child;child.stdout?.resume();child.stderr?.resume()
 return await new Promise((resolve,reject)=>{
  let payload,error,closed=false,measuring=false
  const fail=reason=>{error??=reason;if(!closed)child.kill('SIGKILL')}
  const deadline=setTimeout(()=>fail(Error('compile worker timeout')),30000)
  const monitor=setInterval(()=>{if(measuring||closed||!child.pid)return;measuring=true
   void Promise.all([availableHeavyMemory(),childRSS(child.pid)]).then(([available,rss])=>{if(closed)return;if(available<128*MiB)fail(Error('HEAVY_WORK_MEMORY_PRESSURE'));else if(rss!==undefined&&rss>256*MiB)fail(Error('HEAVY_WORK_MEMORY_LIMIT'))}).catch(fail).finally(()=>{measuring=false})
  },100)
  child.on('message',value=>{if(payload!==undefined)return fail(Error('multiple compile replies'));if(typeof value!=='string'||Buffer.byteLength(value)>8*MiB)return fail(Error('invalid compile reply'));payload=value})
  child.once('error',fail)
  child.once('close',(code,signal)=>{closed=true;clearTimeout(deadline);clearInterval(monitor);if(compileChild===child)compileChild=undefined
   if(error||stopReason)return reject(error??stopReason)
   if(code!==0||signal||payload===undefined)return reject(Error('compile worker exited without reply'))
   try{const value=JSON.parse(payload);if(!value?.ok)throw Error(value?.error||'compile failed');if(typeof value.xml!=='string'||Buffer.byteLength(value.xml)>5*MiB||isFixedSample&&!/^[a-f0-9]{64}$/.test(value.contentHash))throw Error('invalid generated XML or content hash');if(manualSample&&(!value.manualEvidence||!['signatureChanged','businessHashUnchanged','metadataUnchanged','nodeGeometryChanged','nodeStyleChanged','edgeWaypointsChanged','freeTextAdded'].every(key=>value.manualEvidence[key]===true)))throw Error('manual fixture evidence missing');if(restoreCheck&&(!value.project||value.project.rendering?.engine?.xml!==value.xml))throw Error('fixed project missing or inconsistent');inputProject=value.project;expectedContentHash=value.contentHash;manualEvidence=value.manualEvidence;resolve(value.xml)}catch(e){reject(e)}
  })
 })
}
try{
 if((await text('/proc/self/cgroup')).trim()!=='0::/'||!(await text(join(root,'cgroup.procs'))).trim().split(/\s+/).includes(String(process.pid)))throw Error('private cgroup required')
 const limit=number(await text(join(root,'memory.max')),'memory.max'),swap=number(await text(join(root,'memory.swap.max')),'memory.swap.max')
 const interfaces=await readdir('/sys/class/net')
 if(limit>704*MiB||swap!==0||interfaces.length!==1||interfaces[0]!=='lo')throw Error('requires <=704 MiB, no swap, loopback-only network')
 report.cgroup={limit,swap};samples.push(await snapshot('start'))
 const [{resolveRuntimeAssets,checkRuntimeAssets,runtimeAssetsRouter},{availableHeavyMemory,childRSS},{runtimeFontCSS,RUNTIME_FONT_FAMILY,RUNTIME_BROWSER_VERSION}]=await Promise.all([moduleAt('server/rendering/assets.js'),moduleAt('server/heavy-work/resources.js'),moduleAt('src/drawing/engine/runtime-assets.js')])
 if(viewerSample!=='static'){xml=await compileProductSample(availableHeavyMemory,childRSS);check();phase('compile-finished');samples.push(await snapshot('compile-child-closed'));check()}
 report.input={xmlBytes:Buffer.byteLength(xml),xmlSHA256:createHash('sha256').update(xml).digest('hex')}
 const assets=resolveRuntimeAssets();await checkRuntimeAssets(assets);check()
 let fontCss=runtimeFontCSS([RUNTIME_FONT_FAMILY]),allowedSubsetFonts,expectedSubsetFonts,exportSubsetCSS,fontText=sampleFontText
 if(technicalSubset){
  const {technicalReferenceContent}=await moduleAt('src/drawing/core/technical-sample.js')
  const content=technicalReferenceContent('memory-technical'),strings=[]
  const visit=value=>{if(typeof value==='string')strings.push(value);else if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')Object.values(value).forEach(visit)}
  visit(content)
  fontText=[...new Set([...strings.join(''),...sampleFontText,...Array.from({length:95},(_,i)=>String.fromCharCode(i+32))].filter(c=>c.codePointAt(0)>=32))].join('')
  report.fontSelection={source:'all string fields of fixed technicalReferenceContent plus probe strings and printable ASCII',characters:[...fontText].length,note:'fixed sample only; not safe for arbitrary XML or user content'}
 }
 if(fontMode==='sample-subsets'||fontMode==='otf-page-subset-export'||technicalSubset){
  const {BROWSER_FONT_MANIFEST}=await moduleAt('src/drawing/engine/browser-font-manifest.js')
  const selected=sampleSubsetFonts(BROWSER_FONT_MANIFEST,RUNTIME_FONT_FAMILY,fontText)
  allowedSubsetFonts=selected.allowed;expectedSubsetFonts=selected.expected;report.fontSubsets=selected.files
  if(fontMode==='sample-subsets')fontCss=selected.css
  else{exportSubsetCSS=await makeSubsetDataCSS(assets.fontRoot,selected.expected,RUNTIME_FONT_FAMILY,technicalSubset);report.exportSubsetCSS={bytes:Buffer.byteLength(exportSubsetCSS),sha256:createHash('sha256').update(exportSubsetCSS).digest('hex')}}
 }
 const require=createRequire(join(compiled,'package.json')),express=require('express'),{chromium}=require('playwright-core')
 const app=express();app.get('/viewer-probe',(_req,res)=>res.set('Content-Security-Policy',csp).type('html').send(html));app.use(runtimeAssetsRouter(assets));server=createServer(app)
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes)})
 const origin=`http://127.0.0.1:${server.address().port}`
 const available=await availableHeavyMemory();report.prelaunchAvailable=available
 if(available<512*MiB)throw Error('RENDER_MEMORY_LOW: original 512 MiB browser admission')
 check();phase('browser-start');samples.push(await snapshot('before-browser'))
 timer=setInterval(()=>{if(observing)return;observing=true;inflight=(async()=>{const [memory,free]=await Promise.all([snapshot('periodic'),availableHeavyMemory()]);if(samples.length<300)samples.push(memory);if(free<128*MiB)stop(Error('RENDER_MEMORY_PRESSURE: original 128 MiB emergency reserve'))})().catch(error=>{monitorError??=error}).finally(()=>{observing=false})},200)
 browser=await chromium.launch({executablePath:assets.browserExecutable,headless:true,chromiumSandbox:true,args:['--disable-background-networking','--disable-component-update']});check()
 if(browser.version()!==RUNTIME_BROWSER_VERSION)throw Error('BROWSER_VERSION_MISMATCH')
 report.browser=await browserEvidence(assets.browserExecutable);check()
 context=await browser.newContext({viewport:technicalFull?{width:2000,height:1700}:{width:1800,height:1200},serviceWorkers:'block'});check()
 await context.route('**/*',route=>{const url=route.request().url();if(fontMode==='sample-subsets'&&url.startsWith(origin+'/runtime-assets/fonts/')){const path=new URL(url).pathname;if(!allowedSubsetFonts.has(path)){if(blocked.length<16)blocked.push(url.slice(0,256));return route.abort()}}if(url.startsWith(origin+'/')||url.startsWith('data:')||url.startsWith('blob:'))return route.continue();if(blocked.length<16)blocked.push(url.slice(0,256));return route.abort()})
 const page=await context.newPage();page.on('pageerror',error=>{if(pageErrors.length<16)pageErrors.push(error.message.slice(0,256))});page.on('response',response=>{if(response.status()>=400&&failedResources.length<16)failedResources.push({status:response.status(),url:response.url().slice(0,256)})})
 await page.goto(origin+'/viewer-probe?math=0',{waitUntil:'load',timeout:30000});check()
 phase('viewer-initialize');samples.push(await snapshot('before-viewer'))
 const pageFontChecks=await page.evaluate(async ({xml,fontCss,family,strictSubset,fontText,trackLoads})=>{
  if(typeof GraphViewer!=='function'||typeof Editor!=='function')throw Error('viewer API unavailable')
  if(trackLoads){
   const original=Editor.prototype.loadFonts,states=new WeakMap()
   if(typeof original!=='function')throw Error('font load API unavailable')
   const state=editor=>{let value=states.get(editor);if(!value){value={pending:0,total:0,exportActive:false,exportCalls:0};states.set(editor,value)}return value}
   const wrapper=function(then){const info=state(this);info.pending++;info.total++;if(info.exportActive)info.exportCalls++;let finished=false
    const done=function(...args){if(!finished){finished=true;info.pending--}if(typeof then==='function')return then.apply(this,args)}
    try{return original.call(this,done)}catch(error){if(!finished){finished=true;info.pending--}throw error}
   }
   Editor.prototype.loadFonts=wrapper;window.__probeFontLoadTracker={state,wrapper}
  }
  Editor.configureFontCss(fontCss)
  await document.fonts.load(`16px "${family}"`,'中文流程');await document.fonts.ready
  if(!document.fonts.check(`16px "${family}"`,'中文流程'))throw Error('FONT_NOT_READY')
  const checks=[]
  if(strictSubset)for(const weight of ['normal','bold']){
   let checked=0
   for(const char of new Set(fontText)){const spec=`${weight} ${weight==='bold'?25:16}px "${family}"`,faces=await document.fonts.load(spec,char);if(!faces.length||faces.some(face=>face.status!=='loaded')||!document.fonts.check(spec,char))throw Error('SAMPLE_SUBSET_FONT_NOT_READY');checked++}
   checks.push({weight,checked,allLoaded:true})
  }
  const doc=mxUtils.parseXml(xml);if(doc.getElementsByTagName('parsererror').length)throw Error('invalid synthetic XML')
  const viewer=new GraphViewer(document.getElementById('graph'),doc.documentElement,{'responsive':false,'auto-fit':false,'auto-crop':false,'auto-origin':false,'browser-translate':false,'show-note-icons':false,'show-link-icons':false,'show-tooltip-icons':false,lightbox:false,nav:false,border:8,zoom:1})
  if(!viewer.graph||!viewer.editor)throw Error('viewer did not initialize synchronously')
  viewer.graph.enableFlowAnimation=false;viewer.graph.setEnabled(false);viewer.graph.setPanning(false)
  window.__viewerProbe=viewer
  return checks
 },{xml,fontCss,family:RUNTIME_FONT_FAMILY,strictSubset:fontMode!=='otf',fontText,trackLoads:temporaryExportFont});check()
 if(fontMode!=='otf')report.pageFontChecks=pageFontChecks
 if(roundtrip){
  if(roundtripOnly){phase('model-capture-start');samples.push(await snapshot('before-model-capture'));check()}
  // The viewer serializes only a model. Preserve the fixed input's file/page
  // envelope for the comparator, but replace its model with the viewer's
  // captured model; this does not claim viewer saved the envelope itself.
  const captured=await page.evaluate(({source,rawOnly})=>{
   const file=new DOMParser().parseFromString(source,'application/xml')
   const pages=file.documentElement?.tagName==='mxfile'?[...file.documentElement.children].filter(x=>x.tagName==='diagram'):[]
   const old=pages.length===1?[...pages[0].children].filter(x=>x.tagName==='mxGraphModel'):[]
   const model=new mxCodec().encode(window.__viewerProbe.graph.getModel())
   if(old.length!==1||!model||model.nodeName!=='mxGraphModel'||file.getElementsByTagName('parsererror').length)throw Error('unsupported fixed viewer capture')
   const replacement=file.importNode(model,true),prior=old[0]
   pages[0].replaceChild(replacement,prior)
   const serializer=new XMLSerializer(),raw=serializer.serializeToString(file)
   if(rawOnly)return {raw}
   // Fixed sample only: restore three known source values on the captured
   // model to test reconciliation. Never generalize to arbitrary input.
   for(const [name,value] of [['background','#ffffff'],['math','0'],['shadow','0']]){
    if(prior.getAttribute(name)!==value||replacement.hasAttribute(name))throw Error('unexpected fixed model defaults')
    replacement.setAttribute(name,value)
   }
   return {raw,reconciled:serializer.serializeToString(file)}
  },{source:xml,rawOnly:roundtripOnly})
  capturedXML=captured?.raw;reconciledXML=captured?.reconciled
  if(typeof capturedXML!=='string'||Buffer.byteLength(capturedXML)>5*MiB||!roundtripOnly&&(typeof reconciledXML!=='string'||Buffer.byteLength(reconciledXML)>5*MiB))throw Error('viewer model capture invalid or exceeds budget')
  check()
 }
 if(roundtripOnly){if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource');samples.push(await snapshot('model-captured'));phase('model-captured');report.ok=true}
 else{
 phase('svg-export');samples.push(await snapshot('before-svg'))
 const svgOutput=await page.evaluate(scale=>{const root=window.__viewerProbe.graph.getSvg(null,scale,8);return {xml:mxUtils.getXml(root),width:root.getAttribute('width'),height:root.getAttribute('height')}},viewerSample==='product-technical'&&!technicalFull?0.5:null);check()
 if(!svgOutput||typeof svgOutput.xml!=='string'||Buffer.byteLength(svgOutput.xml)>MiB||typeof svgOutput.width!=='string'||svgOutput.width.length>32||typeof svgOutput.height!=='string'||svgOutput.height.length>32)throw Error('SVG output budget or dimensions')
 if(fontMode==='otf-page-full-woff2-export'){
  phase('full-font-read');samples.push(await snapshot('before-full-font'));check()
  const full=await makeFullFontDataCSS(RUNTIME_FONT_FAMILY);check()
  exportSubsetCSS=full.css;report.fullExportFont={bytes:full.bytes,sha256:full.sha256,cssBytes:full.cssBytes,cssSHA256:full.cssSHA256,note:'isolated full WOFF2 candidate, source differs in head and lacks empty DSIG; not product font'}
 }
 phase('png-export');samples.push(await snapshot('before-png'));check()
 let pngData
 if(pngMode==='native'){
  const runNative=async diagnose=>page.evaluate(({diagnose,expected,family,uriLimit,exportCSS,pageCSS,technical})=>new Promise((resolve,reject)=>{
   const editor=window.__viewerProbe.editor
   let restore=()=>undefined
   try{
    if(exportCSS!==null){
     const tracker=window.__probeFontLoadTracker,info=tracker?.state(editor)
     if(!tracker||Editor.prototype.loadFonts!==tracker.wrapper||!info||info.pending!==0||info.exportActive||document.fonts.status!=='loaded')throw Error('font load already active or tracker changed')
     if(editor.fontCss!==pageCSS||Editor.prototype.fontCss!==pageCSS)throw Error('page OTF font configuration changed')
     if(Object.values(editor.cachedFonts??{}).some(value=>typeof value!=='string')||editor.graph.getCustomFonts().length)throw Error('font cache pending or custom fonts present')
     const pageStyles=[...document.querySelectorAll('style')].filter(style=>style.textContent===pageCSS)
     if(!pageStyles.length||!document.fonts.check(`16px "${family}"`,'核对中文需求完成通过'))throw Error('page OTF fonts not ready')
     const original=Object.getOwnPropertyDescriptor(editor,'resolvedFontCss')
     if(original&&(!('value'in original)||!original.writable||!original.configurable)||!original&&!Object.isExtensible(editor))throw Error('resolved font CSS cannot be safely restored')
     const originalValue=editor.resolvedFontCss;let restored=false
     Object.defineProperty(editor,'resolvedFontCss',{value:exportCSS,writable:true,configurable:true,enumerable:original?.enumerable??true})
     info.exportActive=true;info.exportCalls=0
     restore=success=>{
      if(restored)return;restored=true
      const currentUnchanged=editor.resolvedFontCss===exportCSS,pending=info.pending,exportCalls=info.exportCalls
      info.exportActive=false
      if(original)Object.defineProperty(editor,'resolvedFontCss',original);else delete editor.resolvedFontCss
      const pageUnchanged=Editor.prototype.loadFonts===tracker.wrapper&&editor.graph.getCustomFonts().length===0&&editor.fontCss===pageCSS&&Editor.prototype.fontCss===pageCSS&&pageStyles.every(style=>style.isConnected&&style.textContent===pageCSS)&&document.fonts.status==='loaded'&&document.fonts.check(`16px "${family}"`,'核对中文需求完成通过')
      const restoredValue=editor.resolvedFontCss===originalValue
      if(success&&(!currentUnchanged||pending!==0||exportCalls!==1||!pageUnchanged||!restoredValue))throw Error('export font state changed or overlapping font load detected')
      return {pendingBefore:0,pendingAfter:pending,exportLoadCalls:exportCalls,pageOTFStyleUnchanged:pageUnchanged,resolvedCSSRestored:restoredValue,hadResolvedCSS:originalValue!=null}
     }
    }
    const fail=error=>{try{restore(false)}catch(restoreError){reject(restoreError);return}reject(error)}
    editor.exportToCanvas(async (canvas,svgRoot)=>{try{
   const exportFontState=restore(true)
   if(canvas.width>2048||canvas.height>2048||canvas.width*canvas.height>4*1024*1024)throw Error('canvas budget')
   const uri=canvas.toDataURL('image/png');if(uri.length>uriLimit)throw Error('PNG output budget')
   let svgFontDiagnostics
   if(diagnose){
    // Inspect only after vendor rendered the image. Bound all temporary font
    // decoding and never send font data or CSS contents back over CDP.
    if(!svgRoot||!Array.isArray(expected)||expected.length>(technical?32:8)||!crypto.subtle)throw Error('font diagnostics unavailable')
    const styles=[...svgRoot.getElementsByTagName('style')];if(styles.length>8)throw Error('too many SVG styles')
    if(diagnose==='full'){
     const matches=styles.filter(style=>style.textContent===exportCSS).length
     svgFontDiagnostics={styleCount:styles.length,exactCSSMatches:matches,allExpectedMatch:matches===1,note:'exact CSS equality to SHA-verified fixed candidate; no additional base64 decode'}
    }else{
    const encoder=new TextEncoder(),digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
    const cssStyles=[],faces=[];let totalChars=0
    for(const style of styles){
     const css=style.textContent??'';totalChars+=css.length;if(totalChars>(technical?8:2)*1024*1024)throw Error('SVG font CSS diagnostic budget')
     const cssBytes=encoder.encode(css)
     cssStyles.push({bytes:cssBytes.length,sha256:await digest(cssBytes),matchesResolved:css===(exportCSS??editor.resolvedFontCss)})
     for(const match of css.matchAll(/@font-face\s*\{([^{}]*)\}/gi)){
      if(faces.length>=(technical?32:8))throw Error('too many font faces')
      const body=match[1],fontFamily=/font-family\s*:\s*["']?([^;"']+)/i.exec(body)?.[1]?.trim()??null
      const url=/url\(\s*["']?([^"')]+)["']?\s*\)/i.exec(body)?.[1]??''
      const scheme=/^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url)?.[1]?.toLowerCase()??'relative'
      const format=/format\(\s*["']?([^"')]+)["']?\s*\)/i.exec(body)?.[1]?.trim()??null
      const range=/unicode-range\s*:\s*([^;}]*)/i.exec(body)?.[1]?.trim()??null
      if(range!==null&&range.length>30000)throw Error('font range diagnostic budget')
      const actual={family:fontFamily,scheme,format,unicodeRange:range,bytes:null,sha256:null,expectedFile:null,matchesExpected:false}
      const candidates=expected.filter(e=>e.unicodeRange===range)
      if(candidates.length===1)actual.expectedFile=candidates[0].file
      const encoded=/^data:([^;,]+)(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/]*={0,2})$/i.exec(url)
      if(encoded){
       if(encoded[2].length>350000)throw Error('font data diagnostic budget')
       actual.mime=encoded[1];const raw=atob(encoded[2]);if(raw.length>256*1024)throw Error('font data diagnostic budget')
       const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
       actual.bytes=bytes.length;actual.sha256=await digest(bytes)
       if(candidates.length===1){const e=candidates[0];actual.matchesExpected=actual.family===family&&actual.format==='woff2'&&actual.bytes===e.bytes&&actual.sha256===e.sha256}
      }
      faces.push(actual)
     }
    }
    const names=faces.filter(face=>face.matchesExpected).map(face=>face.expectedFile)
    svgFontDiagnostics={styleCount:styles.length,styles:cssStyles,faceCount:faces.length,faces,expectedCount:expected.length,allExpectedMatch:faces.length===expected.length&&new Set(names).size===expected.length}
    }
   }
   resolve({uri,width:canvas.width,height:canvas.height,svgFontDiagnostics,exportFontState})
  }catch(e){fail(e)}},null,null,'#ffffff',()=>fail(Error('canvas export failed')),true,true,1,false,false,null,null,8)
   }catch(error){try{restore(false)}catch(restoreError){reject(restoreError);return}reject(error)}
  }),{diagnose,expected:expectedSubsetFonts??[],family:RUNTIME_FONT_FAMILY,uriLimit:technicalSubset?2*MiB:repeatNative||temporaryExportFont?160*1024:512*1024,exportCSS:exportSubsetCSS??null,pageCSS:fontCss,technical:technicalSubset})
  const offsets=repeatNative?[0,1000,3000]:[0],baseline=performance.now()
  if(repeatNative)report.nativeRepeats=[]
  for(const [index,offset] of offsets.entries()){
   while(performance.now()<baseline+offset){check();await new Promise(resolve=>setTimeout(resolve,Math.min(100,Math.max(1,baseline+offset-performance.now()))))}
   check();if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
   const actualStartMs=Math.round(performance.now()-baseline);phase(`native-canvas-${index+1}-start`)
   pngData=await runNative(index===0&&fontMode!=='otf'?(fontMode==='otf-page-full-woff2-export'?'full':true):false);check()
   if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
   if(pngData.svgFontDiagnostics)report.svgFontDiagnostics=pngData.svgFontDiagnostics
   if(pngData.exportFontState)report.exportFontState=pngData.exportFontState
   if((fontMode==='otf-page-subset-export'||technicalSubset)&&(!pngData.exportFontState||!pngData.svgFontDiagnostics?.allExpectedMatch||!pngData.svgFontDiagnostics.styles.some(style=>style.matchesResolved)))throw Error('offscreen subset font proof failed')
   if(fontMode==='otf-page-full-woff2-export'&&(!pngData.exportFontState||!pngData.svgFontDiagnostics?.allExpectedMatch))throw Error('offscreen full WOFF2 font proof failed')
   if(repeatNative){
    if(!pngData||typeof pngData.uri!=='string'||pngData.uri.length>160*1024||!/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/.test(pngData.uri))throw Error('invalid repeated PNG response')
    const png=Buffer.from(pngData.uri.slice('data:image/png;base64,'.length),'base64')
    if(png.length<24||!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||png.readUInt32BE(16)!==pngData.width||png.readUInt32BE(20)!==pngData.height)throw Error('invalid repeated PNG header')
    report.nativeRepeats.push({nominalStartMs:offset,actualStartMs,finishedMs:Math.round(performance.now()-baseline),width:pngData.width,height:pngData.height,pngBytes:png.length,pngSHA256:createHash('sha256').update(png).digest('hex'),pngDataURI:pngData.uri})
   }
  }
  if(technicalNativeOnly){
   const dimension=value=>{if(!/^\d+(?:\.\d+)?(?:px)?$/.test(value))throw Error('unsupported native SVG dimension');const n=Math.ceil(Number.parseFloat(value));if(!Number.isSafeInteger(n)||n<1||n>2048)throw Error('native SVG dimension budget');return n}
   const width=dimension(svgOutput.width),height=dimension(svgOutput.height)
   if(width!==pngData.width||height!==pngData.height||width*height>4*1024*1024)throw Error('native SVG and PNG dimensions differ')
  }
  if(temporaryExportFont&&!technicalNativeOnly){
   const dimension=value=>{if(!/^\d+(?:\.\d+)?(?:px)?$/.test(value))throw Error('unsupported reference dimension');const n=Math.ceil(Number.parseFloat(value));if(!Number.isSafeInteger(n)||n<1||n>(technicalSubset?2048:1024))throw Error('reference dimension budget');return n}
   const width=dimension(svgOutput.width),height=dimension(svgOutput.height)
   if(width!==pngData.width||height!==pngData.height||width*height>(technicalSubset?4:1)*1024*1024)throw Error('reference and native dimensions differ')
   phase('otf-reference-screenshot');samples.push(await snapshot('before-otf-reference'));check()
   await page.evaluate(async ({svg,width,height,family,fontText,pageCSS})=>{
    if(Editor.prototype.fontCss!==pageCSS||window.__viewerProbe.editor.fontCss!==pageCSS)throw Error('page OTF configuration changed')
    const parsed=new DOMParser().parseFromString(svg,'image/svg+xml'),root=parsed.documentElement
    if(root.localName!=='svg'||root.namespaceURI!=='http://www.w3.org/2000/svg'||parsed.getElementsByTagName('parsererror').length)throw Error('invalid synthetic SVG')
    document.getElementById('graph').style.display='none'
    const container=document.createElement('div');container.id='viewer-probe-otf-reference'
    Object.assign(container.style,{position:'fixed',left:'0',top:'0',width:`${width}px`,height:`${height}px`,overflow:'hidden',background:'#ffffff',margin:'0',padding:'0'})
    container.appendChild(document.importNode(root,true));document.body.appendChild(container)
    for(const weight of ['normal','bold']){const spec=`${weight} ${weight==='bold'?25:16}px "${family}"`,faces=await document.fonts.load(spec,fontText);if(!faces.length||faces.some(face=>face.status!=='loaded')||!document.fonts.check(spec,fontText))throw Error('reference OTF font not ready')}
    await document.fonts.ready
   },{svg:svgOutput.xml,width,height,family:RUNTIME_FONT_FAMILY,fontText,pageCSS:fontCss});check()
   if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
   const reference=await page.locator('#viewer-probe-otf-reference').screenshot({type:'png',scale:'css',animations:'disabled',timeout:10000});check()
   if(reference.length<24||reference.length>(technicalSubset?1536:120)*1024||!reference.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||reference.readUInt32BE(16)!==width||reference.readUInt32BE(20)!==height)throw Error('invalid reference PNG or output budget')
   const referenceURI='data:image/png;base64,'+reference.toString('base64')
   report.otfReference={width,height,pngBytes:reference.length,pngSHA256:createHash('sha256').update(reference).digest('hex'),...(!technicalSubset?{pngDataURI:referenceURI}:{}),note:'page screenshot with full OTF; not a product PNG baseline'}
   report.pixelComparison=await page.evaluate(async ({a,b,width,height})=>{
    const load=src=>new Promise((resolve,reject)=>{const image=new Image;image.onload=()=>resolve(image);image.onerror=()=>reject(Error('comparison PNG decode failed'));image.src=src})
    const first=await load(a),second=await load(b)
    if(first.naturalWidth!==width||first.naturalHeight!==height||second.naturalWidth!==width||second.naturalHeight!==height)throw Error('comparison dimensions changed')
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height
    const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('comparison canvas unavailable')
    ctx.drawImage(first,0,0);const left=ctx.getImageData(0,0,width,height).data
    ctx.clearRect(0,0,width,height);ctx.drawImage(second,0,0);const right=ctx.getImageData(0,0,width,height).data
    let differingPixels=0,differingChannels=0,maxChannelDelta=0
    for(let i=0;i<left.length;i+=4){let changed=false;for(let c=0;c<4;c++){const delta=Math.abs(left[i+c]-right[i+c]);if(delta){changed=true;differingChannels++;maxChannelDelta=Math.max(maxChannelDelta,delta)}}if(changed)differingPixels++}
    return {width,height,differingPixels,differingChannels,maxChannelDelta,note:'RGBA comparison with screenshot; distinct export methods, not proof of product equivalence'}
   },{a:pngData.uri,b:referenceURI,width,height});check()
  }
 }else{
  // This SVG comes solely from the selected fixed synthetic graph. Reject units and
  // dimensions we cannot bound before handing it to the screenshot engine.
  const dimension=value=>{if(!/^\d+(?:\.\d+)?(?:px)?$/.test(value))throw Error('unsupported screenshot dimension');const n=Math.ceil(Number.parseFloat(value));if(!Number.isSafeInteger(n)||n<1||n>(technicalFull?2048:1024))throw Error('screenshot dimension budget');return n}
  const width=dimension(svgOutput.width),height=dimension(svgOutput.height)
  if(width*height>(technicalFull?4:1)*1024*1024)throw Error('screenshot pixel budget')
  await page.evaluate(async ({svg,width,height,family})=>{
   const parsed=new DOMParser().parseFromString(svg,'image/svg+xml'),root=parsed.documentElement
   if(root.localName!=='svg'||root.namespaceURI!=='http://www.w3.org/2000/svg'||parsed.getElementsByTagName('parsererror').length)throw Error('invalid synthetic SVG')
   document.getElementById('graph').style.display='none'
   const container=document.createElement('div');container.id='viewer-probe-screenshot'
   Object.assign(container.style,{position:'fixed',left:'0',top:'0',width:`${width}px`,height:`${height}px`,overflow:'hidden',background:'#ffffff',margin:'0',padding:'0'})
   container.appendChild(document.importNode(root,true));document.body.appendChild(container)
   await document.fonts.load(`16px "${family}"`,'核对中文需求完成通过');await document.fonts.ready
   if(!document.fonts.check(`16px "${family}"`,'核对中文需求完成通过'))throw Error('FONT_NOT_READY')
  },{svg:svgOutput.xml,width,height,family:RUNTIME_FONT_FAMILY});check()
  if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
  phase('screenshot');const png=await page.locator('#viewer-probe-screenshot').screenshot({type:'png',scale:'css',animations:'disabled',timeout:10000});check()
  if(png.length>384*1024)throw Error('PNG output budget')
  pngData={uri:'data:image/png;base64,'+png.toString('base64'),width,height}
 }
 if(!pngData||typeof pngData.uri!=='string'||pngData.uri.length>(technicalSubset?2*MiB:512*1024)||!/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/.test(pngData.uri))throw Error('invalid PNG response')
 const png=Buffer.from(pngData.uri.slice('data:image/png;base64,'.length),'base64')
 if(png.length<24||!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||png.readUInt32BE(16)!==pngData.width||png.readUInt32BE(20)!==pngData.height)throw Error('invalid PNG header')
 if(blocked.length||pageErrors.length||failedResources.length)throw Error('blocked external request, page error or failed resource')
 samples.push(await snapshot('rendered'));phase('render-finished')
 report.output={width:pngData.width,height:pngData.height,pngBytes:png.length,pngSHA256:createHash('sha256').update(png).digest('hex'),...(!technicalSubset||technicalNativeOnly?{pngDataURI:pngData.uri}:{}),svgWidth:svgOutput.width,svgHeight:svgOutput.height,svgBytes:Buffer.byteLength(svgOutput.xml),svgSHA256:createHash('sha256').update(svgOutput.xml).digest('hex'),validation:temporaryExportFont&&!technicalNativeOnly?'PNG signature/IHDR and separate screenshot pixel comparison; SVG is not packaged with offline fonts':'PNG signature/IHDR only; no PNG pixel comparison and SVG is not packaged with offline fonts'}
 report.ok=true
 }
}catch(error){phase('probe-error');report.error={name:error?.name??'Error',message:String(error?.message??error).slice(0,500)};process.exitCode=1}
finally{
 phase('cleanup-start');clearInterval(timer);await inflight
 try{await context?.close();await browser?.close()}catch(error){report.cleanupError=String(error?.message??error).slice(0,500);report.ok=false;process.exitCode=1}
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
 if(roundtripOnly&&capturedXML&&report.ok){try{
  const [{projectDrawio,drawioRenderSignature},{parseNative,serialize}]=await Promise.all([moduleAt('src/drawing/engine/drawio/index.js'),moduleAt('src/drawing/engine/drawio/xml.js')])
  const originalSignature=drawioRenderSignature(xml),capturedSignature=drawioRenderSignature(capturedXML),left=JSON.parse(originalSignature),right=JSON.parse(capturedSignature)
  const flat=nodes=>{const result=new Map(),walk=items=>{for(const item of items){if(result.has(item.id))throw Error('duplicate signature cell');result.set(item.id,item);walk(item.children??[])}};walk(nodes);return result}
  const a=flat(left.cells),b=flat(right.cells),changed=[]
  for(const id of new Set([...a.keys(),...b.keys()])){const before=a.get(id),after=b.get(id),fields=[]
   if(!before||!after)fields.push(before?'removed':'added')
   else for(const name of ['object','cell','geometry','children']){const x=name==='children'?(before.children??[]).map(c=>c.id):before[name],y=name==='children'?(after.children??[]).map(c=>c.id):after[name];if(JSON.stringify(x)!==JSON.stringify(y))fields.push(name)}
   if(fields.length)changed.push({id,fields})
  }
  const attrs=element=>{const result=new Map();for(let i=0;i<element.attributes.length;i++){const item=element.attributes.item(i);result.set(item.name,item.value)}return result}
  const digest=value=>value===undefined?null:{bytes:Buffer.byteLength(value),sha256:createHash('sha256').update(value).digest('hex')}
  const differences=(one,two)=>{const x=attrs(one),y=attrs(two),values=[];for(const name of [...new Set([...x.keys(),...y.keys()])].sort())if(x.get(name)!==y.get(name))values.push({name,before:digest(x.get(name)),after:digest(y.get(name))});return {equal:values.length===0,count:values.length,sample:values.slice(0,64),truncated:values.length>64}}
  const originalNative=parseNative(xml),capturedNative=parseNative(capturedXML)
  const projection=async value=>{try{return {hash:(await projectDrawio(value)).contentHash}}catch(error){return {error:{code:typeof error?.code==='string'?error.code:'PROJECTION_FAILED'}}}}
  const original=await projection(xml),captured=await projection(capturedXML),contentHashEqual=!!original.hash&&!!captured.hash&&original.hash===captured.hash&&original.hash===expectedContentHash
  const modelAttributes=differences(originalNative.model,capturedNative.model),fileAttributes=differences(originalNative.document.documentElement,capturedNative.document.documentElement),diagramAttributes=differences(originalNative.diagram,capturedNative.diagram)
  const signatureEqual=originalSignature===capturedSignature,rootOrderEqual=JSON.stringify(left.cells.map(item=>item.id))===JSON.stringify(right.cells.map(item=>item.id)),projectionFailed=!original.hash||!captured.hash||original.hash!==expectedContentHash
  const manualTargets=manualSample?Object.fromEntries(['nodeId','edgeId','noteId'].map(key=>{const id=manualEvidence[key],before=a.get(id),after=b.get(id);return [key,{id,inputPresent:!!before,capturedPresent:!!after,equal:!!before&&!!after&&JSON.stringify(before)===JSON.stringify(after)}]})):undefined
  if(manualSample&&Object.values(manualTargets).some(item=>!item.inputPresent))throw Error('manual target missing from input signature')
  report.viewerRoundtrip={status:projectionFailed?'error':contentHashEqual&&signatureEqual&&modelAttributes.equal&&fileAttributes.equal&&diagramAttributes.equal?'equal':'different',sample:manualSample?'manual-flowchart':sampleKind,inputSHA256:createHash('sha256').update(xml).digest('hex'),capturedSHA256:createHash('sha256').update(capturedXML).digest('hex'),inputBytes:Buffer.byteLength(xml),capturedBytes:Buffer.byteLength(capturedXML),content:{expected:expectedContentHash,original,captured,equal:contentHashEqual},renderSignatureEqual:signatureEqual,modelAttributes,envelope:{source:'input mxfile/diagram with viewer-captured model',fileAttributes,diagramAttributes},cells:{original:a.size,captured:b.size,rootOrderEqual,changed:changed.length,sample:changed.slice(0,64),truncated:changed.length>64},...(manualSample?{manualEvidence,manualTargets}:{}),limitations:'fixed synthetic sample; codec model in input envelope, not editor save or visual equivalence'}
  if(restoreCheck){
   const {restoreCapturedViewerModel}=await moduleAt('server/rendering/viewer-model-restore.js')
   const capturedModel=serialize(capturedNative.model)
   try{const restored=await restoreCapturedViewerModel(inputProject,capturedModel);report.viewerRestore={status:'accepted',scope:restored.scope,renderSignatureEqual:drawioRenderSignature(restored.xml)===originalSignature,sha256:createHash('sha256').update(restored.xml).digest('hex'),limitations:'fixed sample; actual viewer capture; model consistency only, not rendering or editor equivalence'}}
   catch(error){report.viewerRestore={status:'rejected',code:typeof error?.code==='string'?error.code:'RESTORE_FAILED',limitations:'fixed sample; rejection is fail-closed, not evidence of equality'}
    if(domDiagnostic){
     report.viewerRestore.compiledModuleFrames=[...String(error?.stack??'').matchAll(/viewer-model-restore\.js:(\d{1,6}):(\d{1,6})/g)].slice(0,8).map(match=>({line:Number(match[1]),column:Number(match[2])}))
     try{const actual=parseNative('<mxfile><diagram>'+capturedModel+'</diagram></mxfile>');report.viewerRestore.domDiagnostics=diagnoseRestoreDOM(originalNative,actual)}catch{report.viewerRestore.domDiagnostics={status:'error',code:'DOM_DIAGNOSTIC_FAILED'}}
    }
   }
  }
  if(projectionFailed){report.ok=false;process.exitCode=1}
 }catch(error){report.viewerRoundtrip={status:'error',code:typeof error?.code==='string'?error.code:'ROUNDTRIP_COMPARISON_FAILED',limitations:'capture or comparison failed; no equivalence conclusion'};report.ok=false;process.exitCode=1}}
 else if(roundtrip&&capturedXML&&report.ok){try{
  const {projectDrawio,drawioRenderSignature}=await moduleAt('src/drawing/engine/drawio/index.js')
  const original=await projectDrawio(xml),captured=await projectDrawio(capturedXML)
  const originalSignature=drawioRenderSignature(xml),capturedSignature=drawioRenderSignature(capturedXML)
  const left=JSON.parse(originalSignature),right=JSON.parse(capturedSignature),flat=nodes=>{const result=new Map(),walk=items=>{for(const item of items){result.set(item.id,item);walk(item.children??[])}};walk(nodes);return result}
  const a=flat(left.cells),b=flat(right.cells),changed=[]
  for(const id of new Set([...a.keys(),...b.keys()])){const before=a.get(id),after=b.get(id),fields=[]
   if(!before||!after)fields.push(before?'removed':'added')
   else for(const name of ['object','cell','geometry','children']){const x=name==='children'?(before.children??[]).map(c=>c.id):before[name],y=name==='children'?(after.children??[]).map(c=>c.id):after[name];if(JSON.stringify(x)!==JSON.stringify(y))fields.push(name)}
   if(fields.length)changed.push({id,fields})
  }
  const leftModel=new Map(left.model),rightModel=new Map(right.model),modelChanges=[]
  for(const name of new Set([...leftModel.keys(),...rightModel.keys()]))if(leftModel.get(name)!==rightModel.get(name))modelChanges.push({name,before:leftModel.get(name)??null,after:rightModel.get(name)??null})
  const reconciled=await projectDrawio(reconciledXML)
  report.viewerRoundtrip={inputSHA256:createHash('sha256').update(xml).digest('hex'),capturedSHA256:createHash('sha256').update(capturedXML).digest('hex'),inputBytes:Buffer.byteLength(xml),capturedBytes:Buffer.byteLength(capturedXML),renderSignatureEqual:originalSignature===capturedSignature,contentHashEqual:original.contentHash===captured.contentHash,signatureDifferences:{model:modelChanges.length>0,modelChanges,diagram:JSON.stringify(left.diagram)!==JSON.stringify(right.diagram),changedCells:changed.length,sample:changed.slice(0,12)},reconciledFixedDefaults:{names:['background','math','shadow'],renderSignatureEqual:originalSignature===drawioRenderSignature(reconciledXML),contentHashEqual:original.contentHash===reconciled.contentHash},limitations:'fixed synthetic model, input envelope plus viewer codec model and selected original settings; not editor capture or proof for arbitrary XML'}
 }catch(error){report.viewerRoundtrip={error:String(error?.message??error).slice(0,500),limitations:'capture or projection failed; not product compatible'}}}
 if(blocked.length||pageErrors.length||failedResources.length){report.resourceErrors={blocked,pageErrors,failedResources};report.ok=false;process.exitCode=1}
 try{report.finalMemory=await snapshot('final');if(samples[0]&&(report.finalMemory.events.oom!==samples[0].events.oom||report.finalMemory.events.oom_kill!==samples[0].events.oom_kill))throw Error('cgroup OOM event observed')}catch(error){report.memoryError=String(error?.message??error).slice(0,500);report.ok=false;process.exitCode=1}
 if(stopReason||monitorError){report.stopReason=String((stopReason??monitorError)?.message??'monitor error').slice(0,500);report.ok=false;process.exitCode=1}
 phase('cleanup-finished')
 let output=JSON.stringify(report)
 if(technicalNativeOnly&&Buffer.byteLength(output)+1>1024*1024){
  if(report.output)delete report.output.pngDataURI
  report.ok=false;report.error={name:'Error',message:'native PNG and report exceed 1 MiB watchdog output limit'};process.exitCode=1
  output=JSON.stringify(report)
 }
 console.log(output)
}
