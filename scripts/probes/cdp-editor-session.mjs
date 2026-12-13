// Private fixed-small full-editor probe. This is not a product CDP transport.
import {randomUUID,createHash} from 'node:crypto'
import {createEditorCDPClient} from './cdp-editor-client.mjs'
import {installFixedEditorFontSubset,verifyFixedEditorFontSubset} from './cdp-editor-font-subset.mjs'
import {createFixedPNGResourceScope,allowEditorRequest} from './cdp-editor-fixed-resource.mjs'
const fail=code=>Object.assign(Error(code),{code})
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});void promise.catch(()=>{});return {promise,resolve,reject}}
// Exact init script used by the installed Playwright's serviceWorkers='block'.
export const blockServiceWorkers="if (navigator.serviceWorker) navigator.serviceWorker.register = async () => { console.warn('Service Worker registration blocked by Playwright'); };"
export const editorHostHTML='<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe style="width:1800px;height:1200px;border:0" title="isolated render"></iframe><script>window.__receiveNative=(e)=>{const frame=document.querySelector("iframe");if(e.origin===location.origin&&e.source===frame.contentWindow&&typeof e.data==="string")window.__nativeMessage(e.data,e.origin)};addEventListener("message",window.__receiveNative);window.__sendNative=(data,origin)=>document.querySelector("iframe").contentWindow.postMessage(data,origin);</script>'
export function createFixedEditorSession({readable,writable,createDecoder,origin,signal,abort,Controller,editorURL,fonts,inboundLimit,fixedTechnicalPNGException=false}){
 if(typeof Controller!=='function'||!Array.isArray(fonts)||!fonts.length||typeof editorURL!=='string'||!editorURL.startsWith(origin+'/drawio/v31.5.3-fm1/index.html?')||new URL(origin).origin!==origin)throw fail('CDP_EDITOR_CONFIG')
 if(typeof fixedTechnicalPNGException!=='boolean')throw fail('CDP_EDITOR_CONFIG')
 const resourceScope=fixedTechnicalPNGException?createFixedPNGResourceScope({length:2555194,sha256:'af8f1fd81e3d4deca8e2f962a8d18a8da57b16d8ecd54c049ba315dfd28e6078'}):undefined
 let client,sessionId,targetId,candidateTarget,attachedSession,mainFrame,childFrame,mainContext,childContext,closing=false,failed,loadStarted=false,lastLoad,saveArmed=false
 const ready=deferred(),pageLoaded=deferred(),saved=deferred(),target={},pending=new Map(),routes=new Set(),contexts=new Map(),limit=1024*1024
 let controller,reportPhase=()=>{}
 const stop=(code,diagnostic)=>{if(failed)return;failed=fail(code);if(diagnostic)failed.diagnostic=diagnostic;ready.reject(failed);pageLoaded.reject(failed);for(const item of pending.values())item.reject(failed);pending.clear();abort(failed)}
 const allowedURL=(value,source,method,frame)=>allowEditorRequest(value,{limit,origin,scope:resourceScope,source,method,frame,childFrame})
 const resourceDiagnostic=(source,url,method,frameId)=>{let scheme='invalid',characters=null,bytes=null,sha256=null;if(typeof url==='string'){const match=/^([a-z][a-z0-9+.-]*):/i.exec(url),raw=match?.[1]?.toLowerCase();scheme=['http','https','data','blob','file','ws','wss'].includes(raw)?raw:'other';characters=url.length;bytes=Buffer.byteLength(url);sha256=createHash('sha256').update(url).digest('hex')}const reason=source==='websocket'?'websocket':typeof url!=='string'?'invalid-url':url.length>limit?'url-too-long':source==='fetch'&&method!=='GET'?'non-get':'disallowed-url',frame=typeof frameId!=='string'?'missing':frameId===childFrame?'editor':frameId===mainFrame?'main':'other',methodClass=typeof method!=='string'?'missing':method==='GET'?'GET':'other';return {source,reason,scheme,frame,method:methodClass,characters,bytes,sha256}}
 const event=message=>{
  const p=message.params??{},method=message.method,session=message.sessionId
  if(method==='Target.targetCreated'){if(!p.targetInfo||p.targetInfo.type!=='page'||typeof p.targetInfo.targetId!=='string'||candidateTarget&&candidateTarget!==p.targetInfo.targetId||targetId&&targetId!==p.targetInfo.targetId)return stop('EDITOR_UNEXPECTED_TARGET');candidateTarget=p.targetInfo.targetId;return}
  if(method==='Target.attachedToTarget'){if(!p.targetInfo||p.targetInfo.targetId!==targetId||typeof p.sessionId!=='string'||attachedSession&&attachedSession!==p.sessionId||sessionId&&sessionId!==p.sessionId)return stop('EDITOR_UNEXPECTED_TARGET');attachedSession=p.sessionId;return}
  if(!loadStarted&&['Page.frameNavigated','Page.frameAttached','Runtime.executionContextsCleared','Runtime.executionContextDestroyed','Runtime.executionContextCreated'].includes(method))return
  if(method==='Page.frameNavigated'&&session===sessionId){const frame=p.frame;if(!frame||typeof frame.id!=='string')return stop('EDITOR_FRAME_INVALID');if(!frame.parentId){if(mainFrame&&mainFrame!==frame.id||frame.url!==origin+'/renderer')return stop('EDITOR_FRAME_INVALID');mainFrame=frame.id}else if(frame.parentId!==mainFrame||frame.id!==childFrame||!['about:blank',editorURL].includes(frame.url))return stop('EDITOR_FRAME_INVALID');return}
  if(method==='Page.frameAttached'&&session===sessionId){if(!mainFrame||p.parentFrameId!==mainFrame||typeof p.frameId!=='string'||childFrame&&childFrame!==p.frameId)return stop('EDITOR_FRAME_INVALID');childFrame=p.frameId;return}
  if(method==='Page.frameDetached'&&session===sessionId){if(!closing)stop('EDITOR_FRAME_INVALID');return}
  if(method==='Runtime.executionContextsCleared'&&session===sessionId){contexts.clear();mainContext=undefined;childContext=undefined;return}
  if(method==='Runtime.executionContextDestroyed'&&session===sessionId){contexts.delete(p.executionContextId);if(mainContext===p.executionContextId)mainContext=undefined;if(childContext===p.executionContextId)childContext=undefined;return}
  if(method==='Runtime.executionContextCreated'&&session===sessionId){const c=p.context,frame=c?.auxData?.frameId;if(!Number.isInteger(c?.id)||c.auxData?.isDefault!==true||!frame||!['://',origin].includes(c.origin))return stop('EDITOR_CONTEXT_INVALID');if(frame===mainFrame){if(c.origin!==origin||mainContext&&mainContext!==c.id)return stop('EDITOR_CONTEXT_INVALID');mainContext=c.id}else if(frame===childFrame){if(c.origin==='://')return;if(childContext&&childContext!==c.id)return stop('EDITOR_CONTEXT_INVALID');childContext=c.id}else return stop('EDITOR_CONTEXT_INVALID');contexts.set(c.id,frame);return}
  if(method==='Runtime.bindingCalled'){if(session!==sessionId||p.name!=='__editorProbeBinding'||p.executionContextId!==mainContext||contexts.get(p.executionContextId)!==mainFrame||typeof p.payload!=='string'||Buffer.byteLength(p.payload)>limit)return stop('EDITOR_BINDING_INVALID')
   let payload,event;try{payload=JSON.parse(p.payload);if(payload.origin!==origin||typeof payload.data!=='string'||Buffer.byteLength(payload.data)>limit)throw Error();event=JSON.parse(payload.data)}catch{return stop('EDITOR_BINDING_INVALID')}
   if(['configure','init','load'].includes(event?.event))reportPhase('editor-'+event.event)
   if(event?.event==='load')lastLoad=event
   if(event?.event==='export'&&typeof event.message?.message==='string'&&pending.has(event.message.message)){const request=pending.get(event.message.message);pending.delete(event.message.message);if(event.error!==undefined||event.message.action!=='export'||event.message.format!==event.format)request.reject(fail('EXPORT_FAILED'));else request.resolve(event)}else controller?.handle({source:target,origin,data:payload.data})
   return
  }
  if(method==='Runtime.exceptionThrown'&&session===sessionId)return stop('EDITOR_SCRIPT_ERROR')
  if(method==='Network.webSocketCreated')return stop('EDITOR_EXTERNAL_RESOURCE',resourceDiagnostic('websocket',p.url,undefined,p.frameId))
  if(method==='Network.requestWillBeSent'&&session===sessionId&&!allowedURL(p.request?.url,'network',p.request?.method,p.frameId))return stop('EDITOR_EXTERNAL_RESOURCE',resourceDiagnostic('network',p.request?.url,p.request?.method,p.frameId))
  if(method==='Network.loadingFailed'&&session===sessionId)return stop('EDITOR_RESOURCE_FAILED')
  if(method==='Network.responseReceived'&&session===sessionId&&p.response?.status>=400)return stop('EDITOR_RESOURCE_FAILED')
  if(method==='Fetch.requestPaused'){if(session!==sessionId||typeof p.requestId!=='string')return stop('EDITOR_ROUTE_INVALID');const allowed=allowedURL(p.request?.url,'fetch',p.request?.method,p.frameId)&&p.request?.method==='GET';if(!allowed)stop('EDITOR_EXTERNAL_RESOURCE',resourceDiagnostic('fetch',p.request?.url,p.request?.method,p.frameId));const operation=client.send(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:p.requestId}:{requestId:p.requestId,errorReason:'BlockedByClient'},sessionId,undefined,3000);routes.add(operation);void operation.catch(()=>stop('EDITOR_ROUTE_FAILED')).finally(()=>routes.delete(operation));return}
  if(method==='Page.loadEventFired'&&session===sessionId&&loadStarted)pageLoaded.resolve()
 }
 client=createEditorCDPClient({readable,writable,createDecoder,inboundLimit,onEvent:event,onFailure:error=>{if(!closing){failed??=error;ready.reject(error);pageLoaded.reject(error);abort(error)}}})
 const check=()=>{if(signal.aborted)throw signal.reason??fail('ABORTED');if(failed)throw failed}
 const send=(method,params={},targetSession=sessionId)=>{check();return client.send(method,params,targetSession,signal)}
 const evaluate=async(expression,contextId)=>{if(!Number.isInteger(contextId))throw fail('EDITOR_CONTEXT_INVALID');const result=await send('Runtime.evaluate',{expression,contextId,awaitPromise:true,returnByValue:true});if(result.exceptionDetails||!Object.hasOwn(result.result??{},'value'))throw fail('EDITOR_EVALUATE_FAILED');return result.result.value}
 const post=(data,targetOrigin)=>{void evaluate(`window.__sendNative(${JSON.stringify(data)},${JSON.stringify(targetOrigin)}); true`,mainContext).catch(error=>stop(error?.code??'EDITOR_POST_FAILED'))}
 const wait=async(promise)=>{check();let listener;const aborted=new Promise((_,reject)=>{listener=()=>reject(signal.reason??fail('ABORTED'));signal.addEventListener('abort',listener,{once:true});if(signal.aborted)listener()});try{return await Promise.race([promise,aborted])}finally{signal.removeEventListener('abort',listener)}}
 async function waitContext(which){const deadline=Date.now()+10000;for(;;){check();const value=which==='main'?mainContext:childContext;if(Number.isInteger(value))return value;if(Date.now()>deadline)throw fail('EDITOR_CONTEXT_TIMEOUT');await new Promise(resolve=>setTimeout(resolve,10))}}
 return {
  async run({project,verifyBrowser,validateXML,exportScale,probeSave=false,fontSubset,onPhase=()=>{}}){
   if(!project||typeof project.rendering?.engine?.xml!=='string'||typeof verifyBrowser!=='function'||typeof validateXML!=='function'||typeof exportScale!=='function')throw fail('CDP_EDITOR_CONFIG')
   if(typeof probeSave!=='boolean'||typeof onPhase!=='function')throw fail('CDP_EDITOR_CONFIG')
   if(resourceScope){const xml=project.rendering.engine.xml,css=fontSubset?.subsetCSS,url=new URL(editorURL);if(!probeSave||Buffer.byteLength(xml)!==85521||createHash('sha256').update(xml).digest('hex')!=='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980'||url.searchParams.getAll('chrome').length!==1||url.searchParams.get('chrome')!=='0'||typeof css!=='string'||Buffer.byteLength(css)!==1828545||createHash('sha256').update(css).digest('hex')!=='339ac7f4f578c5d2f28275dd421d4c923f37b794342d618cebde58c4e18d6e02')throw fail('EDITOR_FIXED_RESOURCE_CONFIG')}
   const phase=name=>{try{onPhase(name)}catch{/* Diagnostics cannot change protocol results. */}}
   reportPhase=phase
   const version=await send('Browser.getVersion',{},undefined);if(!/^(?:HeadlessChrome|Chrome)\/151\.0\.7922\.34$/.test(version.product??''))throw fail('BROWSER_VERSION_MISMATCH');await verifyBrowser();check()
   await send('Target.setDiscoverTargets',{discover:true},undefined);const context=await send('Target.createBrowserContext',{disposeOnDetach:true},undefined);if(typeof context.browserContextId!=='string')throw fail('CDP_PROTOCOL_FAILED')
   const created=await send('Target.createTarget',{url:'about:blank',browserContextId:context.browserContextId},undefined);targetId=created.targetId;if(typeof targetId!=='string'||candidateTarget&&candidateTarget!==targetId)throw fail('CDP_PROTOCOL_FAILED')
   const attached=await send('Target.attachToTarget',{targetId,flatten:true},undefined);sessionId=attached.sessionId;if(typeof sessionId!=='string'||attachedSession&&attachedSession!==sessionId)throw fail('CDP_PROTOCOL_FAILED')
   await send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});for(const method of ['Page.enable','Runtime.enable','Network.enable'])await send(method)
   await send('Page.addScriptToEvaluateOnNewDocument',{source:blockServiceWorkers});await send('Runtime.addBinding',{name:'__editorProbeBinding'});await send('Network.setBypassServiceWorker',{bypass:true});await send('Emulation.setDeviceMetricsOverride',{width:1800,height:1200,deviceScaleFactor:1,mobile:false});await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]})
   controller=new Controller({sessionKey:randomUUID(),initialXML:project.rendering.engine.xml,title:project.content.title,origin,source:()=>target,post,fontFamilies:fonts,onReady:()=>ready.resolve(),onXML:event=>{if(saveArmed&&event.reason==='save')saved.resolve(event.xml)},onError:e=>ready.reject(fail(e.code))})
   loadStarted=true;const nav=await send('Page.navigate',{url:origin+'/renderer'});if(nav.errorText||typeof nav.frameId!=='string'||mainFrame&&nav.frameId!==mainFrame)throw fail('EDITOR_NAVIGATION_FAILED');mainFrame=nav.frameId
   await wait(pageLoaded.promise);phase('editor-host-loaded');const main=await waitContext('main');await evaluate('window.__nativeMessage=(data,origin)=>window.__editorProbeBinding(JSON.stringify({data,origin})); true',main)
   await evaluate(`document.querySelector('iframe').src=${JSON.stringify(editorURL)}; true`,main);phase('editor-frame-requested');await wait(ready.promise);check();phase('editor-ready')
   const child=await waitContext('child'),fontReady=await evaluate(`(async()=>{const families=${JSON.stringify(fonts)};for(const family of families)await document.fonts.load('16px "'+family+'"','中文流程');await document.fonts.ready;return families.every(f=>document.fonts.check('16px "'+f+'"','中文流程'))})()`,child)
   if(fontReady!==true)throw fail('FONT_NOT_READY');phase('editor-fonts-ready')
   const nativeXML=await wait(controller.captureXML());check();await wait(validateXML(nativeXML));check();phase('editor-xml-verified')
   if(!lastLoad?.modelBounds||exportScale(lastLoad.modelBounds.width,lastLoad.modelBounds.height,1)!==1)throw fail('DIMENSION_BUDGET')
   const exportOne=async format=>{check();const id=randomUUID(),reply=deferred();pending.set(id,reply);post(JSON.stringify({action:'export',format,message:id,scale:1,border:8,background:'#ffffff',transparent:false,embedImages:true,embedFonts:false,...(format==='svg'?{asText:true}:{})}),origin);return wait(reply.promise)}
   const svgReply=await exportOne('svg');check();phase('editor-svg-captured')
   if(fontSubset){if(!probeSave||typeof fontSubset.subsetCSS!=='string'||typeof fontSubset.pageCSS!=='string'||typeof fontSubset.family!=='string')throw fail('EDITOR_SUBSET_CONFIG');const installed=await evaluate(`(${installFixedEditorFontSubset.toString()})(${JSON.stringify(fontSubset)})`,child);if(installed!==true)throw fail('EDITOR_SUBSET_CONFIG');phase('editor-subset-installed')}
   const pngReply=await (resourceScope?resourceScope.during(()=>exportOne('png')):exportOne('png'));check();phase('editor-png-captured')
   let subsetEvidence;if(fontSubset){subsetEvidence=await evaluate(`(${verifyFixedEditorFontSubset.toString()})()`,child);if(!subsetEvidence||subsetEvidence.status!=='complete'||subsetEvidence.calls!==1||subsetEvidence.loads!==1||subsetEvidence.cssMatches!==1||subsetEvidence.restored!==true||subsetEvidence.pageFontUnchanged!==true)throw fail('EDITOR_SUBSET_PROOF_FAILED');phase('editor-subset-verified')}
   if(probeSave){if(typeof controller.commitAndCaptureXML!=='function')throw fail('EDITOR_SAVE_UNSUPPORTED');saveArmed=true;const savedCapture=await wait(controller.commitAndCaptureXML());let timer;const observed=await wait(Promise.race([saved.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail('EDITOR_SAVE_TIMEOUT')),10000)})]).finally(()=>clearTimeout(timer)));saveArmed=false;await wait(validateXML(savedCapture));await wait(validateXML(observed));check();phase('editor-save-verified')}
   if(routes.size)await wait(Promise.all([...routes]));check()
   return {nativeXML,svgReply,pngReply,bounds:lastLoad.modelBounds,version:version.product,protocolVersion:version.protocolVersion,...(subsetEvidence?{subsetEvidence}:{}),...(resourceScope?{fixedResourceEvidence:resourceScope.evidence()}:{})}
  },
  async closeBrowser(){closing=true;await client.send('Browser.close',{},undefined,undefined,2000).catch(()=>{})},
  fixedResourceEvidence(){return resourceScope?.evidence()},
  assertSafe(){check();if(routes.size)throw fail('EDITOR_ROUTE_PENDING')},
  close(){closing=true;controller?.dispose();client.close()}
 }
}
