import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {installFixedEditorFontSubset,verifyFixedEditorFontSubset} from '../scripts/probes/cdp-editor-font-subset.mjs'

function fixture({badCSS=false,preexisting=false,defer=false}={}){
 const pageCSS='fixed-full-otf',subsetCSS='x'.repeat(100001),window={},document={fonts:{status:'loaded',check:()=>true}},calls=[]
 function Editor(){this.graph={getCustomFonts:()=>[]};this.cachedFonts={};if(preexisting)this.resolvedFontCss='existing'}
 let finish;Editor.prototype.fontCss=pageCSS;Editor.prototype.loadFonts=function(done){calls.push('loadFonts');if(defer)finish=done;else done()}
 Editor.prototype.exportToCanvas=function(done,_width,_cache,_background,error){calls.push('vendor-export');this.loadFonts(()=>{const root={getElementsByTagName:()=>[{textContent:badCSS?'wrong':this.resolvedFontCss}]};done({png:true},root)});return error}
 const original=Editor.prototype.exportToCanvas,ctx={window,document,Editor,Error,Object},install=runInNewContext('('+installFixedEditorFontSubset.toString()+')',ctx),verify=runInNewContext('('+verifyFixedEditorFontSubset.toString()+')',ctx)
 return {window,Editor,original,install,verify,pageCSS,subsetCSS,calls,finish:()=>finish?.()}
}
test('fixed subset wraps vendor canvas once, verifies embedded CSS and restores editor state',()=>{
 const f=fixture(),editor=new f.Editor();assert.equal(f.install({subsetCSS:f.subsetCSS,pageCSS:f.pageCSS,family:'fixed'}),true)
 let received=false;editor.exportToCanvas(()=>{received=true},null,null,null,()=>assert.fail('unexpected vendor error'))
 assert.equal(received,true);assert.deepEqual(f.calls,['vendor-export','loadFonts']);assert.equal(editor.resolvedFontCss,undefined);assert.equal(f.Editor.prototype.exportToCanvas,f.original);assert.equal(f.verify().status,'complete')
})
test('rejects wrong embedded CSS and preserves pre-existing font state on failure',()=>{
 let f=fixture({badCSS:true}),editor=new f.Editor(),failed=false;f.install({subsetCSS:f.subsetCSS,pageCSS:f.pageCSS,family:'fixed'});editor.exportToCanvas(()=>assert.fail('bad CSS delivered'),null,null,null,()=>{failed=true});assert.equal(failed,true);assert.equal(f.Editor.prototype.exportToCanvas,f.original);assert.throws(()=>f.verify(),/EDITOR_SUBSET_PROOF_FAILED/)
 f=fixture({preexisting:true});editor=new f.Editor();f.install({subsetCSS:f.subsetCSS,pageCSS:f.pageCSS,family:'fixed'});assert.throws(()=>editor.exportToCanvas(()=>{}),/EDITOR_SUBSET_STATE_UNSAFE/);assert.equal(editor.resolvedFontCss,'existing');assert.equal(f.Editor.prototype.exportToCanvas,f.original)
})
test('cancelling an unused hook restores the vendor function and cannot prove success',()=>{
 const f=fixture();f.install({subsetCSS:f.subsetCSS,pageCSS:f.pageCSS,family:'fixed'});assert.deepEqual(JSON.parse(JSON.stringify(f.window.__fixedEditorSubset.cancel())),{status:'cancelled',restored:true});assert.equal(f.Editor.prototype.exportToCanvas,f.original);assert.throws(()=>f.verify(),/EDITOR_SUBSET_PROOF_FAILED/)
})
test('cancelled in-flight font callback cannot resume the vendor export',()=>{
 const f=fixture({defer:true}),editor=new f.Editor();f.install({subsetCSS:f.subsetCSS,pageCSS:f.pageCSS,family:'fixed'});let delivered=false;editor.exportToCanvas(()=>{delivered=true},null,null,null,()=>{});assert.equal(f.window.__fixedEditorSubset.pending,1);f.window.__fixedEditorSubset.cancel();assert.equal(editor.resolvedFontCss,undefined);assert.equal(f.Editor.prototype.exportToCanvas,f.original);f.finish();assert.equal(delivered,false);assert.equal(f.window.__fixedEditorSubset.pending,0);assert.throws(()=>f.verify(),/EDITOR_SUBSET_PROOF_FAILED/)
})
