import {test} from 'node:test'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import {runInNewContext} from 'node:vm'
import {readFile} from 'node:fs/promises'
import {createCDPFrameDecoder} from '../server/rendering/cdp-frames'
import {createFixedEditorSession,blockServiceWorkers,editorHostHTML} from '../scripts/probes/cdp-editor-session.mjs'

const origin='http://127.0.0.1:12345',editorURL=origin+'/drawio/v31.5.3-fm1/index.html?embed=1',project={content:{title:'fixture'},rendering:{engine:{xml:'<mxfile/>'}}}
const runArgs={project,verifyBrowser:async()=>{},validateXML:async(xml:string)=>{assert.equal(xml,'captured')},exportScale:()=>1}
class FakeController {
 options:any;capture:any
 constructor(options:any){this.options=options}
 handle({data}:any){const event=JSON.parse(data);if(event.event==='configure')this.options.post(JSON.stringify({action:'configure'}),origin);else if(event.event==='init')this.options.post(JSON.stringify({action:'load'}),origin);else if(event.event==='load')this.options.onReady();else if(event.event==='save')this.options.onXML({reason:'save',xml:event.xml});else if(event.event==='export'&&event.format==='xml')this.capture.resolve(event.xml)}
 captureXML(){const promise=new Promise(resolve=>this.capture={resolve});this.options.post(JSON.stringify({action:'export',format:'xml',message:'capture'}),origin);return promise}
 commitAndCaptureXML(){this.options.post(JSON.stringify({action:'invokeAction',actionName:'save'}),origin);return this.captureXML()}
 dispose(){}
}
function fixture(violation?:'binding'|'frame'|'network'|'context'|'error'|'format'|'save-bad'|'subset-bad'|'large-data-url'|'websocket'|'fetch-post'|'fetch-file'|'fixed-mismatch'){
 const readable=new PassThrough(),writable=new PassThrough(),controller=new AbortController(),calls:string[]=[],formats:string[]=[],requests:any[]=[]
 const emit=(value:unknown)=>readable.write(Buffer.from(JSON.stringify(value)+'\0'))
 const event=(method:string,params:unknown,sessionId='session')=>emit({method,params,...(sessionId?{sessionId}:{})})
 const binding=(value:unknown,executionContextId=11)=>event('Runtime.bindingCalled',{name:'__editorProbeBinding',executionContextId,payload:JSON.stringify({origin,data:JSON.stringify(value)})})
 writable.on('data',(bytes:Buffer)=>{const msg=JSON.parse(bytes.toString().slice(0,-1)),{id,method,sessionId}=msg;calls.push(method);let result:any={}
  if(method==='Browser.getVersion')result={product:'HeadlessChrome/151.0.7922.34',protocolVersion:'1.3'}
  if(method==='Target.createBrowserContext')result={browserContextId:'ctx'}
  if(method==='Target.createTarget'){event('Target.targetCreated',{targetInfo:{type:'page',targetId:'target'}},'');result={targetId:'target'}}
  if(method==='Target.attachToTarget'){event('Target.attachedToTarget',{targetInfo:{targetId:'target'},sessionId:'session'},'');result={sessionId:'session'}}
  if(method==='Page.addScriptToEvaluateOnNewDocument')assert.equal(msg.params.source,blockServiceWorkers)
  if(method==='Browser.close')event('Page.frameDetached',{frameId:'child'})
  if(method==='Page.navigate'){event('Page.frameNavigated',{frame:{id:'main',url:origin+'/renderer'}});event('Runtime.executionContextCreated',{context:{id:11,origin,auxData:{frameId:'main',isDefault:true}}});event('Page.frameAttached',{frameId:'child',parentFrameId:'main'});event('Page.loadEventFired',{});result={frameId:'main'}}
  if(method==='Runtime.evaluate'){
   const expression=msg.params.expression;let value:any=true
   if(expression.startsWith('(async()=>{const families='))assert.equal(msg.params.contextId,12,'font readiness must run in the editor frame')
   if(expression.includes('verifyFixedEditorFontSubset'))value={status:violation==='subset-bad'?'failed':'complete',calls:1,loads:1,cssMatches:1,restored:true,pageFontUnchanged:true}
   if(expression.includes("document.querySelector('iframe').src=")){
    event('Page.frameNavigated',{frame:{id:'child',parentId:'main',url:editorURL}});event('Runtime.executionContextCreated',{context:{id:12,origin,auxData:{frameId:'child',isDefault:true}}})
    if(violation==='binding')binding({event:'configure'},12)
    else if(violation==='frame')event('Page.frameAttached',{frameId:'evil',parentFrameId:'child'})
    else if(violation==='context')event('Runtime.executionContextCreated',{context:{id:20,origin,auxData:{frameId:'evil',isDefault:true}}})
    else if(violation==='network')event('Network.requestWillBeSent',{request:{url:'https://external.invalid/private'}})
    else if(violation==='large-data-url')event('Network.requestWillBeSent',{request:{url:'data:image/svg+xml,'+'x'.repeat(1024*1024)}})
    else if(violation==='websocket')event('Network.webSocketCreated',{url:'wss://external.invalid/private'})
    else if(violation==='fetch-post')event('Fetch.requestPaused',{requestId:'request',request:{url:origin+'/sensitive',method:'POST'}})
    else if(violation==='fetch-file')event('Fetch.requestPaused',{requestId:'request',request:{url:'file:///sensitive',method:'GET'}})
    else if(violation==='error')event('Runtime.exceptionThrown',{})
    else binding({event:'configure'})
   }else if(expression.startsWith('window.__sendNative(')){
    let payload='';runInNewContext(expression,{window:{__sendNative:(data:string)=>payload=data}});const request=JSON.parse(payload)
    if(request.action==='configure')binding({event:'init'})
    else if(request.action==='load')binding({event:'load',xml:'<mxfile/>',modelBounds:{width:100,height:50}})
    else if(request.action==='invokeAction'&&request.actionName==='save')binding({event:'save',xml:violation==='save-bad'?'invalid':'captured'})
    else if(request.action==='export'){formats.push(request.format);requests.push(request);binding({event:'export',format:violation==='format'&&request.format==='svg'?'png':request.format,message:request,...(request.format==='xml'?{xml:'captured'}:{data:request.format})})}
   }
   result={result:{type:'boolean',value}}
  }
  emit({id,result,...(sessionId?{sessionId}:{})})
 })
 const session=createFixedEditorSession({readable,writable,createDecoder:createCDPFrameDecoder,origin,signal:controller.signal,abort:(error:Error)=>controller.abort(error),Controller:FakeController,editorURL,fonts:['fixed'],...(violation==='large-data-url'?{inboundLimit:4*1024*1024}:{}),...(violation==='fixed-mismatch'?{fixedTechnicalPNGException:true}:{})})
 return {session,calls,formats,requests,controller,close(){session.close();readable.destroy();writable.destroy()}}
}
test('full editor protocol uses one verified frame, fonts and XML then SVG then PNG',async()=>{
 const f=fixture();try{let validated=false;const value=await f.session.run({...runArgs,validateXML:async(xml:string)=>{assert.equal(xml,'captured');assert.deepEqual(f.formats,['xml']);validated=true}});assert.equal(validated,true);assert.deepEqual(f.formats,['xml','svg','png']);for(const request of f.requests.slice(1)){assert.equal(request.scale,1);assert.equal(request.border,8);assert.equal(request.background,'#ffffff');assert.equal(request.transparent,false);assert.equal(request.embedImages,true);assert.equal(request.embedFonts,false)}assert.equal(f.requests[1].asText,true);assert.equal(f.requests[2].asText,undefined);assert.equal(value.nativeXML,'captured');assert.equal(value.svgReply.data,'svg');assert.equal(value.pngReply.data,'png');assert.ok(f.calls.indexOf('Fetch.enable')<f.calls.indexOf('Page.navigate'));assert.ok(editorHostHTML.includes('e.source===frame.contentWindow'));await f.session.closeBrowser();f.session.assertSafe()}finally{f.close()}
})
test('rejects child binding spoof, unexpected frames or contexts, external requests, script errors and format mismatch',async()=>{
 for(const violation of ['binding','frame','context','network','error','format'] as const){const f=fixture(violation);try{await assert.rejects(f.session.run(runArgs));if(violation!=='format')assert.equal(f.controller.signal.aborted,true)}finally{f.close()}}
})
test('4 MiB frame mode retains the original 1 MiB resource URL restriction',async()=>{const f=fixture('large-data-url');try{await assert.rejects(f.session.run(runArgs),{code:'EDITOR_EXTERNAL_RESOURCE'})}finally{f.close()}})
test('fixed exception refuses a mismatched input before any CDP command',async()=>{const f=fixture('fixed-mismatch');try{await assert.rejects(f.session.run({...runArgs,probeSave:true,fontSubset:{subsetCSS:'other',pageCSS:'page',family:'fixed'}}),{code:'EDITOR_FIXED_RESOURCE_CONFIG'});assert.deepEqual(f.calls,[])}finally{f.close()}})
test('resource rejection diagnostics contain only classification, lengths and hash',async()=>{
 for(const [violation,url,source,reason,scheme] of [
  ['network','https://external.invalid/private','network','disallowed-url','https'],
  ['large-data-url','data:image/svg+xml,'+'x'.repeat(1024*1024),'network','url-too-long','data'],
  ['websocket','wss://external.invalid/private','websocket','websocket','wss'],
  ['fetch-post',origin+'/sensitive','fetch','non-get','http'],
  ['fetch-file','file:///sensitive','fetch','disallowed-url','file']
 ] as const){const f=fixture(violation);try{await assert.rejects(f.session.run(runArgs),(error:any)=>{assert.equal(error.code,'EDITOR_EXTERNAL_RESOURCE');assert.deepEqual(error.diagnostic,{source,reason,scheme,frame:'missing',method:violation==='fetch-post'?'other':violation==='fetch-file'?'GET':'missing',characters:url.length,bytes:Buffer.byteLength(url),sha256:createHash('sha256').update(url).digest('hex')});assert.doesNotMatch(JSON.stringify(error.diagnostic),/private|sensitive|external\.invalid|xxxx/);return true})}finally{f.close()}}
})
test('validation and dimensions fail before either image export',async()=>{for(const args of [{...runArgs,validateXML:async()=>{throw Error('invalid XML')}},{...runArgs,exportScale:()=>0.5}]){const f=fixture();try{await assert.rejects(f.session.run(args));assert.deepEqual(f.formats,['xml'])}finally{f.close()}}})
test('chrome diagnostic verifies real save event after SVG/PNG and rejects mismatched save content',async()=>{for(const bad of [false,true]){const f=fixture(bad?'save-bad':undefined),phases:string[]=[];try{const run=f.session.run({...runArgs,probeSave:true,onPhase:(name:string)=>phases.push(name)});if(bad)await assert.rejects(run);else{await run;assert.deepEqual(f.formats,['xml','svg','png','xml']);for(const name of ['editor-configure','editor-init','editor-load','editor-ready','editor-fonts-ready','editor-xml-verified','editor-svg-captured','editor-png-captured','editor-save-verified'])assert.ok(phases.includes(name));assert.ok(phases.indexOf('editor-png-captured')<phases.indexOf('editor-save-verified'))}}finally{f.close()}}})
test('fixed subset is applied only between SVG and PNG and requires complete evidence',async()=>{for(const bad of [false,true]){const f=fixture(bad?'subset-bad':undefined),phases:string[]=[];try{const run=f.session.run({...runArgs,probeSave:true,fontSubset:{subsetCSS:'x'.repeat(100001),pageCSS:'page',family:'fixed'},onPhase:(name:string)=>phases.push(name)});if(bad)await assert.rejects(run,{code:'EDITOR_SUBSET_PROOF_FAILED'});else{const result=await run;assert.equal(result.subsetEvidence.restored,true);assert.ok(phases.indexOf('editor-svg-captured')<phases.indexOf('editor-subset-installed'));assert.ok(phases.indexOf('editor-subset-verified')<phases.indexOf('editor-save-verified'))}}finally{f.close()}}})
test('cancellation does not dispatch protocol commands',async()=>{const f=fixture();try{f.controller.abort(Object.assign(Error('aborted'),{code:'ABORTED'}));await assert.rejects(f.session.run(runArgs),{code:'ABORTED'});assert.deepEqual(f.calls,[])}finally{f.close()}})
test('fixed host HTML matches the actual renderer source byte for byte',async()=>{const source=await readFile('server/rendering/renderer.ts','utf8');assert.ok(source.includes(`.send('${editorHostHTML}')`))})
