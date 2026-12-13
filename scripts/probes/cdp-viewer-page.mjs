import {constants} from 'node:fs'
import {open} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
// Fixed synthetic sample only. These functions are serialized into the one
// isolated CDP page; no caller-supplied scripts or user data are accepted.
export const viewerCSP="default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob:; form-action 'none'; base-uri 'self'"
export const viewerHTML=`<!doctype html><meta charset="utf-8"><div id="graph" style="width:1800px;height:1200px;pointer-events:none"></div><script>window.DRAWIO_BASE_URL='/drawio';window.PROXY_URL='/blocked-proxy';window.STYLE_PATH='/drawio/styles';window.SHAPES_PATH='/drawio/shapes';window.STENCIL_PATH='/drawio/stencils';window.DRAW_MATH_URL='/drawio/math4/es5';window.GRAPH_IMAGE_PATH='/drawio/img';window.mxImageBasePath='/drawio/mxgraph/images';window.mxBasePath='/drawio/mxgraph/';</script><script src="/drawio/js/viewer-static.min.js"></script>`
export const fontText='内存隔离核验核对中文需求完成通过中文流程核对中文需求完成通过'

export function technicalSampleText(content){
 const strings=[],visit=value=>{if(typeof value==='string')strings.push(value);else if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')Object.values(value).forEach(visit)}
 visit(content)
 return [...new Set([...strings.join(''),...fontText,...Array.from({length:95},(_,i)=>String.fromCharCode(i+32))].filter(c=>c.codePointAt(0)>=32))].join('')
}
export function selectSampleSubsetFonts(manifest,text=fontText,technical=false){
 const wanted=[...new Set([...text].map(char=>char.codePointAt(0)))],matches=new Map(wanted.map(cp=>[cp,0])),selected=[]
 if(!Array.isArray(manifest?.files))throw Error('VIEWER_FONT_INVALID')
 for(const item of manifest.files){
  if(!/^FlyMindCJKWeb-[A-Za-z0-9-]+\.woff2$/.test(item.file)||!Number.isSafeInteger(item.bytes)||item.bytes<1||!/^[a-f0-9]{64}$/.test(item.sha256)||typeof item.unicodeRange!=='string')throw Error('VIEWER_FONT_INVALID')
  let hit=false
  for(const part of item.unicodeRange.split(',')){const match=/^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/.exec(part);if(!match)throw Error('VIEWER_FONT_RANGE');const a=parseInt(match[1],16),b=match[2]?parseInt(match[2],16):a;if(a>b||b>0x10ffff||a<=0xdfff&&b>=0xd800)throw Error('VIEWER_FONT_RANGE');for(const cp of wanted)if(cp>=a&&cp<=b){matches.set(cp,matches.get(cp)+1);hit=true}}
  if(hit)selected.push(item)
 }
 if(selected.length!==(technical?14:5)||[...matches.values()].some(count=>count!==1))throw Error('VIEWER_FONT_COVERAGE')
 return selected
}
// Same selection contract, with an event-loop yield between bounded manifest
// entries so cloud heartbeats and the pressure monitor can run in this probe.
export async function selectSampleSubsetFontsCooperative(manifest,text=fontText,technical=false,signal){
 const wanted=[...new Set([...text].map(char=>char.codePointAt(0)))],matches=new Map(wanted.map(cp=>[cp,0])),selected=[]
 if(!Array.isArray(manifest?.files))throw Error('VIEWER_FONT_INVALID')
 for(const item of manifest.files){
  signal?.throwIfAborted()
  if(!/^FlyMindCJKWeb-[A-Za-z0-9-]+\.woff2$/.test(item.file)||!Number.isSafeInteger(item.bytes)||item.bytes<1||!/^[a-f0-9]{64}$/.test(item.sha256)||typeof item.unicodeRange!=='string')throw Error('VIEWER_FONT_INVALID')
  let hit=false
  for(const part of item.unicodeRange.split(',')){const match=/^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/.exec(part);if(!match)throw Error('VIEWER_FONT_RANGE');const a=parseInt(match[1],16),b=match[2]?parseInt(match[2],16):a;if(a>b||b>0x10ffff||a<=0xdfff&&b>=0xd800)throw Error('VIEWER_FONT_RANGE');for(const cp of wanted)if(cp>=a&&cp<=b){matches.set(cp,matches.get(cp)+1);hit=true}}
  if(hit)selected.push(item)
  await new Promise(resolve=>setImmediate(resolve))
 }
 signal?.throwIfAborted()
 if(selected.length!==(technical?14:5)||[...matches.values()].some(count=>count!==1))throw Error('VIEWER_FONT_COVERAGE')
 return selected
}
export async function buildSampleSubsetCSS(manifest,fontRoot,family,text=fontText,technical=false,{cooperative=false,signal}={}){
 const selected=cooperative?await selectSampleSubsetFontsCooperative(manifest,text,technical,signal):selectSampleSubsetFonts(manifest,text,technical)
 const rules=[]
 for(const item of selected){signal?.throwIfAborted();if(item.bytes>256*1024)throw Error('VIEWER_FONT_INVALID');const handle=await open(join(fontRoot,'web',item.file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{const info=await handle.stat();if(!info.isFile()||info.size!==item.bytes)throw Error('VIEWER_FONT_INVALID');const bytes=await handle.readFile();if(bytes.length!==item.bytes||createHash('sha256').update(bytes).digest('hex')!==item.sha256)throw Error('VIEWER_FONT_INVALID');rules.push(`@font-face{font-family:"${family}";src:url("data:application/font-woff2;charset=utf-8;base64,${bytes.toString('base64')}") format("woff2");font-style:normal;font-weight:400;font-display:block;unicode-range:${item.unicodeRange};}`)}finally{await handle.close()}
 }
 signal?.throwIfAborted()
 const css=rules.join('\n');if(Buffer.byteLength(css)>2*1024*1024||technical&&(Buffer.byteLength(css)!==1828545||createHash('sha256').update(css).digest('hex')!=='339ac7f4f578c5d2f28275dd421d4c923f37b794342d618cebde58c4e18d6e02'))throw Error('VIEWER_FONT_INVALID');return css
}

export async function initializeFixedViewer({xml,pageCSS,family,text}){
 if(typeof GraphViewer!=='function'||typeof Editor!=='function')throw Error('viewer unavailable')
 const original=Editor.prototype.loadFonts,states=new WeakMap()
 if(typeof original!=='function')throw Error('font API unavailable')
 const state=editor=>{let value=states.get(editor);if(!value){value={pending:0,active:false,calls:0};states.set(editor,value)}return value}
 const wrapper=function(then){const item=state(this);item.pending++;if(item.active)item.calls++;let finished=false
  const done=(...args)=>{if(!finished){finished=true;item.pending--}if(typeof then==='function')return then.apply(this,args)}
  try{return original.call(this,done)}catch(error){if(!finished)item.pending--;throw error}
 }
 Editor.prototype.loadFonts=wrapper;window.__probeFontLoadTracker={state,wrapper};Editor.configureFontCss(pageCSS)
 for(const weight of ['normal','bold'])for(const char of new Set(text)){
  const spec=`${weight} ${weight==='bold'?25:16}px "${family}"`,faces=await document.fonts.load(spec,char)
  if(!faces.length||faces.some(face=>face.status!=='loaded')||!document.fonts.check(spec,char))throw Error('font not ready')
 }
 await document.fonts.ready
 const doc=mxUtils.parseXml(xml);if(doc.getElementsByTagName('parsererror').length)throw Error('invalid XML')
 const viewer=new GraphViewer(document.getElementById('graph'),doc.documentElement,{'responsive':false,'auto-fit':false,'auto-crop':false,'auto-origin':false,'browser-translate':false,'show-note-icons':false,'show-link-icons':false,'show-tooltip-icons':false,lightbox:false,nav:false,border:8,zoom:1})
 if(!viewer.graph||!viewer.editor)throw Error('viewer unavailable')
 viewer.graph.enableFlowAnimation=false;viewer.graph.setEnabled(false);viewer.graph.setPanning(false);window.__viewerProbe=viewer
 return true
}

// Installed only inside the one fixed native-export evaluation. Other vendor
// calls retain the original function; no user XML is accepted by this probe.
export function installTechnicalBlobWrapper({exportCSS}){
 if(window.__probeBlobScope||typeof exportCSS!=='string'||exportCSS.length<1000000)throw Error('blob scope invalid')
 const descriptor=Object.getOwnPropertyDescriptor(Editor,'createSvgDataUri')
 if(!descriptor||!('value'in descriptor)||typeof descriptor.value!=='function'||!descriptor.writable||!descriptor.configurable)throw Error('blob wrapper unavailable')
 const urls=new Set(),scope={created:0,revoked:0,cleanup}
 const original=descriptor.value
 // mxUtils.getXml serializes every literal LF as &#xa; before this call.
 const serializedCSS=exportCSS.replace(/\n/g,'&#xa;')
 const diagnostic=window.__probeBlobDiagnostic,stage=value=>{if(diagnostic)diagnostic.stage=value}
 function wrapper(svg){
  if(typeof svg!=='string')return original.apply(this,arguments)
  const marker=svg.indexOf(serializedCSS);if(marker<0)return original.apply(this,arguments)
  try{
  if(svg.indexOf(serializedCSS,marker+1)!==-1)throw Error('duplicate fixed CSS marker')
  if(scope.created!==0)throw Error('multiple fixed blob exports')
  stage('utf16')
  for(let i=0;i<svg.length;i++){const c=svg.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const n=svg.charCodeAt(++i);if(!(n>=0xdc00&&n<=0xdfff))throw new URIError('URI malformed')}else if(c>=0xdc00&&c<=0xdfff)throw new URIError('URI malformed')}
  stage('xml-encoding');const declaration=/^\s*<\?xml\b([\s\S]*?)\?>/i.exec(svg)
  if(declaration){const encoding=/\bencoding\s*=\s*(['"])([^'"]+)\1/i.exec(declaration[1]);if(encoding&&!/^utf-8$/i.test(encoding[2]))throw Error('unsupported SVG encoding')}
  stage('blob-create');const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8',endings:'transparent'}));urls.add(url);scope.created++;if(diagnostic){diagnostic.created=scope.created;diagnostic.pending=urls.size}
  stage('blob-register')
  if(typeof window.__fixedBlobRecord!=='function')throw Error('blob recorder unavailable')
  window.__fixedBlobRecord(url);stage('blob-returned');return url
  }catch(error){if(diagnostic)diagnostic.wrapperFailure=['utf16','xml-encoding','blob-create','blob-register'].includes(diagnostic.stage)?diagnostic.stage:'other';throw error}
 }
 function cleanup(){
  let failure
  for(const url of urls){try{URL.revokeObjectURL(url);urls.delete(url);scope.revoked++}catch(error){failure??=error}}
  if(Editor.createSvgDataUri===wrapper)Object.defineProperty(Editor,'createSvgDataUri',descriptor)
  else if(Editor.createSvgDataUri!==original)failure??=Error('blob wrapper changed')
  if(urls.size===0&&Editor.createSvgDataUri===original&&window.__probeBlobScope===scope)delete window.__probeBlobScope
  if(diagnostic){diagnostic.created=scope.created;diagnostic.revoked=scope.revoked;diagnostic.pending=urls.size;diagnostic.cleanup=failure?'failed':'complete'}
  if(failure)throw failure
  return {created:scope.created,revoked:scope.revoked,pending:urls.size}
 }
 Object.defineProperty(Editor,'createSvgDataUri',{...descriptor,value:wrapper});window.__probeBlobScope=scope
 return scope
}

// Fixed technical export only; supplied chunker is the existing byte-identical
// probe algorithm. All unrelated vendor calls retain the original function.
export function installTechnicalChunkWrapper({exportCSS},chunker){
 if(window.__probeChunkScope||typeof exportCSS!=='string'||exportCSS.length<1000000||typeof chunker!=='function')throw Error('chunk scope invalid')
 const descriptor=Object.getOwnPropertyDescriptor(Editor,'createSvgDataUri')
 if(!descriptor||!('value'in descriptor)||typeof descriptor.value!=='function'||!descriptor.writable||!descriptor.configurable)throw Error('chunk wrapper unavailable')
 const original=descriptor.value,serializedCSS=exportCSS.replace(/\n/g,'&#xa;'),scope={matched:0,inputUnits:0,outputUnits:0,cleanup}
 function wrapper(svg){
  if(typeof svg!=='string')return original.apply(this,arguments)
  const marker=svg.indexOf(serializedCSS);if(marker<0)return original.apply(this,arguments)
  if(svg.indexOf(serializedCSS,marker+1)!==-1||scope.matched!==0)throw Error('duplicate fixed CSS marker')
  const result=chunker(svg);scope.matched++;scope.inputUnits=svg.length;scope.outputUnits=result.length;return result
 }
 function cleanup(){
  if(Editor.createSvgDataUri===wrapper)Object.defineProperty(Editor,'createSvgDataUri',descriptor)
  else if(Editor.createSvgDataUri!==original)throw Error('chunk wrapper changed')
  if(window.__probeChunkScope===scope)delete window.__probeChunkScope
  return {matched:scope.matched,inputUnits:scope.inputUnits,outputUnits:scope.outputUnits,restored:Editor.createSvgDataUri===original}
 }
 Object.defineProperty(Editor,'createSvgDataUri',{...descriptor,value:wrapper});window.__probeChunkScope=scope;return scope
}

export async function exportFixedViewer({exportCSS,pageCSS,family,blobMode=false,chunkMode=false},installEncoding){
 const diagnostic=blobMode?{stage:'model',cleanup:'not-started',outputError:'none',wrapperFailure:'none',created:0,revoked:0,pending:0}:undefined
 if(diagnostic)window.__probeBlobDiagnostic=diagnostic
 const stage=value=>{if(diagnostic)diagnostic.stage=value}
 const viewer=window.__viewerProbe,graph=viewer.graph,editor=viewer.editor,tracker=window.__probeFontLoadTracker
 const model=()=>new XMLSerializer().serializeToString(new mxCodec().encode(graph.getModel()))
 const before=model(),bounds=graph.getGraphBounds(),svgRoot=graph.getSvg('#ffffff',1,8),svg=mxUtils.getXml(svgRoot),state=tracker.state(editor)
 stage('font-state');if(state.pending||Editor.prototype.loadFonts!==tracker.wrapper||Object.values(editor.cachedFonts??{}).some(value=>typeof value!=='string')||editor.graph.getCustomFonts().length||editor.fontCss!==pageCSS||Editor.prototype.fontCss!==pageCSS)throw Error('font state unsafe')
 const original=Object.getOwnPropertyDescriptor(editor,'resolvedFontCss'),old=editor.resolvedFontCss
 if(original&&(!('value'in original)||!original.writable||!original.configurable)||!original&&!Object.isExtensible(editor))throw Error('font state cannot restore')
 Object.defineProperty(editor,'resolvedFontCss',{value:exportCSS,writable:true,configurable:true,enumerable:original?.enumerable??true});state.active=true;state.calls=0
 let restored=false
 const restore=()=>{if(restored)return;restored=true;state.active=false;if(original)Object.defineProperty(editor,'resolvedFontCss',original);else delete editor.resolvedFontCss}
 let encodingScope
 try{
  if(blobMode||chunkMode){stage('wrapper-install');if(typeof installEncoding!=='function')throw Error('encoding wrapper missing');encodingScope=installEncoding({exportCSS})}
  stage('vendor-start');const png=await new Promise((yes,no)=>{let timer,finished=false;const finish=(error,value)=>{if(finished)return;finished=true;clearTimeout(timer);error?no(error):yes(value)};if(blobMode||chunkMode)timer=setTimeout(()=>{stage('canvas-timeout');finish(Error('export timed out'))},8000)
   try{editor.exportToCanvas((canvas,root)=>{try{
   if(finished)return
   stage('canvas-callback');stage('canvas-font-proof')
   if(editor.resolvedFontCss!==exportCSS||state.pending||state.calls!==1||!root||[...root.getElementsByTagName('style')].filter(style=>style.textContent===exportCSS).length!==1)throw Error('font proof failed')
   stage('canvas-bounds');if(canvas.width>2048||canvas.height>2048||canvas.width*canvas.height>4*1024*1024)throw Error('canvas limit')
   stage('png-data');let uri;try{uri=canvas.toDataURL('image/png')}catch(error){stage('png-data-error');if(diagnostic)diagnostic.outputError=error?.name==='SecurityError'?'security':'other';throw error}
   finish(undefined,{uri,width:canvas.width,height:canvas.height})
  }catch(error){finish(error)}},null,null,'#ffffff',()=>{stage('canvas-error-callback');finish(Error('canvas failed'))},true,true,1,false,false,null,null,8)}catch(error){if(diagnostic&&diagnostic.stage==='vendor-start')stage('canvas-vendor-throw');finish(error)} })
  restore()
  const encodingEvidence=encodingScope?.cleanup();if(blobMode&&(!encodingEvidence||encodingEvidence.created!==1||encodingEvidence.revoked!==1||encodingEvidence.pending!==0))throw Error('blob cleanup failed')
  if(chunkMode&&(!encodingEvidence||encodingEvidence.matched!==1||!encodingEvidence.restored))throw Error('chunk cleanup failed')
  stage('post-state');if(editor.resolvedFontCss!==old||editor.fontCss!==pageCSS||Editor.prototype.fontCss!==pageCSS||Editor.prototype.loadFonts!==tracker.wrapper||editor.graph.getCustomFonts().length||document.fonts.status!=='loaded'||!document.fonts.check(`16px "${family}"`,'核对中文需求完成通过')||before!==model())throw Error('viewer state changed')
  stage('complete')
  return {model:before,svg,svgWidth:svgRoot.getAttribute('width'),svgHeight:svgRoot.getAttribute('height'),bounds:{width:bounds.width,height:bounds.height},png,...(blobMode?{blobEvidence:encodingEvidence}:{}),...(chunkMode?{chunkEvidence:encodingEvidence}:{})}
 }finally{restore();encodingScope?.cleanup()}
}

// Fixed technical component only. The native canvas path remains unchanged.
export async function prepareTechnicalScreenshot({pageCSS,family,text}){
 const viewer=window.__viewerProbe,graph=viewer.graph,editor=viewer.editor,tracker=window.__probeFontLoadTracker,state=tracker.state(editor)
 const model=()=>new XMLSerializer().serializeToString(new mxCodec().encode(graph.getModel()))
 if(state.pending||Editor.prototype.loadFonts!==tracker.wrapper||editor.fontCss!==pageCSS||Editor.prototype.fontCss!==pageCSS||editor.graph.getCustomFonts().length)throw Error('font state unsafe')
 const before=model(),bounds=graph.getGraphBounds(),root=graph.getSvg('#ffffff',1,8),svg=mxUtils.getXml(root)
 if(root.getAttribute('width')!=='1842px'||root.getAttribute('height')!=='1568px')throw Error('fixed dimensions changed')
 const parsed=new DOMParser().parseFromString(svg,'image/svg+xml'),node=parsed.documentElement
 if(node.localName!=='svg'||node.namespaceURI!=='http://www.w3.org/2000/svg'||parsed.getElementsByTagName('parsererror').length)throw Error('SVG invalid')
 const icons=[...node.getElementsByTagName('image'),...node.getElementsByTagName('img')]
 if(icons.length<1||icons.length>128)throw Error('icon limit')
 for(const icon of icons){const src=icon.getAttribute('href')||icon.getAttribute('xlink:href')||icon.getAttribute('src');if(!src||!src.startsWith('data:image/')||src.length>256*1024)throw Error('icon unsupported');const image=new Image();image.src=src;await image.decode();if(!image.naturalWidth||!image.naturalHeight)throw Error('icon not decoded')}
 document.getElementById('graph').style.display='none'
 Object.assign(document.documentElement.style,{margin:'0',padding:'0',overflow:'hidden'});Object.assign(document.body.style,{margin:'0',padding:'0',overflow:'hidden',background:'#ffffff'})
 const container=document.createElement('div');container.id='viewer-probe-screenshot';Object.assign(container.style,{position:'fixed',left:'0',top:'0',width:'1842px',height:'1568px',overflow:'hidden',background:'#ffffff',margin:'0',padding:'0'});container.appendChild(document.importNode(node,true));document.body.appendChild(container)
 for(const weight of ['normal','bold'])for(const char of new Set(text)){const spec=`${weight} ${weight==='bold'?25:16}px "${family}"`,faces=await document.fonts.load(spec,char);if(!faces.length||faces.some(face=>face.status!=='loaded')||!document.fonts.check(spec,char))throw Error('font not ready')}
 await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
 const rect=container.getBoundingClientRect(),view=window.visualViewport
 if(window.scrollX!==0||window.scrollY!==0||window.devicePixelRatio!==1||!view||view.scale!==1||view.offsetLeft!==0||view.offsetTop!==0||rect.x!==0||rect.y!==0||rect.width!==1842||rect.height!==1568||window.innerWidth<1842||window.innerHeight<1568||model()!==before)throw Error('screenshot bounds changed')
 window.__fixedScreenshot={model:before,svg,width:1842,height:1568}
 return {model:before,svg,svgWidth:root.getAttribute('width'),svgHeight:root.getAttribute('height'),bounds:{width:bounds.width,height:bounds.height},icons:icons.length}
}
export function verifyTechnicalScreenshot(){
 const saved=window.__fixedScreenshot,viewer=window.__viewerProbe,rect=document.getElementById('viewer-probe-screenshot')?.getBoundingClientRect()
 if(!saved||!rect||rect.x!==0||rect.y!==0||rect.width!==saved.width||rect.height!==saved.height||window.scrollX!==0||window.scrollY!==0||document.fonts.status!=='loaded'||new XMLSerializer().serializeToString(new mxCodec().encode(viewer.graph.getModel()))!==saved.model)throw Error('screenshot state changed')
 return true
}
