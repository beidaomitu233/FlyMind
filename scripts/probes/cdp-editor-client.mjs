// Private fixed-sample editor CDP client; never used by product code.
const allowed=new Set(['Browser.getVersion','Browser.close','Target.setDiscoverTargets','Target.createBrowserContext','Target.createTarget','Target.attachToTarget','Target.setAutoAttach','Page.enable','Page.addScriptToEvaluateOnNewDocument','Runtime.enable','Runtime.addBinding','Network.enable','Network.setBypassServiceWorker','Fetch.enable','Fetch.continueRequest','Fetch.failRequest','Emulation.setDeviceMetricsOverride','Page.navigate','Runtime.evaluate'])
const failure=code=>Object.assign(Error(code),{code})
export function createEditorCDPClient({readable,writable,createDecoder,inboundLimit=2*1024*1024,onEvent=()=>{},onFailure=()=>{}}){
 const outboundLimit=2*1024*1024;if(![outboundLimit,4*1024*1024].includes(inboundLimit))throw failure('CDP_PROBE_CONFIG')
 let next=1,closed=false,bufferedBytes=0,dispatchFailure;const pending=new Map()
 const finish=(id,error,value)=>{const item=pending.get(id);if(!item)return;pending.delete(id);clearTimeout(item.timer);item.signal?.removeEventListener('abort',item.cancel);error?item.reject(error):item.resolve(value)}
 const fail=error=>{if(closed)return;closed=true;for(const id of pending.keys())finish(id,error);onFailure(error)}
 const decoder=createDecoder(message=>{
  if(Object.hasOwn(message,'id')){if(!Number.isSafeInteger(message.id)||message.id<1){dispatchFailure='invalid-response-id';throw Error()}const item=pending.get(message.id);if(!item)return;if((message.sessionId??undefined)!==item.sessionId){dispatchFailure='response-session-mismatch';throw Error()}if(Object.hasOwn(message,'error'))return finish(message.id,failure('CDP_COMMAND_FAILED'));if(!message.result||typeof message.result!=='object'||Array.isArray(message.result)){dispatchFailure='invalid-response-shape';throw Error()}return finish(message.id,undefined,message.result)}
  if(typeof message.method!=='string'||message.method.length>256){dispatchFailure='invalid-event-shape';throw Error()}try{onEvent(message)}catch{dispatchFailure='event-handler-threw';throw Error()}
 },inboundLimit)
 // Counts framing bytes only; never retains or records protocol payloads.
 const data=chunk=>{const before=bufferedBytes;try{if(!Buffer.isBuffer(chunk))throw Error();dispatchFailure=undefined;decoder(chunk);const end=chunk.lastIndexOf(0);bufferedBytes=end<0?before+chunk.length:chunk.length-end-1}catch(error){const cause=dispatchFailure??(error?.message==='BROWSER_PROTOCOL_FAILED: CDP frame budget exceeded'?'decoder-budget':error?.message==='BROWSER_PROTOCOL_FAILED: Invalid private CDP frame'?'decoder-invalid-frame':'decoder-other'),diagnostic={cause,bufferedBytes:before,chunkBytes:Buffer.isBuffer(chunk)?chunk.length:0,limitBytes:inboundLimit};fail(Object.assign(failure('CDP_PROTOCOL_FAILED'),{diagnostic}))}},end=()=>fail(failure('CDP_DISCONNECTED'))
 readable.on('data',data);readable.on('end',end);readable.on('close',end);readable.on('error',end);writable.on('error',end);writable.on('close',end)
 function send(method,params={},sessionId,signal,timeoutMs=10000){
  if(closed)return Promise.reject(failure('CDP_DISCONNECTED'))
  if(!allowed.has(method)||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000||pending.size>=32)return Promise.reject(failure('CDP_PROBE_CONFIG'))
  if(signal?.aborted)return Promise.reject(signal.reason??failure('ABORTED'))
  const id=next++,json=JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})});if(Buffer.byteLength(json)>outboundLimit)return Promise.reject(failure('CDP_MESSAGE_LIMIT'))
  return new Promise((resolve,reject)=>{const item={resolve,reject,sessionId,signal,cancel:()=>finish(id,signal.reason??failure('ABORTED'))};pending.set(id,item);item.timer=setTimeout(()=>finish(id,failure('CDP_TIMEOUT')),timeoutMs);signal?.addEventListener('abort',item.cancel,{once:true});if(signal?.aborted){item.cancel();return}try{writable.write(json+'\0',error=>{if(error)fail(failure('CDP_DISCONNECTED'))})}catch{fail(failure('CDP_DISCONNECTED'))}})
 }
 function close(){fail(failure('CDP_DISCONNECTED'));readable.removeListener('data',data);readable.removeListener('end',end);readable.removeListener('close',end);writable.removeListener('close',end)}
 return {send,close,pendingCount:()=>pending.size}
}
