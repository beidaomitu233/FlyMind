import {createViewerCDPClient,allowedFixedViewerURL,classifyRejectedViewerURL,fixedViewerPath} from './cdp-viewer-client.mjs'
import {initializeFixedViewer,exportFixedViewer,installTechnicalBlobWrapper,installTechnicalChunkWrapper,prepareTechnicalScreenshot,verifyTechnicalScreenshot,fontText} from './cdp-viewer-page.mjs'
import {sanitizeBlobDiagnostic} from './cdp-blob-diagnostic.mjs'
import {chunkedSvgDataUri} from './svg-data-uri-chunks.mjs'
import {typedSvgDataUri} from './svg-typed-array-uri.mjs'
import {exportEditorStyleSVG} from './cdp-editor-svg-path.mjs'
const fail=code=>Object.assign(Error(code),{code})
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}

// One fixed page; any child target, subframe or unexpected resource fails.
export function createFixedViewerSession({readable,writable,createDecoder,origin,fontSHA,signal,abort,technical=false,fontPaths=new Set(),screenshot=false,blobMode=false,chunkMode=false,typedMode=false,editorSVG=false,normalizeView=false}){
 if(screenshot&&!technical||blobMode&&(!technical||screenshot||chunkMode||typedMode)||chunkMode&&(!technical||screenshot||typedMode)||typedMode&&(!technical||screenshot)||editorSVG&&(screenshot||blobMode||chunkMode||typedMode)||normalizeView&&(!editorSVG||!technical))throw fail('CDP_PROBE_CONFIG')
 let client,targetId,sessionId,candidate,attached,closing=false,load=deferred(),loadStarted=false
 const routes=new Set(),rejections=[];let blocked=0,errors=0,rejectionCount=0,ownedBlob,blobCleanup,blobCleanupStatus='not-requested'
 const allowedURL=url=>blobMode&&typeof url==='string'&&url.startsWith('blob:')?url===ownedBlob:allowedFixedViewerURL(url,origin,fontSHA,technical,fontPaths)
 function rejected(event,url){rejectionCount++;if(rejections.length<16)rejections.push(classifyRejectedViewerURL(event,url,origin))}
 function stop(code){errors++;abort(fail(code))}
 function event(message){
  const params=message.params??{},method=message.method,session=message.sessionId
  if(method==='Runtime.bindingCalled'){
   const prefix='blob:'+origin+'/',suffix=typeof params.payload==='string'&&params.payload.startsWith(prefix)?params.payload.slice(prefix.length):''
   if(!blobMode||session!==sessionId||params.name!=='__fixedBlobRecord'||ownedBlob||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(suffix))return stop('VIEWER_UNEXPECTED_NETWORK')
   ownedBlob=params.payload;return
  }
  if(method==='Target.targetCreated'){
   const info=params.targetInfo;if(!info||info.type!=='page'||candidate&&candidate!==info.targetId||targetId&&targetId!==info.targetId)return stop('VIEWER_UNEXPECTED_TARGET')
   candidate=info.targetId;return
  }
  if(method==='Target.attachedToTarget'){
   if(!params.targetInfo||params.targetInfo.targetId!==targetId||attached&&attached!==params.sessionId)return stop('VIEWER_UNEXPECTED_TARGET')
   attached=params.sessionId;return
  }
  if(method==='Page.frameAttached')return stop('VIEWER_UNEXPECTED_FRAME')
  if(method==='Runtime.exceptionThrown')return stop('VIEWER_PAGE_ERROR')
  if(method==='Network.webSocketCreated'){rejected(method,params.url);return stop('VIEWER_UNEXPECTED_NETWORK')}
  if(method==='Page.loadEventFired'&&session===sessionId&&loadStarted){load.resolve();return}
  if(method==='Network.responseReceived'&&session===sessionId&&params.response?.status>=400)return stop('VIEWER_RESOURCE_ERROR')
  if(method==='Network.loadingFailed'&&session===sessionId)return stop('VIEWER_RESOURCE_ERROR')
  if(method==='Network.requestWillBeSent'&&session===sessionId&&!allowedURL(params.request?.url)){blocked++;rejected(method,params.request?.url);return stop('VIEWER_UNEXPECTED_NETWORK')}
  if(method==='Fetch.requestPaused'){
   if(session!==sessionId||typeof params.requestId!=='string')return stop('VIEWER_UNEXPECTED_TARGET')
   const allowed=allowedURL(params.request?.url)&&params.request?.method==='GET'
   if(!allowed){blocked++;rejected(method,params.request?.url);stop('VIEWER_UNEXPECTED_NETWORK')}
   const operation=client.send(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:params.requestId}:{requestId:params.requestId,errorReason:'BlockedByClient'},sessionId,undefined,3000)
   routes.add(operation);void operation.catch(()=>stop('VIEWER_ROUTE_FAILED')).finally(()=>routes.delete(operation));return
  }
 }
 client=createViewerCDPClient({readable,writable,createDecoder,technical,screenshot,blobMode,onEvent:event,onFailure:error=>{if(!closing)abort(error)}})
 const abortBlob=()=>{if(!blobMode&&!chunkMode&&!typedMode||blobCleanup)return;if(!sessionId){blobCleanupStatus='not-installed';return}
  const expression=chunkMode||typedMode?'(()=>{const s=window.__probeChunkScope;return s?s.cleanup():null})()':'(()=>{const s=window.__probeBlobScope;return s?s.cleanup():null})()'
  blobCleanup=client.send('Runtime.evaluate',{expression,returnByValue:true},sessionId,undefined,1000).then(reply=>{const value=reply.result?.value;blobCleanupStatus=reply.exceptionDetails?'unavailable':value===null?'no-active-scope':chunkMode||typedMode?value?.restored===true?'restored':'unavailable':value?.pending===0&&value?.created===value?.revoked?'revoked':'unavailable'},()=>{blobCleanupStatus='unavailable'})
 }
 signal.addEventListener('abort',abortBlob,{once:true});if(signal.aborted)abortBlob()
 const check=()=>{if(signal.aborted)throw signal.reason;if(errors||blocked)throw fail('VIEWER_RESOURCE_ERROR')}
 const waitLoad=()=>new Promise((resolve,reject)=>{let done=false;const finish=error=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);error?reject(error):resolve()};const cancel=()=>finish(signal.reason??fail('ABORTED')),timer=setTimeout(()=>finish(fail('VIEWER_LOAD_TIMEOUT')),10000);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();load.promise.then(()=>finish(),finish)})
 const send=(method,params={},session)=>client.send(method,params,session,signal)
 const evaluate=async(fn,args,extra)=>{
  check();const expression=`(${fn.toString()})(${JSON.stringify(args)}${extra?',('+extra.toString()+')':''})`,reply=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId)
  if(reply.exceptionDetails||reply.result?.type!=='object'&&reply.result?.type!=='boolean'||!Object.hasOwn(reply.result??{},'value')){
   const error=fail('VIEWER_EVALUATION_FAILED')
   if(blobMode&&fn===exportFixedViewer){try{const diagnostic=await client.send('Runtime.evaluate',{expression:'window.__probeBlobDiagnostic ?? null',returnByValue:true},sessionId,signal,1000);error.blobDiagnostic=diagnostic.exceptionDetails?{status:'unavailable'}:sanitizeBlobDiagnostic(diagnostic.result?.value)}catch{error.blobDiagnostic={status:'unavailable'}}}
   throw error
  }
  check();return reply.result.value
 }
 return {
  async run({xml,pageCSS,exportCSS,family,verifyBrowser,onPhase=()=>{},text=fontText}){
   const version=await send('Browser.getVersion');if(!/^(?:HeadlessChrome|Chrome)\/151\.0\.7922\.34$/.test(version.product??''))throw fail('BROWSER_VERSION_MISMATCH')
   await verifyBrowser();check();onPhase('browser-ready')
   await send('Target.setDiscoverTargets',{discover:true});const context=await send('Target.createBrowserContext',{disposeOnDetach:true});if(typeof context.browserContextId!=='string')throw fail('CDP_PROTOCOL_FAILED')
   const created=await send('Target.createTarget',{url:'about:blank',browserContextId:context.browserContextId});targetId=created.targetId
   if(typeof targetId!=='string'||candidate&&candidate!==targetId)throw fail('VIEWER_UNEXPECTED_TARGET')
   const attachment=await send('Target.attachToTarget',{targetId,flatten:true});sessionId=attachment.sessionId
   if(typeof sessionId!=='string'||attached&&attached!==sessionId)throw fail('CDP_PROTOCOL_FAILED')
   await send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true},sessionId)
   for(const method of ['Page.enable','Runtime.enable','Network.enable'])await send(method,{},sessionId)
   if(blobMode)await send('Runtime.addBinding',{name:'__fixedBlobRecord'},sessionId)
   await send('Network.setBypassServiceWorker',{bypass:true},sessionId)
   await send('Emulation.setDeviceMetricsOverride',{width:technical?2000:1800,height:technical?1700:1200,deviceScaleFactor:1,mobile:false},sessionId)
   await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sessionId)
   loadStarted=true;const navigation=await send('Page.navigate',{url:origin+fixedViewerPath},sessionId)
   if(navigation.errorText)throw fail('VIEWER_NAVIGATION_FAILED')
   await waitLoad();check()
   const ready=await send('Runtime.evaluate',{expression:'({url:location.href,state:document.readyState})',returnByValue:true},sessionId)
   if(ready.exceptionDetails||ready.result?.value?.url!==origin+fixedViewerPath||ready.result?.value?.state!=='complete')throw fail('VIEWER_LOAD_FAILED')
   if(typedMode){const capability=await send('Runtime.evaluate',{expression:'typeof TextEncoder === "function" && typeof Uint8Array.prototype.toBase64 === "function"',returnByValue:true},sessionId);if(capability.exceptionDetails||capability.result?.value!==true)throw fail('TYPED_BASE64_UNAVAILABLE')}
   await evaluate(initializeFixedViewer,{xml,pageCSS,family,text});onPhase('viewer-ready')
   let output
   if(screenshot){
    output=await evaluate(prepareTechnicalScreenshot,{pageCSS,family,text});check();onPhase('screenshot-ready')
    const captured=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false,clip:{x:0,y:0,width:1842,height:1568,scale:1}},sessionId)
    if(typeof captured.data!=='string'||captured.data.length>512*1024||!/^[A-Za-z0-9+/]*={0,2}$/.test(captured.data))throw fail('VIEWER_OUTPUT_INVALID')
    await evaluate(verifyTechnicalScreenshot,{});output.png={uri:'data:image/png;base64,'+captured.data,width:1842,height:1568}
   }else{const encoder=typedMode?typedSvgDataUri:chunkedSvgDataUri,installer=chunkMode||typedMode?`(args)=>(${installTechnicalChunkWrapper.toString()})(args,(${encoder.toString()}))`:blobMode?installTechnicalBlobWrapper:undefined;output=await evaluate(exportFixedViewer,{exportCSS,pageCSS,family,blobMode,chunkMode:chunkMode||typedMode},installer)}
   if(editorSVG){const candidate=await evaluate(exportEditorStyleSVG,{background:'#ffffff',scale:1,border:8,normalizeView});if(typeof candidate.svg!=='string'||candidate.svgWidth!==output.svgWidth||candidate.svgHeight!==output.svgHeight)throw fail('VIEWER_OUTPUT_INVALID');output.previousSVG=output.svg;output.svg=candidate.svg;if(normalizeView){const e=candidate.viewEvidence,valid=x=>x&&Number.isFinite(x.scale)&&x.scale>0&&Number.isFinite(x.x)&&Number.isFinite(x.y),same=(a,b)=>a.scale===b.scale&&a.x===b.x&&a.y===b.y;if(!valid(e?.before)||!valid(e?.during)||!valid(e?.after)||e.during.scale!==1||e.before.x!==e.during.x||e.before.y!==e.during.y||!same(e.before,e.after))throw fail('VIEWER_OUTPUT_INVALID');output.viewEvidence=e}}
   check();onPhase('viewer-captured')
   if(routes.size)await Promise.all([...routes]);check()
   return {output,version:version.product,protocolVersion:version.protocolVersion}
  },
  async closeBrowser(){closing=true;await blobCleanup;await client.send('Browser.close',{},undefined,undefined,2000).catch(()=>{})},
  blobCleanupStatus(){return blobCleanupStatus},
  chunkCleanupStatus(){return blobCleanupStatus},
  rejectionSummary(){return {total:rejectionCount,items:[...rejections],truncated:rejectionCount>rejections.length}},
  assertSafe(){check();if(routes.size)throw fail('VIEWER_ROUTE_PENDING')},
  close(){closing=true;signal.removeEventListener('abort',abortBlob);client.close()}
 }
}
