// Fixed, single-page diagnostic only. This reproduces the fixed vendor's
// embedded SVG export steps on the already-created viewer graph. It does not
// prove that the viewer and editor constructed identical graphs.
// Kept self-contained so CDP can evaluate this function's source in the page.
export async function exportEditorStyleSVG({background,scale,border,normalizeView=false}){
 if(background!=='#ffffff'||scale!==1||border!==8||typeof normalizeView!=='boolean')throw Error('FIXED_SVG_PROBE_ONLY')
 const viewer=window.__viewerProbe,graph=viewer?.graph,editor=viewer?.editor,ui=EditorUi?.prototype
 if(!graph||!editor||!ui||typeof ui.getSvgWithFontLookup!=='function'||typeof ui.embedFonts!=='function'||typeof graph.createSvgImageExport!=='function'||typeof graph.getSvg!=='function'||typeof editor.convertImages!=='function')throw Error('EDITOR_SVG_API_MISSING')
 const proto=mxSvgCanvas2D.prototype,descriptor=Object.getOwnPropertyDescriptor(proto,'foAltText')
 if(descriptor&&(!('value'in descriptor)||!descriptor.writable||!descriptor.configurable)||!descriptor&&!Object.isExtensible(proto))throw Error('EDITOR_SVG_STATE_UNSAFE')
 const wasEnabled=graph.isEnabled();if(typeof wasEnabled!=='boolean')throw Error('EDITOR_SVG_STATE_UNSAFE')
 const model=()=>new XMLSerializer().serializeToString(new mxCodec().encode(graph.getModel())),before=model()
 const view=graph.view,readView=()=>({scale:view?.scale,x:view?.translate?.x,y:view?.translate?.y}),validView=value=>Number.isFinite(value.scale)&&value.scale>0&&Number.isFinite(value.x)&&Number.isFinite(value.y),sameView=(a,b)=>a.scale===b.scale&&a.x===b.x&&a.y===b.y
 const originalView=normalizeView?readView():undefined
 if(normalizeView&&(!validView(originalView)||typeof view.scaleAndTranslate!=='function'))throw Error('EDITOR_SVG_STATE_UNSAFE')
 let timer,result,duringView
 try{
  if(normalizeView){view.scaleAndTranslate(1,originalView.x,originalView.y);duringView=readView();if(!sameView(duringView,{...originalView,scale:1}))throw Error('EDITOR_SVG_VIEW_INVALID')}
  proto.foAltText=null;graph.setEnabled(false)
  const imageExport=graph.createSvgImageExport(false,false),lookup=Object.create(null),shadow=graph.shadowVisible||undefined
  const root=ui.getSvgWithFontLookup.call({editor},lookup,imageExport,()=>graph.getSvg(background,scale,border,null,null,null,null,imageExport,null,shadow,null,'auto'))
  if(shadow)graph.addSvgShadow(root)
  const converted=await new Promise((resolve,reject)=>{
   let done=false
   const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value)}
   timer=setTimeout(()=>finish(Error('EDITOR_SVG_TIMEOUT')),10000)
   try{ui.embedFonts.call({editor},root,withFonts=>{if(done)return;try{editor.convertImages(withFonts,value=>finish(undefined,value))}catch(error){finish(error)}},false,lookup)}catch(error){finish(error)}
  })
  if(converted!==root||before!==model()||normalizeView&&!sameView(readView(),duringView))throw Error('EDITOR_SVG_RESULT_INVALID')
  result={svg:mxUtils.getXml(root),svgWidth:root.getAttribute('width'),svgHeight:root.getAttribute('height')}
 }finally{
  clearTimeout(timer)
  try{graph.setEnabled(wasEnabled)}finally{
   try{if(normalizeView){view.scaleAndTranslate(originalView.scale,originalView.x,originalView.y);if(!sameView(readView(),originalView)||before!==model())throw Error('EDITOR_SVG_VIEW_RESTORE_FAILED')}}
   finally{if(descriptor)Object.defineProperty(proto,'foAltText',descriptor);else delete proto.foAltText}
  }
 }
 if(normalizeView)result.viewEvidence={before:originalView,during:duringView,after:readView()}
 return result
}
