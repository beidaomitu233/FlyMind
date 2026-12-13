import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import {readFile} from 'node:fs/promises'
import {createCDPFrameDecoder} from '../server/rendering/cdp-frames'
import {createEditorCDPClient} from '../scripts/probes/cdp-editor-client.mjs'

test('CDP decoder failure diagnostics classify failures without retaining payload',()=>{
 for(const [chunks,cause] of [
  [[Buffer.from('x'.repeat(2*1024*1024)),Buffer.from('x')],'decoder-budget'],
  [[Buffer.from('not-json-sensitive\0')],'decoder-invalid-frame'],
  [[Buffer.from(JSON.stringify({method:12,private:'sensitive'})+'\0')],'invalid-event-shape'],
  [[Buffer.from(JSON.stringify({method:'Fake.event',private:'sensitive'})+'\0')],'event-handler-threw']
 ] as const){
  const readable=new PassThrough(),writable=new PassThrough();let error:any
  const client=createEditorCDPClient({readable,writable,createDecoder:createCDPFrameDecoder,onEvent:()=>{throw Error('sensitive')},onFailure:(value:Error)=>{error=value}})
  for(const chunk of chunks)readable.write(chunk)
  assert.equal(error.code,'CDP_PROTOCOL_FAILED');assert.equal(error.diagnostic.cause,cause)
  assert.equal(error.diagnostic.limitBytes,2*1024*1024);assert.doesNotMatch(JSON.stringify(error.diagnostic),/sensitive/)
  assert.ok(Number.isSafeInteger(error.diagnostic.bufferedBytes));assert.ok(Number.isSafeInteger(error.diagnostic.chunkBytes))
  client.close();readable.destroy();writable.destroy()
 }
})

test('fixed complex inbound limit stays bounded at 4 MiB and outbound remains 2 MiB',async()=>{
 const four=4*1024*1024,two=2*1024*1024
 const source=await readFile('scripts/probes/linux-cdp-editor.mjs','utf8')
 assert.match(source,/technical=sample==='complex';if\(technical&&\(!chromeZero\|\|!subset\|\|process\.env\.FLYMIND_CDP_TECHNICAL!=='1'\)\)/)
 assert.match(source,/\.\.\.\(technical\?\{inboundLimit:4\*MiB,fixedTechnicalPNGException:true\}:\{\}\)/)
 const make=()=>{const readable=new PassThrough(),writable=new PassThrough(),seen:any[]=[];let failure:any;const client=createEditorCDPClient({readable,writable,createDecoder:createCDPFrameDecoder,inboundLimit:four,onEvent:(event:unknown)=>seen.push(event),onFailure:(error:Error)=>{failure=error}});return {readable,writable,seen,client,get failure(){return failure},close(){client.close();readable.destroy();writable.destroy()}}}
 for(const size of [four,four+1]){const f=make();try{const prefix='{"method":"Fake.event","data":"',suffix='"}\0',payload=Buffer.from(prefix+'z'.repeat(size-Buffer.byteLength(prefix)-Buffer.byteLength(suffix))+suffix);for(let offset=0;offset<payload.length;offset+=65536)f.readable.write(payload.subarray(offset,offset+65536));if(size===four){assert.equal(f.failure,undefined);assert.equal(f.seen.length,1)}else{assert.equal(f.failure.code,'CDP_PROTOCOL_FAILED');assert.equal(f.failure.diagnostic.cause,'decoder-budget');assert.equal(f.failure.diagnostic.limitBytes,four);assert.doesNotMatch(JSON.stringify(f.failure.diagnostic),/zzzz/)} }finally{f.close()}}
 const f=make();try{await assert.rejects(f.client.send('Runtime.evaluate',{expression:'x'.repeat(two)}),{code:'CDP_MESSAGE_LIMIT'})}finally{f.close()}
 const input=new PassThrough(),output=new PassThrough();try{assert.throws(()=>createEditorCDPClient({readable:input,writable:output,createDecoder:createCDPFrameDecoder,inboundLimit:four+1}),{code:'CDP_PROBE_CONFIG'})}finally{input.destroy();output.destroy()}
})
