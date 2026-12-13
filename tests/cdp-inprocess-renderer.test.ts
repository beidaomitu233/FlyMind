import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {technicalReferenceContent} from '../src/drawing/core/technical-sample'
import {createInProcessCDPRenderer} from '../scripts/probes/cdp-inprocess-renderer.mjs'
import {selectSampleSubsetFonts,selectSampleSubsetFontsCooperative,technicalSampleText} from '../scripts/probes/cdp-viewer-page.mjs'

const sha='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980',makeProject=()=>({rendering:{engine:{xml:'x'.repeat(85521)}},content:{title:'before'}})
const defer=()=>{let resolve!:(value?:any)=>void,reject!:(value:unknown)=>void;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const turn=()=>new Promise(resolve=>setImmediate(resolve))
const raw=()=>({model:'<captured/>',svg:'<svg/>',png:Buffer.alloc(24),width:12,height:8,scale:1,runtime:{},timings:{},warnings:[]})

test('same-process renderer waits for browser close, then restores fixed snapshot and worker',async()=>{
 const running=defer(),closing=defer(),packaging=defer(),calls:string[]=[],project=makeProject()
 const renderer=createInProcessCDPRenderer({driver:{create:()=>({render:async()=>running.promise,close:async()=>{calls.push('close');await closing.promise}})},sha256:()=>sha,restoreModel:async(snapshot:any,model:string)=>{calls.push(snapshot.content.title+model);return {xml:'<restored/>'}},packageSVG:async()=>{calls.push('worker');return packaging.promise},transferSVGProof:()=>calls.push('proof')})
 const run=renderer.renderTracked(project);project.content.title='after';running.resolve(raw());await turn();assert.deepEqual(calls,['close'])
 closing.resolve();await turn();assert.deepEqual(calls,['close','before<captured/>','worker']);let quiet=false;void run.quiescence.then(()=>{quiet=true});await turn();assert.equal(quiet,false)
 packaging.resolve({svg:'<packaged/>'});assert.equal((await run.result).nativeXML,'<restored/>');await run.quiescence;assert.deepEqual(calls,['close','before<captured/>','worker','proof']);await renderer.close()
})

test('cancellation rejects promptly while browser cleanup retains the slot',async()=>{
 const closing=defer(),controller=new AbortController();let releases=0
 const driver={create:()=>({render:(_p:unknown,signal:AbortSignal)=>new Promise((_yes,no)=>signal.addEventListener('abort',()=>no(signal.reason),{once:true})),close:async()=>{releases++;await closing.promise}})}
 const renderer=createInProcessCDPRenderer({driver,sha256:()=>sha,restoreModel:async()=>({xml:'<x/>'}),packageSVG:async()=>({svg:'<x/>'}),transferSVGProof:()=>{}})
 const run=renderer.renderTracked(makeProject(),{signal:controller.signal});controller.abort();await assert.rejects(run.result,{code:'ABORTED'});await turn();assert.equal(releases,1)
 await assert.rejects(renderer.render(makeProject()),{code:'RENDERER_BUSY'});let quiet=false;void run.quiescence.then(()=>{quiet=true});await turn();assert.equal(quiet,false);closing.resolve();await run.quiescence;await renderer.close()
})

test('unconfirmed browser cleanup poisons the renderer and prevents worker',async()=>{
 let workers=0;const renderer=createInProcessCDPRenderer({driver:{create:()=>({render:async()=>raw(),close:async()=>{throw Error('unknown tree')}})},sha256:()=>sha,restoreModel:async()=>({xml:'<x/>'}),packageSVG:async()=>{workers++;return {svg:'<x/>'}},transferSVGProof:()=>{}})
 const run=renderer.renderTracked(makeProject());await assert.rejects(run.result,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(run.quiescence,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(renderer.render(makeProject()),{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(renderer.close(),{code:'VIEWER_CLEANUP_UNCERTAIN'});assert.equal(workers,0)
})

test('late model failure and worker cancellation never publish or release early',async()=>{
 const pending=defer(),entered=defer(),controller=new AbortController();let proof=0
 const renderer=createInProcessCDPRenderer({driver:{create:()=>({render:async()=>raw(),close:async()=>{}})},sha256:()=>sha,restoreModel:async()=>({xml:'<x/>'}),packageSVG:async()=>{entered.resolve();return pending.promise},transferSVGProof:()=>{proof++}})
 const run=renderer.renderTracked(makeProject(),{signal:controller.signal});await entered.promise;controller.abort();await assert.rejects(run.result,{code:'ABORTED'});let quiet=false;void run.quiescence.then(()=>{quiet=true});await turn();assert.equal(quiet,false);pending.resolve({svg:'<late/>'});await run.quiescence;assert.equal(proof,0);await renderer.close()
 const bad=createInProcessCDPRenderer({driver:{create:()=>({render:async()=>raw(),close:async()=>{}})},sha256:()=>sha,restoreModel:async()=>{throw Object.assign(Error('bad'),{code:'VIEWER_MODEL_UNSUPPORTED'})},packageSVG:async()=>{throw Error('must not run')},transferSVGProof:()=>{}})
 const rejected=bad.renderTracked(makeProject());await assert.rejects(rejected.result,{code:'VIEWER_MODEL_UNSUPPORTED'});await rejected.quiescence;await bad.close()
})

test('cooperative font selection yields to event loop and preserves exact selection and cancellation',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),text=technicalSampleText(technicalReferenceContent('memory-technical'))
 let yielded=false;setImmediate(()=>{yielded=true});const actual=await selectSampleSubsetFontsCooperative(manifest,text,true);assert.equal(yielded,true);assert.deepEqual(actual,selectSampleSubsetFonts(manifest,text,true))
 const controller=new AbortController(),pending=selectSampleSubsetFontsCooperative(manifest,text,true,controller.signal);setImmediate(()=>controller.abort(Error('cancelled')));await assert.rejects(pending,/cancelled/)
})
