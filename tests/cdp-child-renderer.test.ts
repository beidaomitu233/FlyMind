import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import {createCDPChildRenderer,fixedCDPChildSpawnOptions,describeProbeExportFailure} from '../scripts/probes/cdp-child-renderer.mjs'
import {cloudCDPOverlay} from '../scripts/probes/cloud-cdp-overlay-core.mjs'
import {runHeavyWork,transferSVGProof,readVerifiedSVG} from '../server/heavy-work/runner'
import {resolveRuntimeAssets} from '../server/rendering/assets'
import {RUNTIME_FONT_FILE} from '../src/drawing/engine/runtime-assets'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {checkFixedSVGDownload,expectFixedSVGInlineRejection} from '../scripts/probes/cdp-mcp-artifact-check.mjs'

const fixedSHA='c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3',project={rendering:{engine:{xml:'fixed synthetic'}}}
const defer=()=>{let resolve!:(value?:any)=>void,reject!:(error:unknown)=>void;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const turn=()=>new Promise(resolve=>setImmediate(resolve))
function image(){const png=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(png);png.writeUInt32BE(12,16);png.writeUInt32BE(8,20);return png}
const value=()=>({png:image(),svg:'<svg/>',nativeXML:'<mxfile/>',width:12,height:8,scale:1,runtime:{},timings:{},warnings:[]})
class FakeChild extends EventEmitter{
 stdout=new PassThrough();stderr=new PassThrough();connected=true;sent:unknown[]=[]
 send(message:unknown,callback?:(error?:Error)=>void){this.sent.push(message);callback?.()}
 finish(code:number|null=0,signal:string|null=null){this.connected=false;this.emit('close',code,signal);this.stdout.destroy();this.stderr.destroy()}
}
function fixture(tree=async()=>{},cleanupMs=200,events?:unknown[],evidence?:unknown[],packageSVG=async(svg:string)=>({svg}),transfer=()=>{}){let child:FakeChild|undefined,calls=0
 const renderer=createCDPChildRenderer({spawnChild:()=>{calls++;return child=new FakeChild()},verifyTree:tree,sha256:()=>fixedSHA,packageSVG,transferSVGProof:transfer,cleanupMs,onOutcome:(value:unknown)=>events?.push(value),onEvidence:(value:unknown)=>evidence?.push(value)})
 return {renderer,get child(){return child!},get calls(){return calls}}
}

test('pinned compiled HTTP overlay changes exactly the renderer import',async()=>{
 const original=await readFile(new URL('../lib/server/cloud/http.js',import.meta.url)),result=cloudCDPOverlay(original)
 assert.equal(result.sourceSHA256,'5df1c82a92720cc96c689fc4ef7dfcaf5713d4f62b02e5a9ca55033dc3fc7ef9');assert.equal(result.overlaySHA256,'2ca6f6a07318c515503c3a340d860414a9f3c29ca7faf99ddd4817ffe9bb29b1')
 const text=result.output.toString('utf8');assert.ok(!text.includes('import { NativeDrawioRenderer }'));assert.ok(text.includes('throw new Error("CDP_PROBE_RENDERER_REQUIRED")'))
 const modified=Buffer.from(original);modified[0]^=1;assert.throws(()=>cloudCDPOverlay(modified),/CDP_PROBE_OVERLAY_SOURCE_MISMATCH/)
})

test('renderer child adds no separate V8 heap cap and keeps the module guard',()=>{
 const env={NODE_OPTIONS:'--import=/probe/cdp-no-playwright.mjs',FLYMIND_DIAG_DEDICATED:'1'},options=fixedCDPChildSpawnOptions(env)
 assert.deepEqual(options.execArgv,[]);assert.equal(options.env.NODE_OPTIONS,env.NODE_OPTIONS);assert.equal(options.env.FLYMIND_CDP_RENDER_CHILD,'1');assert.equal(Object.hasOwn(env,'FLYMIND_CDP_RENDER_CHILD'),false)
})

test('memory failure attribution does not assert unobserved parent metadata work',()=>{
 assert.deepEqual(describeProbeExportFailure('HEAVY_WORK_MEMORY_LOW',{stages:{svgFonts:'failed',svgFontsError:'HEAVY_WORK_MEMORY_LOW'}},[]),{stage:'child-svg-fonts',basis:'observed-child'})
 assert.deepEqual(describeProbeExportFailure('HEAVY_WORK_MEMORY_LOW',{},[{phase:'parent-svg-fonts-failed',code:'HEAVY_WORK_MEMORY_LOW'}]),{stage:'parent-svg-fonts',basis:'observed-renderer-outcome'})
 assert.deepEqual(describeProbeExportFailure('HEAVY_WORK_MEMORY_LOW',{stages:{svgFonts:'succeeded'}},[{phase:'result-accepted'}]),{stage:'after-render',basis:'observed-renderer-outcome'})
 assert.deepEqual(describeProbeExportFailure('HEAVY_WORK_MEMORY_LOW',{},[{phase:'child-close'}]),{stage:'unknown',basis:'insufficient-evidence'})
})

test('module guard rejects direct and resolved Playwright without blocking other modules',async()=>{
 const source=await readFile(new URL('../scripts/probes/cdp-no-playwright.mjs',import.meta.url),'utf8'),anchor="import {registerHooks} from 'node:module'"
 assert.equal(source.indexOf(anchor),source.lastIndexOf(anchor));assert.ok(source.includes(anchor));let hooks:any
 runInNewContext(source.replace(anchor,''),{registerHooks:(value:unknown)=>{hooks=value},Symbol,Error})
 assert.ok(hooks);assert.throws(()=>hooks.resolve('playwright-core',{},()=>({url:'unused'})),/CDP_PROBE_PLAYWRIGHT_FORBIDDEN/)
 assert.throws(()=>hooks.resolve('./other.js',{},()=>({url:'file:///work/node_modules/playwright-core/lib/coreBundle.js'})),/CDP_PROBE_PLAYWRIGHT_FORBIDDEN/)
 assert.deepEqual(hooks.resolve('node:crypto',{},()=>({url:'node:crypto'})),{url:'node:crypto'})
})

test('IPC success cannot publish before child close and independent tree verification',async()=>{
 const tree=defer(),f=fixture(()=>tree.promise),run=f.renderer.renderTracked(project);let resultDone=false,qDone=false
 void run.result.then(()=>{resultDone=true});void run.quiescence.then(()=>{qDone=true})
 f.child.emit('message',{ok:true,value:value()});await turn();assert.equal(resultDone,false);assert.equal(qDone,false)
 f.child.finish();await turn();assert.equal(resultDone,false);assert.equal(qDone,false);tree.resolve()
 assert.equal((await run.result).width,12);await run.quiescence;await f.renderer.close()
})

test('parent font worker starts only after child and tree cleanup and gates quiescence',async()=>{
 const tree=defer(),packaging=defer(),calls:string[]=[],f=fixture(()=>tree.promise,200,undefined,undefined,async(svg:string)=>{calls.push(svg);return packaging.promise},()=>{calls.push('proof')})
 const run=f.renderer.renderTracked(project);let resultDone=false,qDone=false;void run.result.then(()=>{resultDone=true});void run.quiescence.then(()=>{qDone=true})
 f.child.emit('message',{ok:true,value:value()});f.child.finish();await turn();assert.deepEqual(calls,[]);tree.resolve();await turn();assert.deepEqual(calls,['<svg/>']);assert.equal(resultDone,false);assert.equal(qDone,false)
 packaging.resolve({svg:'<svg>packaged</svg>'});assert.equal((await run.result).svg,'<svg>packaged</svg>');await run.quiescence;assert.deepEqual(calls,['<svg/>','proof']);await f.renderer.close()
})

test('cancellation during parent font work retains the slot until that work settles',async()=>{
 const packaging=defer(),entered=defer();let proofCalls=0,workerSignal:AbortSignal|undefined
 const f=fixture(async()=>{},200,undefined,undefined,async(_svg:string,controls?:{signal:AbortSignal})=>{workerSignal=controls?.signal;entered.resolve();return packaging.promise},()=>{proofCalls++}),controller=new AbortController(),run=f.renderer.renderTracked(project,{signal:controller.signal})
 f.child.emit('message',{ok:true,value:value()});f.child.finish();await entered.promise;controller.abort();await assert.rejects(run.result,{code:'ABORTED'});assert.equal(workerSignal?.aborted,true)
 let done=false;void run.quiescence.then(()=>{done=true});await turn();assert.equal(done,false);await assert.rejects(f.renderer.render(project),{code:'RENDERER_BUSY'})
 packaging.resolve({svg:'<svg>late</svg>'});await run.quiescence;assert.equal(proofCalls,0);await f.renderer.close()
})

test('parent font work that does not settle after cancellation poisons the slot',async()=>{
 const packaging=defer(),entered=defer(),f=fixture(async()=>{},20,undefined,undefined,async()=>{entered.resolve();return packaging.promise}),controller=new AbortController(),run=f.renderer.renderTracked(project,{signal:controller.signal})
 f.child.emit('message',{ok:true,value:value()});f.child.finish();await entered.promise;controller.abort();await assert.rejects(run.result,{code:'ABORTED'});await assert.rejects(run.quiescence,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(f.renderer.close(),{code:'VIEWER_CLEANUP_UNCERTAIN'});packaging.resolve({svg:'<svg/>'})
})

test('real parent svg-fonts worker transfers only its own proof',async()=>{
 const child=new FakeChild(),raw=value();raw.svg='<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><text>中文</text></svg>'
 assert.equal(readVerifiedSVG(raw),undefined)
 const renderer=createCDPChildRenderer({spawnChild:()=>child,verifyTree:async()=>{},sha256:()=>fixedSHA,packageSVG:(svg:string,controls:{signal:AbortSignal;timeoutMs:number})=>runHeavyWork('svg-fonts',{svg,fontFile:resolve(resolveRuntimeAssets().fontRoot,RUNTIME_FONT_FILE)},controls),transferSVGProof}),run=renderer.renderTracked(project)
 child.emit('message',{ok:true,value:raw});child.finish();const rendered=await run.result;await run.quiescence
 assert.equal(readVerifiedSVG(rendered),rendered.svg);assert.equal(readVerifiedSVG({...rendered}),undefined);assert.notEqual(rendered.svg,raw.svg);await renderer.close()
})

test('cancellation returns immediately but retains slot until child close and ignores late success',async()=>{
 const f=fixture(),controller=new AbortController(),run=f.renderer.renderTracked(project,{signal:controller.signal});controller.abort()
 await assert.rejects(run.result,{code:'ABORTED'});assert.ok(f.child.sent.some((message:any)=>message.type==='cancel'));await assert.rejects(f.renderer.render(project),{code:'RENDERER_BUSY'})
 f.child.emit('message',{ok:true,value:value()});f.child.finish();await run.quiescence;assert.equal(f.calls,1);await f.renderer.close()
})

test('child SVG font failure reports safe stage only after OS close and tree verification',async()=>{
 const events:unknown[]=[],evidence:unknown[]=[],tree=defer(),f=fixture(()=>tree.promise,200,events,evidence),run=f.renderer.renderTracked(project)
 const childEvidence={stages:{modelRestore:'succeeded',svgFonts:'failed',svgFontsError:'HEAVY_WORK_MEMORY_LOW',svgFontsSettled:true}}
 f.child.emit('message',{ok:false,code:'HEAVY_WORK_MEMORY_LOW',evidence:childEvidence});await turn();assert.deepEqual(events,[]);assert.deepEqual(evidence,[])
 f.child.finish(1);await turn();assert.deepEqual(events,[{phase:'child-close',exitCode:1,exitSignal:null}]);assert.deepEqual(evidence,[])
 tree.resolve();await assert.rejects(run.result,{code:'HEAVY_WORK_MEMORY_LOW'});await run.quiescence
 assert.deepEqual(evidence,[childEvidence]);assert.deepEqual(events,[{phase:'child-close',exitCode:1,exitSignal:null},{phase:'tree-confirmed'},{phase:'result-failed',code:'HEAVY_WORK_MEMORY_LOW'}]);await f.renderer.close()
})

test('parent SVG admission failure is attributed after renderer child cleanup',async()=>{
 const events:unknown[]=[],f=fixture(async()=>{},200,events,undefined,async()=>{throw Object.assign(Error('low'),{code:'HEAVY_WORK_MEMORY_LOW'})}),run=f.renderer.renderTracked(project)
 f.child.emit('message',{ok:true,value:value(),evidence:{stages:{svgFonts:'deferred-to-parent'}}});f.child.finish();await assert.rejects(run.result,{code:'HEAVY_WORK_MEMORY_LOW'});await run.quiescence
 assert.deepEqual(events,[{phase:'child-close',exitCode:0,exitSignal:null},{phase:'tree-confirmed'},{phase:'parent-svg-fonts-start'},{phase:'parent-svg-fonts-failed',code:'HEAVY_WORK_MEMORY_LOW'},{phase:'parent-svg-fonts-settled'},{phase:'result-failed',code:'HEAVY_WORK_MEMORY_LOW'}]);assert.equal(describeProbeExportFailure('HEAVY_WORK_MEMORY_LOW',{},events).stage,'parent-svg-fonts');await f.renderer.close()
})

test('diagnostic callback exceptions cannot change successful rendering',async()=>{
 const child=new FakeChild(),renderer=createCDPChildRenderer({spawnChild:()=>child,verifyTree:async()=>{},sha256:()=>fixedSHA,packageSVG:async(svg:string)=>({svg}),transferSVGProof:()=>{},onOutcome:()=>{throw Error('diagnostic failure')},onEvidence:()=>{throw Error('diagnostic failure')}}),run=renderer.renderTracked(project)
 child.emit('message',{ok:true,value:value(),evidence:{stages:{}}});child.finish();assert.equal((await run.result).width,12);await run.quiescence;await renderer.close()
})

test('unverified descendants poison the renderer and close reports failure',async()=>{
 const f=fixture(async()=>{throw Error('unknown descendants')}),run=f.renderer.renderTracked(project)
 f.child.emit('message',{ok:true,value:value()});f.child.finish();await assert.rejects(run.result,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(run.quiescence,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(f.renderer.render(project),{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(f.renderer.close(),{code:'VIEWER_CLEANUP_UNCERTAIN'})
})

test('stuck cancelled child produces bounded fail-closed result',async()=>{
 const f=fixture(async()=>{},20),controller=new AbortController(),run=f.renderer.renderTracked(project,{signal:controller.signal});controller.abort()
 await assert.rejects(run.result,{code:'ABORTED'});await assert.rejects(run.quiescence,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(f.renderer.close(),{code:'VIEWER_CLEANUP_UNCERTAIN'});f.child.finish()
})

test('fixed-sample admission rejects unapproved options without a child',async()=>{
 const f=fixture();for(const options of [{scale:0.5},{background:'transparent'}]){const run=f.renderer.renderTracked(project,options);await assert.rejects(run.result,{code:'VIEWER_PROBE_UNSUPPORTED'});await run.quiescence}assert.equal(f.calls,0);await f.renderer.close()
})

test('technical adapter only admits the pinned size and SHA and keeps cleanup gating',async()=>{
 const techSHA='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980',child=new FakeChild(),tree=defer();let spawns=0
 const renderer=createCDPChildRenderer({technical:true,spawnChild:()=>{spawns++;return child},verifyTree:()=>tree.promise,sha256:()=>techSHA,packageSVG:async(svg:string)=>({svg}),transferSVGProof:()=>{}})
 const wrong=renderer.renderTracked(project);await assert.rejects(wrong.result,{code:'VIEWER_PROBE_UNSUPPORTED'});await wrong.quiescence;assert.equal(spawns,0)
 const run=renderer.renderTracked({rendering:{engine:{xml:'x'.repeat(85521)}}}),raw=value(),large=Buffer.alloc(250*1024);raw.png.copy(large);raw.png=large
 let done=false;void run.result.then(()=>{done=true});child.emit('message',{ok:true,value:raw});child.finish();await turn();assert.equal(done,false);tree.resolve()
 assert.equal((await run.result).png.length,250*1024);await run.quiescence;await renderer.close()
 const invalid=createCDPChildRenderer({technical:true,spawnChild:()=>{throw Error('should not spawn')},verifyTree:async()=>{},sha256:()=>fixedSHA,packageSVG:async(svg:string)=>({svg}),transferSVGProof:()=>{}})
 const rejected=invalid.renderTracked({rendering:{engine:{xml:'x'.repeat(85521)}}});await assert.rejects(rejected.result,{code:'VIEWER_PROBE_UNSUPPORTED'});await rejected.quiescence;await invalid.close()
})

test('parent restore uses the fixed snapshot and real captured model only after child tree exit',async()=>{
 const sha='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980',child=new FakeChild(),tree=defer(),calls:string[]=[]
 const project={rendering:{engine:{xml:'x'.repeat(85521)}},content:{title:'original'}}
 const renderer=createCDPChildRenderer({technical:true,parentRestore:true,spawnChild:()=>child,verifyTree:()=>tree.promise,sha256:()=>sha,restoreModel:async(snapshot:any,model:string)=>{calls.push(snapshot.content.title+':'+model);return {xml:'<restored/>'}},packageSVG:async(svg:string)=>{calls.push('package');return {svg}},transferSVGProof:()=>calls.push('proof')})
 const run=renderer.renderTracked(project);project.content.title='changed'
 const raw={...value(),model:'<captured/>',nativeXML:'<untrusted/>'};child.emit('message',{ok:true,value:raw});child.finish();await turn();assert.deepEqual(calls,[])
 tree.resolve();const rendered=await run.result;await run.quiescence
 assert.deepEqual(calls,['original:<captured/>','package','proof']);assert.equal(rendered.nativeXML,'<restored/>');assert.equal(Object.hasOwn(rendered,'model'),false);await renderer.close()
})

test('parent restore rejects malformed or tampered captured model without packaging',async()=>{
 const sha='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980',project={rendering:{engine:{xml:'x'.repeat(85521)}}}
 for(const model of [undefined,'x'.repeat(1024*1024+1),'<tampered/>']){
  const child=new FakeChild();let packaging=0
  const renderer=createCDPChildRenderer({technical:true,parentRestore:true,spawnChild:()=>child,verifyTree:async()=>{},sha256:()=>sha,restoreModel:async()=>{throw Object.assign(Error('invalid'),{code:'VIEWER_MODEL_UNSUPPORTED'})},packageSVG:async()=>{packaging++;return {svg:'<svg/>'}},transferSVGProof:()=>{}})
  const run=renderer.renderTracked(project);child.emit('message',{ok:true,value:{...value(),model}});child.finish();await assert.rejects(run.result,{code:model==='<tampered/>'?'VIEWER_MODEL_UNSUPPORTED':'VIEWER_CHILD_PROTOCOL'});await run.quiescence;assert.equal(packaging,0);await renderer.close()
 }
})

test('cancellation during parent restore rejects promptly but quiescence waits and skips package',async()=>{
 const sha='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980',child=new FakeChild(),restore=defer(),entered=defer(),controller=new AbortController();let packaging=0
 const renderer=createCDPChildRenderer({technical:true,parentRestore:true,spawnChild:()=>child,verifyTree:async()=>{},sha256:()=>sha,restoreModel:async()=>{entered.resolve();return restore.promise},packageSVG:async()=>{packaging++;return {svg:'<svg/>'}},transferSVGProof:()=>{}})
 const run=renderer.renderTracked({rendering:{engine:{xml:'x'.repeat(85521)}}},{signal:controller.signal});child.emit('message',{ok:true,value:{...value(),model:'<model/>'}});child.finish();await entered.promise;controller.abort();await assert.rejects(run.result,{code:'ABORTED'})
 let quiet=false;void run.quiescence.then(()=>{quiet=true});await turn();assert.equal(quiet,false);restore.resolve({xml:'<restored/>'});await run.quiescence;assert.equal(packaging,0);await renderer.close()
})

test('fixed SVG download enforces exact URL, authentication, size and digest without buffering',async()=>{
 const data=Buffer.from('<svg>fixed</svg>'),base='http://127.0.0.1:4321',jobId='job-1',token='fixed-token',expected={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')},url=base+'/cloud-api/teams/probe-team/studio-api/native/exports/'+jobId+'/files/svg'
 const fetchImpl=async(actual:string,options:any)=>{assert.equal(actual,url);assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+token);return new Response(data,{headers:{'content-length':String(data.length)}})}
 assert.deepEqual(await checkFixedSVGDownload({url,base,jobId,token,expected,fetchImpl}),{...expected,delivery:'authenticated-url'})
 for(const bad of [url+'?x=1',url.replace('127.0.0.1','localhost'),url+'/extra'])await assert.rejects(checkFixedSVGDownload({url:bad,base,jobId,token,expected,fetchImpl}),/MCP_ARTIFACT_URL_INVALID/)
 await assert.rejects(checkFixedSVGDownload({url,base,jobId,token,expected:{...expected,sha256:'0'.repeat(64)},fetchImpl}),/MCP_ARTIFACT_MISMATCH/)
 await assert.rejects(checkFixedSVGDownload({url,base,jobId,token,expected,fetchImpl:async()=>new Response(data,{headers:{'content-length':'1'}})}),/MCP_ARTIFACT_MISMATCH/)
 await assert.rejects(checkFixedSVGDownload({url,base,jobId,token,expected,fetchImpl:async()=>new Response('bad',{status:403})}),/MCP_ARTIFACT_DOWNLOAD_FAILED/)
 await assert.rejects(checkFixedSVGDownload({url,base,jobId,token,expected:{...expected,bytes:2*1024*1024+1},fetchImpl}),/MCP_ARTIFACT_INVALID/)
})

test('oversized SVG must be omitted from resource links and rejected by the MCP SDK',async()=>{
 const uri='flymind://exports/fixed/1/job/svg',bytes=1827882,limits={readable:false,bytes,maxInlineBytes:8*1024*1024}
 const client={readResource:async()=>{throw Object.assign(Error('too large'),{code:-32001,data:{code:'MCP_RESOURCE_TOO_LARGE'}})}}
 await expectFixedSVGInlineRejection(client,uri,limits,[],bytes)
 await assert.rejects(expectFixedSVGInlineRejection(client,uri,{...limits,readable:true},[],bytes),/MCP_INLINE_BUDGET_INVALID/)
 await assert.rejects(expectFixedSVGInlineRejection(client,uri,limits,[{type:'resource_link',uri}],bytes),/MCP_INLINE_BUDGET_INVALID/)
 await assert.rejects(expectFixedSVGInlineRejection({readResource:async()=>({})},uri,limits,[],bytes),/MCP_INLINE_BUDGET_INVALID/)
 await assert.rejects(expectFixedSVGInlineRejection({readResource:async()=>{throw Error('network')}},uri,limits,[],bytes),/MCP_INLINE_BUDGET_INVALID/)
})
