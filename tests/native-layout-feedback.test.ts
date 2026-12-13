import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'

// Source-level harness: configureLayout is extracted verbatim and driven with a
// controlled context. The contract under test is the preview-confirmed layout
// flow: pendingRendering carries the immutable LayoutRequest (same requestId
// across retries) and feedback must cover first paint through final paint.
const source=await readFile(new URL('../src/drawing/ui/NativeStudio.vue',import.meta.url),'utf8')
const start=source.indexOf('async function configureLayout('),end=source.indexOf('\nasync function groupSelection(',start)
assert.ok(start>=0&&end>start)
const script=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
const ref=(value:unknown)=>({value})
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
function fixture(failure?:Error){
 const events:string[]=[],firstPaint=deferred(),lastPaint=deferred(),merge=deferred()
 const record={revision:2,document:{content:{title:'same content'},rendering:{engine:{xml:'new XML'},preferences:{orientation:'horizontal'}}}}
 const session={diagramId:'diagram-a',flush:async()=>{events.push('flush')},snapshot:()=>({baseRevision:2}),adoptCommitted:async()=>{events.push('adopt')}}
 const input={rendering:{relayout:true,orientation:'horizontal'},expectedRevision:2,requestId:'stable-request'}
 let paints=0
 const context:any={session,client:{configureRendering:async(id:string,request:unknown)=>{events.push('request');assert.equal(id,'diagram-a');assert.deepEqual(request,input);if(failure)throw failure;return record}},host:ref({mergeXML:async()=>{events.push('merge');await merge.promise},captureXML:async()=>{events.push('captureXML');return 'captured XML'}}),pendingContent:undefined,pendingRendering:{id:'diagram-a',input,beforeXML:'before XML'},ready:ref(true),busy:ref(false),layoutEnabled:ref(true),layoutLoading:ref(false),layoutLoadingLabel:ref(''),sessionKey:ref('root:session-a'),identitySuspended:ref(false),viewDisposed:false,timer:undefined,clearTimeout,saveTask:undefined,crypto:{randomUUID:()=> 'stable-request'},orientation:ref('vertical'),propertyContent:ref(undefined),message:ref(''),rememberChange:(change:unknown)=>{events.push('remember')},refreshList:async()=>{events.push('list')},fail:(e:Error)=>{events.push('error:'+e.message)},NativeApiError:class extends Error{},paintViewport:()=>{events.push('paint');return ++paints===1?firstPaint.promise:lastPaint.promise}}
 const configure=runInNewContext(script+'\nconfigureLayout',context) as ()=>Promise<void>
 return {context,events,firstPaint,lastPaint,merge,configure,input}
}
const drain=async()=>{for(let i=0;i<12;i++)await Promise.resolve()}

test('explicit layout paints feedback before capture and keeps it through load ACK and final paint',async()=>{
 const f=fixture(),task=f.configure()
 assert.equal(f.context.layoutLoading.value,true);assert.match(f.context.layoutLoadingLabel.value,/横向/);assert.deepEqual(f.events,['paint'])
 // A second click during the pending operation performs no second request.
 await f.configure();assert.deepEqual(f.events,['paint'])
 f.firstPaint.resolve();await drain();assert.deepEqual(f.events,['paint','request','merge']);assert.equal(f.context.layoutLoading.value,true)
 f.merge.resolve();await drain();assert.ok(f.events.includes('captureXML'));assert.ok(f.events.includes('adopt'));assert.equal(f.context.layoutLoading.value,true);assert.equal(f.context.pendingRendering?.input.requestId,'stable-request')
 f.lastPaint.resolve();await task
 assert.equal(f.context.layoutLoading.value,false);assert.equal(f.context.busy.value,false);assert.equal(f.context.pendingRendering,undefined);assert.equal(f.context.orientation.value,'horizontal');assert.ok(f.events.includes('list'))
})

test('uncertain layout failure clears feedback and retries the original request without another save',async()=>{
 const f=fixture(new Error('network uncertain')),task=f.configure()
 f.firstPaint.resolve();await task
 assert.equal(f.context.layoutLoading.value,false);assert.equal(f.context.busy.value,false);assert.equal(f.context.pendingRendering?.input.requestId,'stable-request')
 assert.ok(!f.events.includes('adopt'))
 const captures=f.events.filter(e=>e==='captureXML').length
 f.context.client.configureRendering=async()=>{f.events.push('request');throw new Error('still uncertain')}
 const retry=f.configure();f.firstPaint.resolve();f.lastPaint.resolve()
 // The retry reuses the same immutable request; no extra capture/save happens
 // before the server round-trip, and the pending request survives for another try.
 await retry.catch(()=>{})
 await drain()
 assert.equal(f.events.filter(e=>e==='request').length,2)
 assert.equal(f.context.pendingRendering?.input.requestId,'stable-request');assert.equal(f.context.layoutLoading.value,false)
 assert.equal(f.events.filter(e=>e==='captureXML').length,captures)
})

test('leaving during the first paint cannot start a layout write',async()=>{
 const f=fixture(),task=f.configure();f.context.viewDisposed=true;f.firstPaint.resolve();await task
 assert.deepEqual(f.events,['paint']);assert.equal(f.context.layoutLoading.value,false);assert.equal(f.context.busy.value,false)
 assert.ok(!f.events.includes('request'))
})
