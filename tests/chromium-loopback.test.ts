import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer,type RequestListener,type Server} from 'node:http'
import {CHROMIUM_RESTRICTED_PORTS,isChromiumRestrictedPort,listenChromiumSafeLoopback} from '../server/rendering/chromium-loopback'

function listenOnce(server:Server,host:string,port:number){
 return new Promise<void>((resolve,reject)=>{
  const cleanup=()=>{server.off('error',onError);server.off('listening',onListening)}
  const onError=(error:Error)=>{cleanup();reject(error)}
  const onListening=()=>{cleanup();resolve()}
  server.once('error',onError);server.once('listening',onListening)
  server.listen(port,host)
 })
}
async function closeTestServer(server:Server){
 if(!server.listening)return
 await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections()})
}
function trackingFactory(created:Server[],closed:Server[]){
 return (listener:RequestListener)=>{
  const server=createServer(listener)
  created.push(server);server.once('close',()=>closed.push(server))
  return server
 }
}

test('Chromium restricted-port snapshot is exact and neighboring ports remain usable',()=>{
 const expected=[0,1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,69,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,123,135,137,139,143,161,179,389,427,465,512,513,514,515,526,530,531,532,540,548,554,556,563,587,601,636,989,990,993,995,1719,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080]
 assert.deepEqual([...CHROMIUM_RESTRICTED_PORTS],expected)
 assert.equal(new Set(expected).size,81)
 for(const port of [0,1,22,6000,6665,6669,6697,10080])assert.equal(isChromiumRestrictedPort(port),true)
 for(const port of [80,443,1024,6001,6664,6670,6696,6698,10079,10081,49152,65535])assert.equal(isChromiumRestrictedPort(port),false)
 for(const port of [-1,1.5,65536,NaN])assert.equal(isChromiumRestrictedPort(port),false)
})

test('a Chromium-restricted assigned port is closed before retrying and is never returned',async()=>{
 const created:Server[]=[],closed:Server[]=[];let attempts=0
 const result=await listenChromiumSafeLoopback((_req,res)=>res.end('ok'),{
  maxAttempts:8,
  createServer:trackingFactory(created,closed),
  listen:async(server,host)=>{
   attempts++;await listenOnce(server,host,0)
   if(attempts===1){
    const actualAddress=server.address.bind(server)
    server.address=(()=>{const address=actualAddress();return address&&typeof address!=='string'?{...address,port:10080}:address}) as typeof server.address
   }
  }
 })
 try{
  assert.ok(result.attempts>=2)
  assert.equal(result.server,created[created.length-1])
  assert.equal(isChromiumRestrictedPort(result.port),false)
  assert.equal(result.server.listening,true)
  for(const failed of created.slice(0,-1)){assert.equal(failed.listening,false);assert.ok(closed.includes(failed))}
 }finally{await closeTestServer(result.server)}
})

test('ordinary listen failures are bounded and leave no listening server behind',async()=>{
 const created:Server[]=[],closed:Server[]=[];let attempts=0
 await assert.rejects(listenChromiumSafeLoopback((_req,res)=>res.end('ok'),{
  maxAttempts:3,
  createServer:trackingFactory(created,closed),
  listen:async()=>{attempts++;throw Error('synthetic bind failure')}
 }),{code:'LOOPBACK_PORT_UNAVAILABLE'})
 assert.equal(attempts,3)
 assert.equal(created.length,3)
 for(const server of created)assert.equal(server.listening,false)
})

test('default OS-selected loopback listener is usable and Chromium-safe',async()=>{
 const result=await listenChromiumSafeLoopback((_req,res)=>res.end('ok'))
 try{
  assert.equal(result.server.listening,true)
  assert.equal(isChromiumRestrictedPort(result.port),false)
  const address=result.server.address()
  assert.ok(address&&typeof address!=='string')
  assert.equal(result.port,address.port)
  const response=await fetch(`http://127.0.0.1:${result.port}/`)
  assert.equal(await response.text(),'ok')
 }finally{await closeTestServer(result.server)}
})
