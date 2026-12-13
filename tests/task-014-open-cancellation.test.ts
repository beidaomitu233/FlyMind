import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NativeClient} from '../src/drawing/services/native-client'
import {NativeApiError} from '../src/drawing/services/native-types'

test('diagram open transport passes the caller abort signal into fetch and rejects cancellation locally',async()=>{
 const seen:RequestInit[]=[]
 const fetcher=(async(_input:unknown,init?:RequestInit)=>{seen.push(init??{});return await new Promise<Response>((_resolve,reject)=>{
  if(init?.signal?.aborted){reject(new DOMException('aborted','AbortError'));return}
  init?.signal?.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true})
 })}) as typeof fetch
 const client=new NativeClient('http://127.0.0.1',{fetch:fetcher,bootstrapSession:false})
 const controller=new AbortController()
 const opened=client.get('diagram-a',controller.signal)
 const rejection=assert.rejects(opened,(error:unknown)=>error instanceof NativeApiError&&error.code==='REQUEST_CANCELLED')
 controller.abort()
 await rejection
 assert.equal(seen.length,1)
 assert.equal(seen[0].signal,controller.signal)
})

test('a pre-cancelled open does not issue another network request',async()=>{
 let calls=0
 const fetcher=(async()=>{calls++;throw Error('unexpected network')}) as typeof fetch
 const client=new NativeClient('http://127.0.0.1',{fetch:fetcher,bootstrapSession:false})
 const controller=new AbortController();controller.abort()
 await assert.rejects(client.get('diagram-a',controller.signal),(error:unknown)=>error instanceof NativeApiError&&error.code==='REQUEST_CANCELLED')
 assert.equal(calls,0)
})
