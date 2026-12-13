// Private fixed-viewer probe transport. Not a general CDP client.
import {createHash} from 'node:crypto'
const allowed=new Set(['Browser.getVersion','Browser.close','Target.setDiscoverTargets','Target.createBrowserContext','Target.createTarget','Target.attachToTarget','Target.setAutoAttach','Page.enable','Page.captureScreenshot','Runtime.enable','Runtime.addBinding','Network.enable','Network.setBypassServiceWorker','Fetch.enable','Fetch.continueRequest','Fetch.failRequest','Emulation.setDeviceMetricsOverride','Page.navigate','Runtime.evaluate'])
const failure=code=>Object.assign(Error(code),{code})
export const fixedViewerPath='/viewer-probe?math=0'
// The larger limits are solely for the pinned technical fixture, never IPC.
export const technicalLimits=Object.freeze({command:2*1024*1024,frame:4*1024*1024,url:4*1024*1024})
const smallLimits=Object.freeze({command:1024*1024,frame:2*1024*1024,url:1024*1024})
const limitsFor=technical=>technical===true?technicalLimits:smallLimits
export const fixedMathSupplies=Object.freeze([
 Object.freeze({path:'/drawio/math4/es5/startup.js',bytes:17116,sha256:'13a303eae8790c5c79eddb2afdd3d22338be6fe59e0b526ebc92d00b88d98a1d'}),
 Object.freeze({path:'/drawio/math4/es5/core.js',bytes:141170,sha256:'1a3cb32a18199355c67b8f78f57598dec8c253f7455ae42ac3f974b548d43a1b'}),
 Object.freeze({path:'/drawio/math4/es5/output/svg.js',bytes:159356,sha256:'6151d21b8205858c103642484f1ca272e3c9cbbde37d53235ac0572966ce613d'}),
 Object.freeze({path:'/drawio/math4/es5/input/tex.js',bytes:149555,sha256:'0375844c0c9698b3c26bde0c78b5bc62dbfbe15e3794433dcf7e0b4b3ea2b69a'}),
 Object.freeze({path:'/drawio/math4/es5/input/asciimath.js',bytes:103833,sha256:'ba4f20f2f1b2e7ebfb45afc3b9e195d84a749e5492555812be805f6a11ad7066'}),
 Object.freeze({path:'/drawio/math4/es5/ui/safe.js',bytes:6375,sha256:'ddd5b5eb3076bdf71c9b0508c58fae095b441a22b7bf2ff2e1ad5ace389f49b2'}),
 Object.freeze({path:'/drawio/math4/es5/input/tex/extensions/html.js',bytes:2813,sha256:'a647d13d009d5ecee4239cfe681ef831f2bd0f2a91033b922ae6bf3481d156e0'}),
 Object.freeze({path:'/drawio/math4/es5/fonts/mathjax-tex-font/svg.js',bytes:1417106,sha256:'ed5c78819c63883579fb8a4bcec97a2a2fe32e8a0a7f504273aeece0ca396a33'})
])
export const fixedMathStartup=fixedMathSupplies[0]
// Do not expose hostnames, arbitrary paths, query strings or data URI contents.
export function classifyRejectedViewerURL(event,value,origin){
 const safeEvent=['Network.requestWillBeSent','Fetch.requestPaused','Network.webSocketCreated','HTTP.request'].includes(event)?event:'other'
 let scheme='invalid',sameOrigin=null,fixedPath='none',pathnameSHA256=null
 if(typeof value==='string'){
  const prefix=/^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value.slice(0,32))?.[1]?.toLowerCase()
  if(prefix)scheme=['http','https','data','blob','about','file','ws','wss','javascript'].includes(prefix)?prefix:'other'
  if(value.length<=8192&&['http','https','ws','wss','blob'].includes(scheme))try{
   const parsed=new URL(value);sameOrigin=parsed.origin===origin
   if(sameOrigin&&scheme!=='blob'){
    fixedPath=({'/viewer-probe':'viewer-probe','/drawio/js/viewer-static.min.js':'viewer-static','/runtime-assets/fonts/NotoSansCJKsc-Regular.otf':'runtime-font'})[parsed.pathname]??(fixedMathSupplies.some(file=>file.path===parsed.pathname)?'math-fixed':'other')
    if((scheme==='http'||scheme==='https')&&parsed.pathname.length<=4096)pathnameSHA256=createHash('sha256').update(parsed.pathname,'utf8').digest('hex')
   }
  }catch{scheme='invalid'}
 }
 return {event:safeEvent,scheme,sameOrigin,fixedPath,pathnameSHA256}
}
export function allowedFixedViewerURL(value,origin,fontSHA,technical=false,fontPaths=new Set()){
 if(typeof value!=='string'||value.length>limitsFor(technical).url)return false
 if(value.startsWith('data:'))return true
 if(value.startsWith('blob:'))return value.startsWith('blob:'+origin+'/')
 return value===origin+fixedViewerPath||value===origin+'/drawio/js/viewer-static.min.js'||fixedMathSupplies.some(file=>value===origin+file.path)||value===origin+'/runtime-assets/fonts/NotoSansCJKsc-Regular.otf?v='+fontSHA||technical&&value.startsWith(origin+'/')&&fontPaths.has(value.slice(origin.length))
}
export function createViewerCDPClient({readable,writable,createDecoder,onEvent=()=>{},onFailure=()=>{},technical=false,screenshot=false,blobMode=false}){
 const limits=limitsFor(technical)
 let next=1,closed=false;const pending=new Map()
 function finish(id,error,value){const item=pending.get(id);if(!item)return;pending.delete(id);clearTimeout(item.timer);item.signal?.removeEventListener('abort',item.cancel);if(error)item.reject(error);else item.resolve(value)}
 function fail(error){if(closed)return;closed=true;for(const id of pending.keys())finish(id,error);onFailure(error)}
 const decoder=createDecoder(message=>{
  if(Object.hasOwn(message,'id')){
   if(!Number.isSafeInteger(message.id)||message.id<1)throw Error('invalid id')
   const item=pending.get(message.id);if(!item)return
   if((message.sessionId??undefined)!==item.sessionId)throw Error('session mismatch')
   if(Object.hasOwn(message,'error'))return finish(message.id,failure('CDP_COMMAND_FAILED'))
   if(!message.result||typeof message.result!=='object'||Array.isArray(message.result))throw Error('invalid result')
   return finish(message.id,undefined,message.result)
  }
  if(typeof message.method!=='string'||message.method.length>256)throw Error('invalid event')
  onEvent(message)
 },limits.frame)
 const data=chunk=>{try{if(!Buffer.isBuffer(chunk))throw Error();decoder(chunk)}catch{fail(failure('CDP_PROTOCOL_FAILED'))}}
 const end=()=>fail(failure('CDP_DISCONNECTED'))
 readable.on('data',data);readable.on('end',end);readable.on('close',end);readable.on('error',end);writable.on('error',end);writable.on('close',end)
 function send(method,params={},sessionId,signal,timeoutMs=10000){
  if(closed)return Promise.reject(failure('CDP_DISCONNECTED'))
  if(!allowed.has(method)||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000||pending.size>=32)return Promise.reject(failure('CDP_PROBE_CONFIG'))
  if(method==='Page.captureScreenshot'&&(!technical||!screenshot||JSON.stringify(params)!==JSON.stringify({format:'png',fromSurface:true,captureBeyondViewport:false,clip:{x:0,y:0,width:1842,height:1568,scale:1}})))return Promise.reject(failure('CDP_PROBE_CONFIG'))
  if(method==='Runtime.addBinding'&&(!technical||!blobMode||JSON.stringify(params)!==JSON.stringify({name:'__fixedBlobRecord'})))return Promise.reject(failure('CDP_PROBE_CONFIG'))
  if(signal?.aborted)return Promise.reject(signal.reason??failure('ABORTED'))
  const id=next++,json=JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})
  if(Buffer.byteLength(json)>limits.command)return Promise.reject(failure('CDP_MESSAGE_LIMIT'))
  return new Promise((resolve,reject)=>{
   const item={resolve,reject,sessionId,signal,cancel:()=>finish(id,signal.reason??failure('ABORTED'))};pending.set(id,item)
   item.timer=setTimeout(()=>finish(id,failure('CDP_TIMEOUT')),timeoutMs);signal?.addEventListener('abort',item.cancel,{once:true})
   if(signal?.aborted){item.cancel();return}
   try{writable.write(json+'\0',error=>{if(error)fail(failure('CDP_DISCONNECTED'))})}catch{fail(failure('CDP_DISCONNECTED'))}
  })
 }
 function close(){fail(failure('CDP_DISCONNECTED'));readable.removeListener('data',data);readable.removeListener('end',end);readable.removeListener('close',end);writable.removeListener('close',end)}
 return {send,close,pendingCount:()=>pending.size}
}
