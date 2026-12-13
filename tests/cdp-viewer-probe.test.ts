import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import {constants} from 'node:fs'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createCDPFrameDecoder} from '../server/rendering/cdp-frames'
import {allowedFixedViewerURL,classifyRejectedViewerURL,createViewerCDPClient,fixedMathStartup,fixedMathSupplies} from '../scripts/probes/cdp-viewer-client.mjs'
import {checkedFixedAsset} from '../scripts/probes/cdp-viewer-assets.mjs'
import {buildSampleSubsetCSS,selectSampleSubsetFonts,technicalSampleText} from '../scripts/probes/cdp-viewer-page.mjs'
import {technicalPageFonts} from '../scripts/probes/cdp-technical-page-fonts.mjs'
import {technicalReferenceContent} from '../src/drawing/core/technical-sample'
import {buildFixedSubsetCSS} from '../scripts/probes/linux-viewer-export-driver.mjs'
import {createFixedViewerSession} from '../scripts/probes/cdp-viewer-session.mjs'
import {technicalFontDiagnostics} from '../scripts/probes/cdp-viewer-font-diagnostic.mjs'
import {svgVisibleCharacters} from '../server/rendering/svg-fonts'
import {DOMParser,XMLSerializer} from '@xmldom/xmldom'
import {compareRGBA} from '../scripts/probes/cdp-screenshot-compare.mjs'
import {fixedScreenshotMode,fixedTechnicalPNGMatches} from '../scripts/probes/cdp-technical-png-mode.mjs'
import {exportFixedViewer,installTechnicalBlobWrapper,installTechnicalChunkWrapper} from '../scripts/probes/cdp-viewer-page.mjs'
import {chunkedSvgDataUri} from '../scripts/probes/svg-data-uri-chunks.mjs'
import {typedSvgDataUri} from '../scripts/probes/svg-typed-array-uri.mjs'
import {sanitizeBlobDiagnostic} from '../scripts/probes/cdp-blob-diagnostic.mjs'
import {runInNewContext} from 'node:vm'

const origin='http://127.0.0.1:4321',fontSHA='a'.repeat(64)
test('fixed resource allowlist rejects external, malformed and other local requests',()=>{
 for(const url of [origin+'/viewer-probe?math=0',origin+'/drawio/js/viewer-static.min.js',origin+fixedMathStartup.path,origin+'/runtime-assets/fonts/NotoSansCJKsc-Regular.otf?v='+fontSHA,'data:image/png;base64,YQ==','blob:'+origin+'/abc'])assert.equal(allowedFixedViewerURL(url,origin,fontSHA),true,url)
 for(const file of fixedMathSupplies){assert.equal(allowedFixedViewerURL(origin+file.path,origin,fontSHA),true,file.path);assert.equal(allowedFixedViewerURL(origin+file.path+'?v=anything',origin,fontSHA),false,file.path);assert.equal(allowedFixedViewerURL(origin+file.path+'/other',origin,fontSHA),false,file.path)}
 for(const url of [origin+'/viewer-probe',origin+'/viewer-probe?math=1',origin+'/viewer-probe?math=0&x=1',origin+fixedMathStartup.path+'?x=1',origin+'/drawio/math4/es5/tex-svg.js',origin+'/drawio/math4/es5/other.js',origin+'/unknown',origin+'/viewer-probe?x=1','http://127.0.0.1:4322/viewer-probe?math=0','http://127.0.0.1:4321.evil.invalid/viewer-probe?math=0','file:///etc/passwd','https://example.invalid/x','blob:https://example.invalid/x','javascript:alert(1)','data:'+'x'.repeat(1024*1024)])assert.equal(allowedFixedViewerURL(url,origin,fontSHA),false,url)
})

test('eight fixed MathJax files match supply manifest and bytes exactly',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/drawio/supply.json',import.meta.url),'utf8'))
 assert.equal(fixedMathSupplies.length,8);assert.equal(new Set(fixedMathSupplies.map((file:{path:string})=>file.path)).size,8)
 for(const file of fixedMathSupplies){const relative=file.path.slice('/drawio/'.length),bytes=await readFile(new URL('../resources/drawio/vendor/'+relative,import.meta.url)),entry=manifest.files.find((item:{path:string})=>item.path===relative)
  assert.equal(bytes.length,file.bytes,file.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256,file.path);assert.equal(entry.bytes,file.bytes,file.path);assert.equal(entry.sha256,file.sha256,file.path)
 }
})

test('fixed asset validation checks no-follow, full content and cleanup on errors',async()=>{
 const source=Buffer.from('expected bytes'),digest=createHash('sha256').update(source).digest('hex')
 for(const mode of ['valid','modified','short','growth','late-error','not-file','symlink','close-error'] as const){
  const data=mode==='modified'?Buffer.from('Expected bytes'):mode==='short'?source.subarray(0,-1):mode==='growth'?Buffer.concat([source,Buffer.from('!')]):source
  let closed=0,position=0,flags=0,opened=false;const closeError=Error('close failed')
  const resolvePath=async(path:string)=>mode==='symlink'?path+'.target':path
  const openFile=async(_path:string,value:number)=>{opened=true;flags=value;return {
   async stat(){return {isFile:()=>mode!=='not-file',size:source.length}},
   async read(buffer:Buffer,offset:number,length:number){if(mode==='late-error'&&position===data.length)throw Error('late failure');const size=Math.min(length,3,data.length-position);data.copy(buffer,offset,position,position+size);position+=size;return {bytesRead:size}},
   async close(){closed++;if(mode==='close-error')throw closeError}
  }}
  if(mode==='valid'){const handle=await checkedFixedAsset('/isolated/font.js',source.length,digest,{openFile,resolvePath});assert.equal(closed,0);await handle.close();assert.equal(closed,1)}
  else{
   if(mode==='close-error')await assert.rejects(checkedFixedAsset('/isolated/font.js',source.length,'0'.repeat(64),{openFile,resolvePath}),error=>error===closeError)
   else await assert.rejects(checkedFixedAsset('/isolated/font.js',source.length,digest,{openFile,resolvePath}),mode==='late-error'?Error:{code:'FIXED_SUPPLY_REQUIRED'})
   assert.equal(closed,mode==='symlink'?0:1,mode)
  }
  if(opened)assert.equal(flags,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 }
})

test('fixed asset cancellation closes the current handle before returning',async()=>{
 const controller=new AbortController();let closed=0
 const openFile=async()=>({stat:async()=>({isFile:()=>true,size:4}),read:async()=>{controller.abort(Error('cancel'));return {bytesRead:1}},close:async()=>{closed++}})
 await assert.rejects(checkedFixedAsset('/isolated/font',4,'0'.repeat(64),{openFile,resolvePath:async(path:string)=>path,signal:controller.signal}),/cancel/);assert.equal(closed,1)
})

test('rejected URL diagnostics expose only bounded fixed categories',()=>{
 const samples=[
  ['Network.requestWillBeSent','https://secret.invalid/private?token=hidden',{event:'Network.requestWillBeSent',scheme:'https',sameOrigin:false,fixedPath:'none',pathnameSHA256:null}],
  ['Fetch.requestPaused',origin+'/drawio/js/viewer-static.min.js?secret=hidden',{event:'Fetch.requestPaused',scheme:'http',sameOrigin:true,fixedPath:'viewer-static',pathnameSHA256:createHash('sha256').update('/drawio/js/viewer-static.min.js').digest('hex')}],
  ['HTTP.request',origin+'/private?token=hidden',{event:'HTTP.request',scheme:'http',sameOrigin:true,fixedPath:'other',pathnameSHA256:createHash('sha256').update('/private').digest('hex')}],
  ['Network.webSocketCreated','wss://secret.invalid/private',{event:'Network.webSocketCreated',scheme:'wss',sameOrigin:false,fixedPath:'none',pathnameSHA256:null}],
  ['other','data:text/plain,secret',{event:'other',scheme:'data',sameOrigin:null,fixedPath:'none',pathnameSHA256:null}],
  ['Fetch.requestPaused','data:'+'x'.repeat(1024*1024),{event:'Fetch.requestPaused',scheme:'data',sameOrigin:null,fixedPath:'none',pathnameSHA256:null}]
 ] as const
 for(const [event,url,expected] of samples){const result=classifyRejectedViewerURL(event,url,origin);assert.deepEqual(result,expected);assert.doesNotMatch(JSON.stringify(result),/secret|private|hidden|token/)}
 assert.equal(classifyRejectedViewerURL('Fetch.requestPaused',origin+'/private?token=one',origin).pathnameSHA256,classifyRejectedViewerURL('Fetch.requestPaused',origin+'/private?token=two',origin).pathnameSHA256)
})

test('CDP viewer transport routes sessions, rejects mismatch and handles cancellation',async()=>{
 const readable=new PassThrough(),writable=new PassThrough(),out:Buffer[]=[],seen:unknown[]=[],controller=new AbortController();writable.on('data',(chunk:Buffer)=>out.push(chunk))
 const client=createViewerCDPClient({readable,writable,createDecoder:createCDPFrameDecoder,onEvent:value=>seen.push(value)})
 try{
  const response=client.send('Page.enable',{},'s1');assert.equal(JSON.parse(Buffer.concat(out).toString().slice(0,-1)).sessionId,'s1')
  readable.write(Buffer.from('{"method":"Page.loadEventFired","sessionId":"s1","params":{}}\0{"id":1,"sessionId":"s1","result":{}}\0'));assert.deepEqual(await response,{});assert.equal(seen.length,1)
  const pending=client.send('Runtime.evaluate',{},'s1',controller.signal);controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(pending,{code:'ABORTED'});readable.write(Buffer.from('{"id":2,"sessionId":"s1","result":{}}\0'))
  const mismatch=client.send('Page.enable',{},'s1');readable.write(Buffer.from('{"id":3,"sessionId":"other","result":{}}\0'));await assert.rejects(mismatch,{code:'CDP_PROTOCOL_FAILED'});assert.equal(client.pendingCount(),0)
 }finally{client.close();readable.destroy();writable.destroy()}
})

test('fixed subset CSS matches prior probe and keeps fixed font SHA validation',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),fontRoot=fileURLToPath(new URL('../resources/fonts/',import.meta.url))
 const actual=await buildSampleSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC'),reference=await buildFixedSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC')
 assert.equal(actual,reference);assert.equal((actual.match(/@font-face/g)??[]).length,5)
 const bad=structuredClone(manifest);bad.files.find((file:{file:string})=>file.file==='FlyMindCJKWeb-core.woff2').sha256='0'.repeat(64)
 await assert.rejects(buildSampleSubsetCSS(bad,fontRoot,'Noto Sans CJK SC'))
})

test('technical fixture selects exactly the previously verified font CSS and rejects tampering',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),fontRoot=fileURLToPath(new URL('../resources/fonts/',import.meta.url))
 const text=technicalSampleText(technicalReferenceContent('memory-technical'))
 assert.equal([...text].length,182)
 const css=await buildSampleSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC',text,true)
 assert.equal((css.match(/@font-face/g)??[]).length,14);assert.equal(Buffer.byteLength(css),1828545)
 assert.equal(createHash('sha256').update(css).digest('hex'),'339ac7f4f578c5d2f28275dd421d4c923f37b794342d618cebde58c4e18d6e02')
 const bad=structuredClone(manifest);bad.files.find((file:{file:string})=>file.file==='FlyMindCJKWeb-core.woff2').sha256='0'.repeat(64)
 await assert.rejects(buildSampleSubsetCSS(bad,fontRoot,'Noto Sans CJK SC',text,true))
 await assert.rejects(buildSampleSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC',text+'🜁',true))
})

test('technical page font rules admit only fourteen pinned exact same-origin URLs',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),text=technicalSampleText(technicalReferenceContent('memory-technical'))
 const selected=selectSampleSubsetFonts(manifest,text,true),page=technicalPageFonts(selected,'Noto Sans CJK SC'),paths=new Set<string>(page.files.map((file:{path:string})=>file.path))
 assert.equal(paths.size,14);assert.equal((page.css.match(/@font-face/g)??[]).length,14)
 for(const file of page.files){const url=origin+file.path;assert.equal(allowedFixedViewerURL(url,origin,fontSHA,true,paths),true);assert.equal(allowedFixedViewerURL(url,origin,fontSHA,false,paths),false);assert.equal(allowedFixedViewerURL(url+'&x=1',origin,fontSHA,true,paths),false);assert.equal(allowedFixedViewerURL(url.replace('127.0.0.1:4321','127.0.0.1:4322'),origin,fontSHA,true,paths),false)}
 for(const bad of [selected.slice(1),[...selected.slice(0,13),selected[0]],selected.map((item:any,index:number)=>index?item:{...item,sha256:'0'.repeat(64)}),selected.map((item:any,index:number)=>index?item:{...item,bytes:item.bytes+1})])assert.throws(()=>technicalPageFonts(bad,'Noto Sans CJK SC'),/VIEWER_FONT_INVALID/)
 assert.throws(()=>technicalPageFonts(selected,'Other'),/VIEWER_FONT_INVALID/)
})

test('larger transport budget is explicit and keeps the URL origin allowlist',async()=>{
 const url='data:image/svg+xml,'+'x'.repeat(1100000)
 assert.equal(allowedFixedViewerURL(url,origin,fontSHA),false);assert.equal(allowedFixedViewerURL(url,origin,fontSHA,true),true)
 assert.equal(allowedFixedViewerURL('https://example.invalid/x',origin,fontSHA,true),false)
 assert.equal(allowedFixedViewerURL('data:'+'x'.repeat(4*1024*1024),origin,fontSHA,true),false)
 for(const technical of [false,true]){
  const readable=new PassThrough(),writable=new PassThrough();writable.resume()
  const client=createViewerCDPClient({readable,writable,createDecoder:createCDPFrameDecoder,technical})
  try{
   const controller=new AbortController(),pending=client.send('Runtime.evaluate',{expression:'x'.repeat(1100000)},undefined,controller.signal)
   if(technical){controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(pending,{code:'ABORTED'})}
   else await assert.rejects(pending,{code:'CDP_MESSAGE_LIMIT'})
   await assert.rejects(client.send('Runtime.evaluate',{expression:'x'.repeat(2*1024*1024)}),{code:'CDP_MESSAGE_LIMIT'})
  }finally{client.close();readable.destroy();writable.destroy()}
 }
})

test('technical font diagnostic reports counts only and detects coverage and file availability',async()=>{
 const manifest={files:[{file:'FlyMindCJKWeb-one.woff2',unicodeRange:'U+41-5A'},{file:'FlyMindCJKWeb-two.woff2',unicodeRange:'U+61-7A'}]}
 const openFile=async(path:string)=>{if(path.endsWith('two.woff2'))throw Object.assign(Error('private path'),{code:'ENOENT'});return {close:async()=>{}}}
 const input='<svg xmlns="http://www.w3.org/2000/svg"><text>Secret</text></svg>'
 const result=await technicalFontDiagnostics(input,DOMParser,svgVisibleCharacters,manifest,'/private',undefined,{openFile})
 assert.equal(result.productionReturnedCharacters,true);assert.equal(result.uncoveredCharacters,0)
 assert.deepEqual([result.files.selected,result.files.opened,result.files.missing,result.files.otherErrors],[2,1,1,0])
 assert.doesNotMatch(JSON.stringify(result),/Secret|private|woff2/)
 const uncovered=await technicalFontDiagnostics('<svg xmlns="http://www.w3.org/2000/svg"><text>1</text></svg>',DOMParser,svgVisibleCharacters,manifest,'/private',undefined,{openFile})
 assert.equal(uncovered.uncoveredCharacters,1);assert.equal(uncovered.files.selected,null)
 const complex=await technicalFontDiagnostics('<svg xmlns="http://www.w3.org/2000/svg"><text>e\u0301</text></svg>',DOMParser,svgVisibleCharacters,manifest,'/private',undefined,{openFile})
 assert.equal(complex.productionReturnedCharacters,false);assert.ok(complex.complexTextCharacters>0);assert.equal(complex.files.selected,null)
})

test('technical font diagnostic closes files and respects cancellation and limits',async()=>{
 const manifest={files:[{file:'FlyMindCJKWeb-one.woff2',unicodeRange:'U+41-5A'}]},input='<svg xmlns="http://www.w3.org/2000/svg"><text>A</text></svg>'
 let closes=0;const controller=new AbortController(),openFile=async()=>({close:async()=>{closes++;controller.abort(Error('cancel'))}})
 await assert.rejects(technicalFontDiagnostics(input,DOMParser,svgVisibleCharacters,manifest,'/private',controller.signal,{openFile}),/cancel/);assert.equal(closes,1)
 await assert.rejects(technicalFontDiagnostics('x'.repeat(1024*1024+1),DOMParser,svgVisibleCharacters,manifest,'/private'),{code:'VIEWER_FONT_DIAGNOSTIC_INVALID'})
})

test('font declaration diagnostics expose only predefined categories, including unknown and unsafe syntax',async()=>{
 const manifest={files:[{file:'FlyMindCJKWeb-one.woff2',unicodeRange:'U+41-5A'}]},openFile=async()=>({close:async()=>{}})
 const svg='<svg xmlns="http://www.w3.org/2000/svg"><text style="display:flex;align-items:unsafe flex-start;justify-content:unsafe flex-end;width:1px;margin-left:-1px;constructor:private">A</text><text style="justify-content:unsafe center;justify-content:unsafe flex-start;other:secret">A</text><text style="justify-content:unsafe center;content:&quot;private&quot;">A</text><style>.private:before{content:secret}</style></svg>'
 const result=await technicalFontDiagnostics(svg,DOMParser,svgVisibleCharacters,manifest,'/private',undefined,{openFile})
 const d=result.declarations
 assert.equal(d.inlineStyles,3);assert.equal(d.styleElements,1);assert.equal(d.names.other,2);assert.equal(d.names.justifyContent,4)
 assert.equal(d.alignValues.unsafeStart,1);assert.equal(d.justifyValues.unsafeEnd,1);assert.equal(d.justifyValues.unsafeCenter,2);assert.equal(d.justifyValues.unsafeStart,1)
 assert.equal(d.numericValues.nonnegativePx,1);assert.equal(d.numericValues.negativePx,1);assert.equal(d.duplicate,1);assert.ok(d.malformed>0);assert.ok(d.disallowedCharacters>0)
 assert.equal(result.productionReturnedCharacters,false);assert.doesNotMatch(JSON.stringify(result),/private|secret|constructor|woff2/)
})

function fakeSession(unexpected:boolean|'network'|'screenshot-stall'|'screenshot-error'|'blob-stall'|'blob-unknown'|'blob-eval-error'|'chunk-stall'|'typed-stall'|'typed-unsupported'|'svg-size'|'view-drift'=false,screenshot=false,blobMode=false,chunkMode=false,typedMode=false,editorSVG=false,technicalEditor=false,normalizeView=false){
 const readable=new PassThrough(),writable=new PassThrough(),controller=new AbortController(),calls:string[]=[]
 const emit=(value:unknown)=>readable.write(Buffer.from(JSON.stringify(value)+'\0'))
 writable.on('data',(chunk:Buffer)=>{
  const message=JSON.parse(chunk.toString().slice(0,-1)),{id,method,sessionId}=message;calls.push(method)
  const event=(method:string,params:unknown)=>emit({method,params,...(sessionId?{sessionId}:{})})
  let result:unknown={}
  if(method==='Browser.getVersion')result={product:'HeadlessChrome/151.0.7922.34',protocolVersion:'1.3'}
  if(method==='Target.createBrowserContext')result={browserContextId:'ctx'}
  if(method==='Target.createTarget'){event('Target.targetCreated',{targetInfo:{targetId:'target',type:'page'}});result={targetId:'target'}}
  if(method==='Target.attachToTarget'){event('Target.attachedToTarget',{targetInfo:{targetId:'target',type:'page'},sessionId:'session'});result={sessionId:'session'}}
  if(method==='Page.navigate'){
   assert.equal(message.params.url,origin+'/viewer-probe?math=0')
   if(unexpected==='network')event('Network.requestWillBeSent',{request:{url:'https://secret.invalid/private?token=hidden'}})
   else if(unexpected===true)event('Target.attachedToTarget',{targetInfo:{targetId:'evil',type:'iframe'},sessionId:'evil'})
   else{event('Fetch.requestPaused',{requestId:'req',request:{url:origin+'/viewer-probe?math=0',method:'GET'}});event('Page.loadEventFired',{})}
  }
  if(method==='Page.captureScreenshot'){if(unexpected==='screenshot-stall')return;if(unexpected==='screenshot-error'){emit({id,error:{code:-1},sessionId});return}result={data:'YQ=='}}
  if(method==='Runtime.evaluate'){
   const expression=message.params.expression
   if(expression==='window.__probeBlobDiagnostic ?? null'){emit({id,result:{result:{type:'object',value:{stage:'canvas-error-callback',cleanup:'complete',outputError:'none',wrapperFailure:'utf16',created:0,revoked:0,pending:0,secret:'private text'}}},sessionId});return}
   if(expression.includes('__probeBlobScope;')){emit({id,result:{result:{type:'object',value:{created:1,revoked:1,pending:0}}},sessionId});return}
   if(expression.includes('__probeChunkScope;')){emit({id,result:{result:{type:'object',value:{matched:1,restored:true}}},sessionId});return}
   if(expression.startsWith('typeof TextEncoder')){emit({id,result:{result:{type:'boolean',value:unexpected!=='typed-unsupported'}},sessionId});return}
   if(chunkMode&&unexpected==='chunk-stall'&&expression.includes('exportFixedViewer'))return
   if(typedMode&&unexpected==='typed-stall'&&expression.includes('exportFixedViewer'))return
   if(blobMode&&unexpected==='blob-eval-error'&&expression.includes('exportFixedViewer')){emit({id,result:{exceptionDetails:{text:'private SVG'},result:{type:'object'}},sessionId});return}
   if(blobMode&&expression.includes('exportFixedViewer')){const own='blob:'+origin+'/12345678-1234-1234-1234-123456789abc';event('Runtime.bindingCalled',{name:'__fixedBlobRecord',payload:own});event('Network.requestWillBeSent',{request:{url:unexpected==='blob-unknown'?own+'x':own}});if(unexpected==='blob-stall')return}
   result=expression.startsWith('({url:')?{result:{type:'object',value:{url:origin+'/viewer-probe?math=0',state:'complete'}}}:expression.includes('initializeFixedViewer')?{result:{type:'boolean',value:true}}:expression.includes('exportEditorStyleSVG')?{result:{type:'object',value:{svg:'official-svg',svgWidth:unexpected==='svg-size'?'other':'753px',svgHeight:'359px',viewEvidence:{before:{scale:0.9,x:1,y:2},during:{scale:1,x:1,y:2},after:{scale:unexpected==='view-drift'?0.8:0.9,x:1,y:2}}}}}:{result:{type:'object',value:{model:'captured',svg:'svg',svgWidth:'753px',svgHeight:'359px',png:{uri:'data:image/png;base64,YQ=='}}}}
  }
  emit({id,result,...(sessionId?{sessionId}:{})})
 })
 const session=createFixedViewerSession({readable,writable,createDecoder:createCDPFrameDecoder,origin,fontSHA,signal:controller.signal,abort:(error:Error)=>controller.abort(error),technical:screenshot||blobMode||chunkMode||typedMode||technicalEditor,screenshot,blobMode,chunkMode,typedMode,editorSVG,normalizeView})
 return {session,calls,controller,close(){session.close();readable.destroy();writable.destroy()}}
}

test('cancelled fixed viewer session does not start protocol commands',async()=>{
 const f=fakeSession();try{f.controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'ABORTED'});assert.deepEqual(f.calls,[])}finally{f.close()}
})

test('typed encoder capability fails explicitly and cancellation restores scope',async()=>{
 const bad=fakeSession('typed-unsupported',false,false,false,true);try{await assert.rejects(bad.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'TYPED_BASE64_UNAVAILABLE'})}finally{bad.close()}
 const f=fakeSession('typed-stall',false,false,false,true);try{const pending=f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});await new Promise(resolve=>setImmediate(resolve));f.controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(pending,{code:'ABORTED'});await f.session.closeBrowser();assert.equal(f.session.chunkCleanupStatus(),'restored')}finally{f.close()}
})

test('chunk cancellation waits for bounded page wrapper restoration',async()=>{
 const f=fakeSession('chunk-stall',false,false,true);try{const pending=f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});await new Promise(resolve=>setImmediate(resolve));f.controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(pending,{code:'ABORTED'});await f.session.closeBrowser();assert.equal(f.session.chunkCleanupStatus(),'restored')}finally{f.close()}
})

test('blob evaluation failure reports fixed categories without forwarding exception content',async()=>{
 const f=fakeSession('blob-eval-error',false,true);try{await assert.rejects(f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),(error:any)=>{assert.equal(error.code,'VIEWER_EVALUATION_FAILED');assert.deepEqual(error.blobDiagnostic,{status:'available',stage:'canvas-error-callback',cleanup:'complete',outputError:'none',wrapperFailure:'utf16',created:0,revoked:0,pending:0});assert.doesNotMatch(JSON.stringify(error.blobDiagnostic),/private|SVG/);return true})}finally{f.close()}
 for(const value of [null,{stage:'private',cleanup:'complete',outputError:'none',wrapperFailure:'none',created:0,revoked:0,pending:0},{stage:'model',cleanup:'complete',outputError:'none',wrapperFailure:'none',created:2,revoked:0,pending:0}])assert.deepEqual(sanitizeBlobDiagnostic(value),{status:'unavailable'})
})

test('blob cancellation waits for bounded page revoke and blocks unrelated blob URLs',async()=>{
 const f=fakeSession('blob-stall',false,true);try{const pending=f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});await new Promise(resolve=>setImmediate(resolve));f.controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(pending,{code:'ABORTED'});await f.session.closeBrowser();assert.equal(f.session.blobCleanupStatus(),'revoked');assert.ok(f.calls.includes('Runtime.addBinding'))}finally{f.close()}
 const denied=fakeSession('blob-unknown',false,true);try{await assert.rejects(denied.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'VIEWER_UNEXPECTED_NETWORK'})}finally{denied.close()}
})

test('screenshot mode sends only the fixed clip and checks page after capture',async()=>{
 const f=fakeSession(false,true);try{const value=await f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});assert.equal(value.output.png.uri,'data:image/png;base64,YQ==');assert.equal(f.calls.filter(method=>method==='Page.captureScreenshot').length,1);assert.ok(f.calls.lastIndexOf('Runtime.evaluate')>f.calls.indexOf('Page.captureScreenshot'))}finally{f.close()}
})

test('screenshot mode cancellation rejects while a capture is pending',async()=>{
 const f=fakeSession('screenshot-stall',true);try{const pending=f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});await new Promise(resolve=>setImmediate(resolve));assert.ok(f.calls.includes('Page.captureScreenshot'));f.controller.abort(Object.assign(Error('cancel'),{code:'ABORTED'}));await assert.rejects(pending,{code:'ABORTED'})}finally{f.close()}
})

test('screenshot command failure does not return a captured result',async()=>{
 const f=fakeSession('screenshot-error',true);try{await assert.rejects(f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'CDP_COMMAND_FAILED'})}finally{f.close()}
})

test('captureScreenshot is unavailable outside the fixed mode or for a changed clip',async()=>{
 const clip={format:'png',fromSurface:true,captureBeyondViewport:false,clip:{x:0,y:0,width:1842,height:1568,scale:1}}
 for(const screenshot of [false,true]){const readable=new PassThrough(),writable=new PassThrough(),client=createViewerCDPClient({readable,writable,createDecoder:createCDPFrameDecoder,technical:true,screenshot});try{await assert.rejects(client.send('Page.captureScreenshot',screenshot?{...clip,clip:{...clip.clip,width:1841}}:clip),{code:'CDP_PROBE_CONFIG'})}finally{client.close();readable.destroy();writable.destroy()}}
})

test('technical MCP screenshot requires parent restore and the exact screenshot baseline',()=>{
 const options={technical:true,ipcMode:true,parentRestore:true,pageSubset:false}
 assert.equal(fixedScreenshotMode('1',options),true);assert.equal(fixedScreenshotMode('0',options),false)
 for(const bad of [{...options,technical:false},{...options,parentRestore:false},{...options,pageSubset:true}])assert.throws(()=>fixedScreenshotMode('1',bad),/ISOLATION_REQUIRED/)
 assert.equal(fixedScreenshotMode('1',{technical:true,ipcMode:false,parentRestore:false,pageSubset:true}),true)
 assert.throws(()=>fixedScreenshotMode('1',{technical:false,ipcMode:false,parentRestore:false,pageSubset:true}),/ISOLATION_REQUIRED/)
 assert.throws(()=>fixedScreenshotMode('other',options),/ISOLATION_REQUIRED/)
 const shot={width:1842,height:1568,sha256:'0ce001045bbe14f9da16b6d6d39c46d8099075b0e569034350db58ce6368bee9'},native={...shot,sha256:'8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb'}
 assert.equal(fixedTechnicalPNGMatches(shot,true),true);assert.equal(fixedTechnicalPNGMatches(native,false),true)
 assert.equal(fixedTechnicalPNGMatches(native,true),false);assert.equal(fixedTechnicalPNGMatches({...shot,width:1841},true),false)
})

test('RGBA comparison records exact pixel and channel differences without tolerance',()=>{
 assert.deepEqual(compareRGBA(Buffer.from([0,1,2,255,4,5,6,255]),Buffer.from([0,1,2,255,4,3,9,255]),2,1),{width:2,height:1,differingPixels:1,differingChannels:2,maxChannelDelta:3,meanAbsoluteChannelDelta:5/8,exact:false})
 assert.equal(compareRGBA(Buffer.alloc(4),Buffer.alloc(4),1,1).exact,true);assert.throws(()=>compareRGBA(Buffer.alloc(3),Buffer.alloc(3),1,1),/SCREENSHOT_COMPARISON_INVALID/)
})

test('blob wrapper preserves fixed SVG UTF-8, delegates unrelated inputs and revokes once',async()=>{
 const css='x'.repeat(1000001),created:Blob[]=[],revoked:string[]=[],recorded:string[]=[],window:any={__fixedBlobRecord:(url:string)=>recorded.push(url)},Editor:any={createSvgDataUri:(value:string)=>'original:'+value}
 const context={window,Editor,Blob,URL:{createObjectURL:(blob:Blob)=>{created.push(blob);return 'blob:fixed'},revokeObjectURL:(url:string)=>revoked.push(url)},Error,URIError}
 const install=runInNewContext('('+installTechnicalBlobWrapper.toString()+')',context),original=Editor.createSvgDataUri,scope=install({exportCSS:css})
 assert.equal(Editor.createSvgDataUri('other'),'original:other')
 const svg='<svg>'+css+' 中文😀\0</svg>';assert.equal(Editor.createSvgDataUri(svg),'blob:fixed');assert.deepEqual(recorded,['blob:fixed'])
 assert.equal(created[0].type,'image/svg+xml;charset=utf-8');assert.deepEqual(Buffer.from(await created[0].arrayBuffer()),Buffer.from(unescape(encodeURIComponent(svg)),'latin1'))
 assert.throws(()=>Editor.createSvgDataUri(svg),/multiple fixed blob exports/)
 assert.deepEqual({...scope.cleanup()},{created:1,revoked:1,pending:0});assert.deepEqual(revoked,['blob:fixed']);assert.equal(Editor.createSvgDataUri,original);assert.equal(window.__probeBlobScope,undefined)
})

test('blob wrapper rejects unpaired surrogates and conflicting XML encoding without creating URLs',()=>{
 const css='x'.repeat(1000001);let created=0;const window:any={__fixedBlobRecord:()=>{}},Editor:any={createSvgDataUri:()=>''}
 const install=runInNewContext('('+installTechnicalBlobWrapper.toString()+')',{window,Editor,Blob,URL:{createObjectURL:()=>{created++;return 'blob:fixed'},revokeObjectURL:()=>{}},Error,URIError})
 for(const [bad,stage] of [['<svg>'+css+'\ud800</svg>','utf16'],['<svg>'+css+'\udfff</svg>','utf16'],['<?xml version="1.0" encoding="iso-8859-1"?><svg>'+css+'</svg>','xml-encoding']]){window.__probeBlobDiagnostic={stage:'vendor-start',cleanup:'not-started',outputError:'none',wrapperFailure:'none',created:0,revoked:0,pending:0};const scope=install({exportCSS:css});assert.throws(()=>Editor.createSvgDataUri(bad));assert.equal(window.__probeBlobDiagnostic.wrapperFailure,stage);assert.deepEqual({...scope.cleanup()},{created:0,revoked:0,pending:0});assert.equal(window.__probeBlobDiagnostic.cleanup,'complete')}
 assert.equal(created,0)
})

test('blob wrapper recognizes the unique vendor-serialized real font CSS and rejects duplicates',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),fontRoot=fileURLToPath(new URL('../resources/fonts/',import.meta.url)),text=technicalSampleText(technicalReferenceContent('memory-technical'))
 const css=await buildSampleSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC',text,true),doc=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg"/>','application/xml'),style=doc.createElementNS('http://www.w3.org/2000/svg','style');style.appendChild(doc.createTextNode(css));doc.documentElement.appendChild(style)
 const svg=new XMLSerializer().serializeToString(doc).replace(/\n/g,'&#xa;'),marker=css.replace(/\n/g,'&#xa;')
 assert.equal(svg.includes(css),false);assert.equal(svg.indexOf(marker),svg.lastIndexOf(marker));assert.ok(svg.includes(marker))
 const blobs:Blob[]=[],revoked:string[]=[],window:any={__fixedBlobRecord:()=>{}},Editor:any={createSvgDataUri:(value:string)=>'original:'+value}
 const install=runInNewContext('('+installTechnicalBlobWrapper.toString()+')',{window,Editor,Blob,URL:{createObjectURL:(value:Blob)=>{blobs.push(value);return 'blob:fixed'},revokeObjectURL:(value:string)=>revoked.push(value)},Error,URIError})
 let scope=install({exportCSS:css});assert.equal(Editor.createSvgDataUri(svg),'blob:fixed');assert.equal(await blobs[0].text(),svg);assert.deepEqual({...scope.cleanup()},{created:1,revoked:1,pending:0})
 scope=install({exportCSS:css});assert.throws(()=>Editor.createSvgDataUri('<svg>'+marker+marker+'</svg>'),/duplicate fixed CSS marker/);assert.deepEqual({...scope.cleanup()},{created:0,revoked:0,pending:0});assert.equal(blobs.length,1);assert.deepEqual(revoked,['blob:fixed'])
})

test('chunk wrapper retains exact vendor URI, delegates others and restores after failure',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),fontRoot=fileURLToPath(new URL('../resources/fonts/',import.meta.url)),text=technicalSampleText(technicalReferenceContent('memory-technical'))
 const css=await buildSampleSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC',text,true),marker=css.replace(/\n/g,'&#xa;'),svg='<svg>'+marker+'中文😀</svg>'
 const window:any={},Editor:any={createSvgDataUri:(value:string)=>'original:'+value},original=Editor.createSvgDataUri
 const install=runInNewContext('('+installTechnicalChunkWrapper.toString()+')',{window,Editor,Error}),scope=install({exportCSS:css},chunkedSvgDataUri)
 assert.equal(Editor.createSvgDataUri('other'),'original:other')
 assert.equal(Editor.createSvgDataUri(svg),'data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(svg))))
 assert.throws(()=>Editor.createSvgDataUri(svg),/duplicate fixed CSS marker/)
 const evidence=scope.cleanup();assert.equal(evidence.matched,1);assert.equal(evidence.restored,true);assert.equal(Editor.createSvgDataUri,original);assert.equal(window.__probeChunkScope,undefined)
 const broken=install({exportCSS:css},chunkedSvgDataUri);try{assert.throws(()=>Editor.createSvgDataUri(svg+'\ud800'),{name:'URIError'})}finally{assert.equal(broken.cleanup().restored,true)}
 const duplicate=install({exportCSS:css},chunkedSvgDataUri);try{assert.throws(()=>Editor.createSvgDataUri(marker+marker),/duplicate fixed CSS marker/)}finally{assert.equal(duplicate.cleanup().restored,true)}
})

test('typed UTF-8 base64 matches vendor with Unicode, padding and real fixed font CSS',async()=>{
 class MockBytes extends Uint8Array {toBase64(options:any){assert.deepEqual({...options},{alphabet:'base64',omitPadding:false});return Buffer.from(this).toString('base64')}}
 class MockEncoder {encode(value:string){return new MockBytes(new TextEncoder().encode(value))}}
 const typed=runInNewContext('('+typedSvgDataUri.toString()+')',{TextEncoder:MockEncoder,Uint8Array:MockBytes,Error,TypeError,URIError})
 const manifest=JSON.parse(await readFile(new URL('../resources/fonts/web/manifest.json',import.meta.url),'utf8')),fontRoot=fileURLToPath(new URL('../resources/fonts/',import.meta.url)),text=technicalSampleText(technicalReferenceContent('memory-technical')),css=await buildSampleSubsetCSS(manifest,fontRoot,'Noto Sans CJK SC',text,true),svg='<svg>'+css.replace(/\n/g,'&#xa;')+'中文😀</svg>'
 for(const value of ['', 'a','ab','abc','abcd','中😀𠮷','\0\n<&"','x'.repeat(65535)+'😀尾',svg])assert.equal(typed(value),'data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(value))))
 for(const value of ['\ud800','\udfff','a\ud800b','x'.repeat(65535)+'\ud800x'])assert.throws(()=>typed(value),{name:'URIError'})
 assert.throws(()=>typed(12),{name:'TypeError'})
 class UnsupportedBytes extends Uint8Array {} Object.defineProperty(UnsupportedBytes.prototype,'toBase64',{value:undefined})
 const unavailable=runInNewContext('('+typedSvgDataUri.toString()+')',{TextEncoder:MockEncoder,Uint8Array:UnsupportedBytes,Error,TypeError,URIError});assert.throws(()=>unavailable('x'),/TYPED_BASE64_UNAVAILABLE/)
 const window:any={},Editor:any={createSvgDataUri:(value:string)=>'original:'+value},original=Editor.createSvgDataUri,install=runInNewContext('('+installTechnicalChunkWrapper.toString()+')',{window,Editor,Error}),scope=install({exportCSS:css},typed)
 try{assert.equal(Editor.createSvgDataUri(svg),typed(svg));assert.throws(()=>Editor.createSvgDataUri(svg),/duplicate fixed CSS marker/)}finally{assert.equal(scope.cleanup().restored,true)}assert.equal(Editor.createSvgDataUri,original)
})

test('native export restores chunk scope and editor state on vendor failure',async()=>{
 const load=()=>{},state={pending:0,active:false,calls:0};function Editor(){};Editor.prototype.loadFonts=load;Editor.prototype.fontCss='page'
 const graph={getModel:()=>({}),getGraphBounds:()=>({width:10,height:10}),getSvg:()=>({getAttribute:()=>''}),getCustomFonts:()=>[]}
 const editor:any={graph,fontCss:'page',exportToCanvas:(...args:any[])=>args[4](Error('failed'))},window:any={__viewerProbe:{graph,editor},__probeFontLoadTracker:{state:()=>state,wrapper:load}}
 let cleanups=0;const install=()=>({cleanup:()=>{cleanups++;return {matched:0,restored:true}}})
 const render=runInNewContext('('+exportFixedViewer.toString()+')',{window,Editor,mxCodec:function(){this.encode=()=>({})},XMLSerializer:function(){this.serializeToString=()=>'model'},mxUtils:{getXml:()=>'<svg/>'},document:{},setTimeout,clearTimeout,Error,Promise})
 await assert.rejects(render({exportCSS:'font',pageCSS:'page',family:'family',chunkMode:true},install),/canvas failed/);assert.equal(cleanups,1);assert.equal(Object.hasOwn(editor,'resolvedFontCss'),false);assert.equal(state.active,false)
})

test('fixed session enables interception before navigation and returns captured data',async()=>{
 const f=fakeSession();try{
  const result=await f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}})
  assert.equal(result.output.model,'captured');assert.ok(f.calls.indexOf('Fetch.enable')<f.calls.indexOf('Page.navigate'));assert.ok(f.calls.includes('Fetch.continueRequest'));f.session.assertSafe()
 }finally{f.close()}
})

test('editor SVG diagnostic retains the original and accepts matching dimensions for both fixed sample sizes',async()=>{
 for(const technical of [false,true]){const f=fakeSession(false,false,false,false,false,true,technical);try{const result=await f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});assert.equal(result.output.svg,'official-svg');assert.equal(result.output.previousSVG,'svg');f.session.assertSafe()}finally{f.close()}}
 const bad=fakeSession('svg-size',false,false,false,false,true,true);try{await assert.rejects(bad.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'VIEWER_OUTPUT_INVALID'})}finally{bad.close()}
})
test('view-normalized diagnostic rejects drift and preserves evidence only for the fixed technical sample',async()=>{
 const good=fakeSession(false,false,false,false,false,true,true,true);try{const result=await good.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}});assert.equal(result.output.viewEvidence.during.scale,1);assert.equal(result.output.viewEvidence.after.scale,0.9)}finally{good.close()}
 const bad=fakeSession('view-drift',false,false,false,false,true,true,true);try{await assert.rejects(bad.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'VIEWER_OUTPUT_INVALID'})}finally{bad.close()}
})

test('unexpected child target aborts rather than resuming it',async()=>{
 const f=fakeSession(true);try{await assert.rejects(f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'VIEWER_UNEXPECTED_TARGET'})}finally{f.close()}
})

test('rejected network event stays blocked and emits no URL details',async()=>{
 const f=fakeSession('network');try{
  await assert.rejects(f.session.run({xml:'fixed',pageCSS:'page',exportCSS:'export',family:'Noto Sans CJK SC',verifyBrowser:async()=>{}}),{code:'VIEWER_UNEXPECTED_NETWORK'})
  const summary=f.session.rejectionSummary();assert.deepEqual(summary,{total:1,items:[{event:'Network.requestWillBeSent',scheme:'https',sameOrigin:false,fixedPath:'none',pathnameSHA256:null}],truncated:false});assert.doesNotMatch(JSON.stringify(summary),/secret|private|hidden|token/)
 }finally{f.close()}
})
