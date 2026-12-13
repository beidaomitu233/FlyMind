import {test} from 'node:test'
import assert from 'node:assert/strict'
import {emitViewportOpenMetric,VIEWPORT_OPEN_METRIC_EVENT,type ViewportOpenMetric} from '../src/drawing/ui/viewport-metrics'

test('viewport open metrics are privacy-safe timestamped browser events',()=>{
 const original=(globalThis as {window?:unknown}).window
 const events:ViewportOpenMetric[]=[]
 ;(globalThis as {window?:unknown}).window={dispatchEvent:(event:Event)=>{events.push((event as CustomEvent<ViewportOpenMetric>).detail);return true}}
 try{
  emitViewportOpenMetric({name:'prepare-start',sessionKey:'root:session',engineKey:'engine',reused:true,warm:false,slots:2})
  assert.equal(events.length,1)
  assert.equal(events[0].sessionKey,'root:session')
  assert.equal(events[0].engineKey,'engine')
  assert.equal(events[0].reused,true)
  assert.equal(typeof events[0].at,'number')
  assert.ok(events[0].at>=0)
  assert.deepEqual(Object.keys(events[0]).sort(),['at','engineKey','name','reused','sessionKey','slots','warm'].sort())
  const serialized=JSON.stringify(events[0])
  assert.ok(!serialized.includes('mxGraphModel')&&!serialized.includes('initialXML')&&!serialized.includes('title'))
 }finally{
  if(original===undefined)delete (globalThis as {window?:unknown}).window
  else (globalThis as {window?:unknown}).window=original
 }
 assert.equal(VIEWPORT_OPEN_METRIC_EVENT,'flymind:viewport-open-metric')
})
