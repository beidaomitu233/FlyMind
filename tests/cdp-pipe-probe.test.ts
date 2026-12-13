import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import {createCDPFrameDecoder} from '../server/rendering/cdp-frames'
import {createProbeCDPClient} from '../scripts/probes/cdp-pipe-client.mjs'

function fixture(limit=65536){
 const readable=new PassThrough(),writable=new PassThrough(),out:Buffer[]=[]
 writable.on('data',(chunk:Buffer)=>out.push(chunk))
 const client=createProbeCDPClient({readable,writable,createDecoder:createCDPFrameDecoder,frameLimit:limit})
 return {client,readable,out,close(){client.close();readable.destroy();writable.destroy()}}
}

test('private pipe dispatches fragmented JSON and only accepts fixed commands',async()=>{
 const f=fixture()
 try{
  const reply=f.client.send('Browser.getVersion'),wire=Buffer.concat(f.out).toString('utf8')
  assert.deepEqual(JSON.parse(wire.slice(0,-1)),{id:1,method:'Browser.getVersion'});assert.equal(wire.at(-1),'\0')
  const response=Buffer.from('{"method":"Browser.downloadWillBegin","params":{}}\0{"id":1,"result":{"product":"HeadlessChrome/151.0.7922.34"}}\0')
  for(let i=0;i<response.length;i+=3)f.readable.write(response.subarray(i,i+3))
  assert.deepEqual(await reply,{product:'HeadlessChrome/151.0.7922.34'});assert.equal(f.client.stats().events,1)
  await assert.rejects(f.client.send('Page.navigate'),{code:'CDP_PROBE_CONFIG'});assert.equal(f.client.stats().pending,0)
 }finally{f.close()}
})

test('cancelled commands return promptly and ignore their late responses',async()=>{
 const f=fixture(),controller=new AbortController()
 try{
  const response=f.client.send('Browser.getVersion',{signal:controller.signal}),reason=Object.assign(Error('cancel'),{code:'ABORTED'})
  controller.abort(reason);await assert.rejects(response,error=>error===reason)
  f.readable.write(Buffer.from('{"id":1,"result":{}}\0'))
  const closing=f.client.send('Browser.close');f.readable.write(Buffer.from('{"id":2,"result":{}}\0'));assert.deepEqual(await closing,{})
  assert.equal(f.client.stats().late,1);assert.equal(f.client.stats().pending,0)
 }finally{f.close()}
})

test('bad or oversized frames and disconnect reject pending operations',async()=>{
 for(const mode of ['malformed','large','end'] as const){
  const f=fixture(1024)
  try{const response=f.client.send('Browser.getVersion')
   if(mode==='malformed')f.readable.write(Buffer.from('{invalid}\0'))
   else if(mode==='large')f.readable.write(Buffer.alloc(1025,65))
   else f.readable.end()
   await assert.rejects(response,{code:mode==='end'?'CDP_DISCONNECTED':'CDP_PROTOCOL_FAILED'});assert.equal(f.client.stats().pending,0)
  }finally{f.close()}
 }
})

test('pending limit, timeout and close do not leave pending promises',async()=>{
 const f=fixture()
 try{
  const a=f.client.send('Browser.getVersion',{timeoutMs:20}),b=f.client.send('Browser.getVersion',{timeoutMs:200})
  await assert.rejects(f.client.send('Browser.close'),{code:'CDP_BUSY'});await assert.rejects(a,{code:'CDP_TIMEOUT'})
  f.client.close();await assert.rejects(b,{code:'CDP_DISCONNECTED'});assert.equal(f.client.stats().pending,0)
 }finally{f.close()}
})
