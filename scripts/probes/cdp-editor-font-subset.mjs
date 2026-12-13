// Fixed-sample diagnostic hook only. The real editor still calls the vendor
// exportToCanvas; the page font remains the production full OTF. Never used by
// product code or enabled for arbitrary inputs.
export function installFixedEditorFontSubset({subsetCSS,pageCSS,family}){
 if(typeof subsetCSS!=='string'||subsetCSS.length<100000||typeof pageCSS!=='string'||!pageCSS||typeof family!=='string'||!family||window.__fixedEditorSubset)throw Error('EDITOR_SUBSET_CONFIG')
 const proto=Editor.prototype,descriptor=Object.getOwnPropertyDescriptor(proto,'exportToCanvas')
 if(!descriptor||!('value'in descriptor)||typeof descriptor.value!=='function'||!descriptor.writable||!descriptor.configurable)throw Error('EDITOR_SUBSET_UNAVAILABLE')
 const original=descriptor.value,scope={status:'installed',calls:0,loads:0,pending:0,cssMatches:0,editor:undefined,cleanup,verify,cancel},restoreProperty=(object,key,old)=>{if(old)Object.defineProperty(object,key,old);else delete object[key]}
 let resolvedOwn,loadOwn,oldResolved,oldLoad,restored=false,mutatedResolved=false,mutatedLoad=false
 function cleanup(){if(restored)return;restored=true;let failed=false
  try{if(scope.editor){if(mutatedResolved)restoreProperty(scope.editor,'resolvedFontCss',resolvedOwn);if(mutatedLoad)restoreProperty(scope.editor,'loadFonts',loadOwn)}}catch{failed=true}
  try{if(proto.exportToCanvas!==wrapper)failed=true;else Object.defineProperty(proto,'exportToCanvas',descriptor)}catch{failed=true}
  if(failed)throw Error('EDITOR_SUBSET_RESTORE_FAILED')
 }
 function cancel(){if(scope.status==='installed'||scope.status==='running')scope.status='cancelled';cleanup();return {status:scope.status,restored:proto.exportToCanvas===original}}
 function verify(){const editor=scope.editor
  if(scope.status!=='complete'||scope.calls!==1||scope.loads!==1||scope.pending!==0||scope.cssMatches!==1||!restored||proto.exportToCanvas!==original||!editor||editor.resolvedFontCss!==oldResolved||editor.loadFonts!==oldLoad||editor.fontCss!==pageCSS||proto.fontCss!==pageCSS||editor.graph.getCustomFonts().length||document.fonts.status!=='loaded'||!document.fonts.check(`16px "${family}"`,'中文流程'))throw Error('EDITOR_SUBSET_PROOF_FAILED')
  return {status:scope.status,calls:scope.calls,loads:scope.loads,cssMatches:scope.cssMatches,restored:true,pageFontUnchanged:true}
 }
 function wrapper(...args){
  if(scope.status!=='installed'||scope.calls!==0)throw Error('EDITOR_SUBSET_MULTIPLE_EXPORTS')
  scope.calls++;scope.status='running';scope.editor=this
  try{
   if(!this.graph||typeof this.graph.getCustomFonts!=='function'||this.graph.getCustomFonts().length||this.fontCss!==pageCSS||proto.fontCss!==pageCSS||this.resolvedFontCss!=null||Object.values(this.cachedFonts??{}).some(value=>typeof value!=='string')||typeof this.loadFonts!=='function'||typeof args[0]!=='function')throw Error('EDITOR_SUBSET_STATE_UNSAFE')
   resolvedOwn=Object.getOwnPropertyDescriptor(this,'resolvedFontCss');loadOwn=Object.getOwnPropertyDescriptor(this,'loadFonts');oldResolved=this.resolvedFontCss;oldLoad=this.loadFonts
   for(const own of [resolvedOwn,loadOwn])if(own&&(!('value'in own)||!own.writable||!own.configurable))throw Error('EDITOR_SUBSET_STATE_UNSAFE')
   if((!resolvedOwn||!loadOwn)&&!Object.isExtensible(this))throw Error('EDITOR_SUBSET_STATE_UNSAFE')
   Object.defineProperty(this,'resolvedFontCss',{value:subsetCSS,writable:true,configurable:true,enumerable:resolvedOwn?.enumerable??true});mutatedResolved=true
   const editor=this;Object.defineProperty(this,'loadFonts',{value:function(then){scope.loads++;scope.pending++;let finished=false;const done=(...values)=>{if(finished)return;finished=true;scope.pending--;if(scope.status==='running'&&typeof then==='function')return then.apply(this,values)};try{return oldLoad.call(this,done)}catch(error){if(!finished){finished=true;scope.pending--}throw error}},writable:true,configurable:true,enumerable:loadOwn?.enumerable??true});mutatedLoad=true
   const success=args[0],failure=args[4]
   args[0]=function(canvas,root){try{if(scope.status!=='running'||editor.resolvedFontCss!==subsetCSS||scope.loads!==1||scope.pending||!root)throw Error('EDITOR_SUBSET_PROOF_FAILED');scope.cssMatches=[...root.getElementsByTagName('style')].filter(style=>style.textContent===subsetCSS).length;if(scope.cssMatches!==1)throw Error('EDITOR_SUBSET_PROOF_FAILED');scope.status='complete';cleanup();return success.apply(this,arguments)}catch(error){scope.status='failed';try{cleanup()}catch{};if(typeof failure==='function')return failure(error);throw error}}
   args[4]=function(...values){scope.status='failed';try{cleanup()}catch{};if(typeof failure==='function')return failure.apply(this,values)}
   return original.apply(this,args)
  }catch(error){scope.status='failed';try{cleanup()}catch{};throw error}
 }
 Object.defineProperty(proto,'exportToCanvas',{...descriptor,value:wrapper});window.__fixedEditorSubset=scope;return true
}
export function verifyFixedEditorFontSubset(){if(!window.__fixedEditorSubset||typeof window.__fixedEditorSubset.verify!=='function')throw Error('EDITOR_SUBSET_PROOF_FAILED');return window.__fixedEditorSubset.verify()}
