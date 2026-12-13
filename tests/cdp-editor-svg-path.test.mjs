import {test} from 'node:test'
import assert from 'node:assert/strict'
import {exportEditorStyleSVG} from '../scripts/probes/cdp-editor-svg-path.mjs'

function fixture({shadow=false,throwAt}={}){
 const calls=[],root={getAttribute:name=>name==='width'?'753px':'359px'},imageExport={},graph={shadowVisible:shadow,enabled:false,
  isEnabled(){return this.enabled},getModel(){return {}},setEnabled(value){calls.push(['enabled',value]);this.enabled=value},
  createSvgImageExport(...args){calls.push(['imageExport',...args]);return imageExport},
  getSvg(...args){calls.push(['getSvg',...args]);if(throwAt==='getSvg')throw Error('getSvg failed');return root},
  addSvgShadow(value){calls.push(['shadow',value])}}
 graph.view={scale:0.9,translate:{x:17,y:-21},scaleAndTranslate(scale,x,y){calls.push(['view',scale,x,y]);this.scale=scale;this.translate={x,y}}}
 const editor={convertImages(value,done){calls.push(['convertImages',value]);if(throwAt==='images')throw Error('images failed');done(value)}}
 const api={getSvgWithFontLookup(lookup,exp,fn){calls.push(['lookup',Object.getPrototypeOf(lookup),exp]);return fn()},embedFonts(value,done,enabled,lookup){calls.push(['embedFonts',value,enabled,Object.getPrototypeOf(lookup)]);if(throwAt==='fonts')throw Error('fonts failed');done(value)}}
 function SvgCanvas(){};SvgCanvas.prototype.foAltText='original'
 globalThis.window={__viewerProbe:{graph,editor}};globalThis.EditorUi=function(){};globalThis.EditorUi.prototype=api;globalThis.mxSvgCanvas2D=SvgCanvas;globalThis.mxUtils={getXml:value=>(calls.push(['serialize',value]),'<svg/>')}
 globalThis.mxCodec=class{encode(){return 'model'}};globalThis.XMLSerializer=class{serializeToString(value){return value}}
 return {calls,root,imageExport,graph,proto:SvgCanvas.prototype}
}
const args={background:'#ffffff',scale:1,border:8}
test('fixed editor SVG sequence includes matching theme, font and image processing',async()=>{
 const f=fixture(),execute=eval('('+exportEditorStyleSVG.toString()+')')
 assert.deepEqual(await execute(args),{svg:'<svg/>',svgWidth:'753px',svgHeight:'359px'})
 assert.deepEqual(f.calls,[['enabled',false],['imageExport',false,false],['lookup',null,f.imageExport],['getSvg','#ffffff',1,8,null,null,null,null,f.imageExport,null,undefined,null,'auto'],['embedFonts',f.root,false,null],['convertImages',f.root],['serialize',f.root],['enabled',false]])
 assert.equal(f.proto.foAltText,'original');assert.equal(f.graph.enabled,false)
})
test('shadow branch and failures restore prototype and prior graph state',async()=>{
 let f=fixture({shadow:true});await exportEditorStyleSVG(args);assert.ok(f.calls.some(value=>value[0]==='shadow'&&value[1]===f.root));assert.equal(f.proto.foAltText,'original')
 for(const throwAt of ['getSvg','fonts','images']){f=fixture({throwAt});f.graph.enabled=true;await assert.rejects(exportEditorStyleSVG(args));assert.equal(f.proto.foAltText,'original');assert.equal(f.graph.enabled,true)}
})
test('rejects non-fixed inputs before accessing viewer',async()=>{await assert.rejects(exportEditorStyleSVG({...args,scale:0.5}),/FIXED_SVG_PROBE_ONLY/)})
test('temporary original-API view normalization restores exact floating-point state',async()=>{
 for(const scale of [0.9,1,1+Number.EPSILON]){const f=fixture();f.graph.view.scale=scale;const result=await exportEditorStyleSVG({...args,normalizeView:true});assert.deepEqual(result.viewEvidence,{before:{scale,x:17,y:-21},during:{scale:1,x:17,y:-21},after:{scale,x:17,y:-21}});assert.deepEqual(f.calls.filter(call=>call[0]==='view'),[['view',1,17,-21],['view',scale,17,-21]]);assert.equal(f.proto.foAltText,'original')}
})
test('normalization rejects failed transitions, view drift and failed restoration',async()=>{
 let f=fixture({throwAt:'getSvg'});await assert.rejects(exportEditorStyleSVG({...args,normalizeView:true}),/getSvg failed/);assert.equal(f.graph.view.scale,0.9);assert.equal(f.proto.foAltText,'original')
 f=fixture();f.graph.view.scaleAndTranslate=function(scale){this.scale=scale===1?1:0.8};await assert.rejects(exportEditorStyleSVG({...args,normalizeView:true}),/EDITOR_SVG_VIEW_RESTORE_FAILED/);assert.equal(f.proto.foAltText,'original')
 f=fixture();f.graph.view.scaleAndTranslate=function(scale){this.scale=scale===1?1-Number.EPSILON:scale};await assert.rejects(exportEditorStyleSVG({...args,normalizeView:true}),/EDITOR_SVG_VIEW_INVALID/);assert.equal(f.graph.view.scale,0.9);assert.equal(f.proto.foAltText,'original')
})
