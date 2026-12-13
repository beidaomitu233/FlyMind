import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {DOMParser} from '@xmldom/xmldom'
import {createViewerProbeRenderer,rejectAfterProbeOpenCleanup} from '../scripts/probes/linux-viewer-export-renderer.mjs'
import {buildFixedSubsetCSS,diagnoseFixedSVGFonts,startProbePressureMonitor} from '../scripts/probes/linux-viewer-export-driver.mjs'

const fixedSHA = 'c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3'
const project = {rendering:{engine:{xml:'isolated synthetic fixture'}}}
const defer = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b }); return {promise,resolve,reject} }
const turn = () => new Promise(resolve => setImmediate(resolve))
const renderer = (driver, cleanupMs=200) => createViewerProbeRenderer({driver,sha256:() => fixedSHA,cleanupMs})

test('success closes viewer before packaging, and quiescence includes packaging', async () => {
 const packaging=defer(), events=[]
 const r=renderer({async open(){events.push('open');return {async capture(){events.push('capture');return 'capture'},async close(){events.push('close')}}},async package(){events.push('package');return packaging.promise}})
 const run=r.renderTracked(project); await turn(); assert.deepEqual(events,['open','capture','close','package'])
 let settled=false; void run.quiescence.then(() => {settled=true}); await turn(); assert.equal(settled,false)
 packaging.resolve('result'); assert.equal(await run.result,'result'); await run.quiescence; await r.close()
})

test('abort returns promptly but late capture and close retain slot', async () => {
 const capture=defer(), closed=defer(), entered=defer()
 const r=renderer({async open(){return {async capture(){entered.resolve();return capture.promise},async close(){return closed.promise}}},async package(){assert.fail('late result must not package')}})
 const ac=new AbortController(), run=r.renderTracked(project,{signal:ac.signal}); await entered.promise; ac.abort()
 await assert.rejects(run.result,{code:'ABORTED'})
 await assert.rejects(r.render(project),{code:'RENDERER_BUSY'})
 let settled=false; void run.quiescence.then(() => {settled=true}); capture.resolve('late'); await turn(); assert.equal(settled,false)
 closed.resolve(); await run.quiescence; await r.close()
})

test('late browser open is closed before quiescence', async () => {
 const opening=defer(), closed=defer(), entered=defer()
 const r=renderer({async open(){entered.resolve();return opening.promise},async package(){assert.fail('must not package')}})
 const ac=new AbortController(), run=r.renderTracked(project,{signal:ac.signal}); await entered.promise; ac.abort(); await assert.rejects(run.result,{code:'ABORTED'})
 opening.resolve({capture(){assert.fail('late capture')},async close(){await closed.promise}}); await turn()
 await assert.rejects(r.render(project),{code:'RENDERER_BUSY'}); closed.resolve(); await run.quiescence; await r.close()
})

test('open failure after verified cleanup preserves error and releases the slot', async () => {
 const cleanup=defer(),started=defer(),original=Object.assign(Error('font error'),{code:'VIEWER_FONT_INVALID'});let calls=0
 const r=renderer({async open(){calls++;started.resolve();return rejectAfterProbeOpenCleanup(()=>cleanup.promise,original)},async package(){assert.fail('must not package')}})
 const run=r.renderTracked(project);await started.promise;await assert.rejects(r.render(project),{code:'RENDERER_BUSY'})
 let settled=false;void run.quiescence.then(()=>{settled=true});await turn();assert.equal(settled,false)
 cleanup.resolve();await assert.rejects(run.result,error=>error===original);await run.quiescence
 const retry=r.renderTracked(project);await assert.rejects(retry.result,error=>error===original);await retry.quiescence;assert.equal(calls,2);await r.close()
})

test('unverified open rejection and failed cleanup remain fail-closed', async () => {
 for(const withCleanup of [false,true]){
  const original=Object.assign(Error('open failed'),{code:'OPEN_FAILED',cleaned:true})
  const r=renderer({async open(){if(withCleanup)return rejectAfterProbeOpenCleanup(async()=>{throw Error('cleanup failed')},original);throw original},async package(){assert.fail('must not package')}})
  const run=r.renderTracked(project);await assert.rejects(run.result);await assert.rejects(run.quiescence,{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(r.render(project),{code:'VIEWER_CLEANUP_UNCERTAIN'});await assert.rejects(r.close(),{code:'VIEWER_CLEANUP_UNCERTAIN'})
 }
})

test('rejects a resource failure observed while closing before packaging', async () => {
 let unsafe=false
 const r=renderer({async open(){return {async capture(){return 'capture'},async close(){unsafe=true},assertSafe(){if(unsafe)throw Object.assign(Error('blocked'),{code:'VIEWER_RESOURCE_ERROR'})}}},async package(){assert.fail('must not package unsafe output')}})
 const run=r.renderTracked(project);await assert.rejects(run.result,{code:'VIEWER_RESOURCE_ERROR'});await run.quiescence;await r.close()
})

test('failed or hanging cleanup poisons admission and close reports it', async () => {
 for (const hanging of [false,true]) {
  const stuck=defer(), entered=defer(), ac=new AbortController()
  const r=renderer({async open(){return {async capture(){entered.resolve();return stuck.promise},async close(){if(hanging)return new Promise(()=>{});throw Error('close failed')}}},async package(){assert.fail('must not package')}},20)
  const run=r.renderTracked(project,{signal:ac.signal}); await entered.promise; ac.abort(); await assert.rejects(run.result,{code:'ABORTED'}); stuck.resolve()
  await assert.rejects(run.quiescence,{code:'VIEWER_CLEANUP_UNCERTAIN'}); await assert.rejects(r.render(project),{code:'VIEWER_CLEANUP_UNCERTAIN'}); await assert.rejects(r.close(),{code:'VIEWER_CLEANUP_UNCERTAIN'})
 }
})

test('rejects unsupported and pre-cancelled requests before opening', async () => {
 const r=renderer({open(){assert.fail('must not open')},package(){assert.fail('must not package')}})
 for (const options of [{background:'transparent'},{scale:0.5}]) {const run=r.renderTracked(project,options);await assert.rejects(run.result,{code:'VIEWER_PROBE_UNSUPPORTED'});await run.quiescence}
 const ac=new AbortController();ac.abort();const run=r.renderTracked(project,{signal:ac.signal});await assert.rejects(run.result,{code:'ABORTED'});await run.quiescence;await r.close()
})

test('cancellation during memory admission cannot create a late timer', async () => {
 const memory=defer(), ac=new AbortController();let created=0
 const starting=startProbePressureMonitor(() => memory.promise,ac.signal,() => assert.fail('unexpected pressure'),{setInterval(){created++;return {}},clearInterval(){}})
 ac.abort(Object.assign(Error('cancelled'),{code:'ABORTED'}));memory.resolve(600*1024*1024)
 await assert.rejects(starting,{code:'ABORTED'});assert.equal(created,0)
})

test('pressure timer stops and waits for an in-flight sample', async () => {
 const sample=defer(),ac=new AbortController();let callback,cleared=0,reads=0,aborts=0
 const stop=await startProbePressureMonitor(() => ++reads===1?Promise.resolve(600*1024*1024):sample.promise,ac.signal,() => {aborts++},{setInterval(fn){callback=fn;return {}},clearInterval(){cleared++}})
 callback();let settled=false;const closing=stop().then(() => {settled=true});await turn();assert.equal(settled,false);sample.resolve(0);await closing;assert.equal(cleared,1);assert.equal(aborts,0)
})

test('fixed subset accepts larger unselected manifest entries but verifies selected fonts', async () => {
 const fontRoot=fileURLToPath(new URL('../resources/fonts/',import.meta.url))
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8'))
 assert.ok(manifest.files.some(item=>item.bytes>256*1024))
 const css=await buildFixedSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC');assert.equal((css.match(/@font-face/g)??[]).length,5)
 const badHash=structuredClone(manifest);badHash.files.find(item=>item.file==='FlyMindCJKWeb-core.woff2').sha256='0'.repeat(64)
 await assert.rejects(buildFixedSubsetCSS(badHash,fontRoot,'Noto Sans CJK SC'),{code:'VIEWER_FONT_INVALID'})
 const oversized=structuredClone(manifest);oversized.files.find(item=>item.file==='FlyMindCJKWeb-core.woff2').bytes=300000
 await assert.rejects(buildFixedSubsetCSS(oversized,fontRoot,'Noto Sans CJK SC'),{code:'VIEWER_FONT_INVALID'})
})

test('font fallback diagnostics count causes without emitting SVG text', () => {
 const svg='<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;justify-content:unsafe flex-start">synthetic-private-字</div></foreignObject><style>.x:before{content:"x"}</style><text style="text-transform:uppercase">a</text><textarea>ignored</textarea></svg>'
 const counts=diagnoseFixedSVGFonts(svg,DOMParser,()=>undefined,{files:[]})
 assert.equal(counts.productionReturnedCharacters,false);assert.equal(counts.cssContentMatches,2);assert.equal(counts.cssJustifyContentMatches,1);assert.equal(counts.cssTextTransformMatches,1);assert.equal(counts.formElements,1)
 assert.equal(JSON.stringify(counts).includes('synthetic-private'),false);assert.equal(JSON.stringify(counts).includes('字'),false)
 const simple=diagnoseFixedSVGFonts('<svg><text>AB</text></svg>',DOMParser,()=>new Set([65,66]),{files:[{unicodeRange:'U+41'}]})
 assert.equal(simple.productionReturnedCharacters,true);assert.equal(simple.uncoveredCharacters,1)
})
