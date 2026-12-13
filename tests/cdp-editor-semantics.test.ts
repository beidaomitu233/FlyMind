import {test} from 'node:test'
import assert from 'node:assert/strict'
import {decodePNGReply} from '../server/rendering/renderer'
import {editorProbeDecodePNG,editorProbeFonts,fixedEditorProbeURL,fixedEditorProbeMode} from '../scripts/probes/cdp-editor-semantics.mjs'
import {drawioHostURL} from '../src/drawing/engine/drawio-host/library'
import {parseNative,attr} from '../src/drawing/engine/drawio/xml'
import {RUNTIME_FONT_ALIASES,RUNTIME_FONT_FAMILY} from '../src/drawing/engine/runtime-assets'
const deps={parseNative,attr,family:RUNTIME_FONT_FAMILY,aliases:RUNTIME_FONT_ALIASES}
const wrap=(style:string,value='test')=>`<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="v" parent="1" vertex="1" style="${style}" value="${value}"><mxGeometry x="0" y="0" width="20" height="20" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`
test('the full-editor subset contrast retains the exact same save requirement',()=>{
 assert.deepEqual(fixedEditorProbeMode('1','1'),{chromeZero:true,subset:true,probeSave:true})
 assert.deepEqual(fixedEditorProbeMode('0','1'),{chromeZero:false,subset:true,probeSave:true})
 assert.deepEqual(fixedEditorProbeMode('0','0'),{chromeZero:false,subset:false,probeSave:false})
 assert.throws(()=>fixedEditorProbeMode('2','1'),{code:'ISOLATION_REQUIRED'})
 assert.throws(()=>fixedEditorProbeMode('0','true'),{code:'ISOLATION_REQUIRED'})
})
test('mirrored PNG decoder matches product result, errors and reference release',()=>{
 const png=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(png)
 for(const data of ['data:image/png;base64,'+png.toString('base64'),'not-png','data:image/png;base64,AAAA']){const a:{data?:unknown}={data},b:{data?:unknown}={data};let left,right;try{left=decodePNGReply(a)}catch(e){left=(e as any).code}try{right=editorProbeDecodePNG(b,32*1024*1024)}catch(e){right=(e as any).code}assert.deepEqual(right,left);assert.equal('data'in a,false);assert.equal('data'in b,false)}
})
test('font enumeration applies the product alias and unsafe HTML restrictions',()=>{
 assert.ok(editorProbeFonts(wrap('rounded=1;'),deps).includes('Helvetica'))
 assert.throws(()=>editorProbeFonts(wrap('fontFamily=Unknown;'),deps),{code:'UNSUPPORTED_FONT'})
 assert.throws(()=>editorProbeFonts(wrap('html=1;','&lt;script&gt;unsafe&lt;/script&gt;'),deps),{code:'UNSUPPORTED_HTML_RESOURCE'})
})
test('chrome diagnostic changes only the explicit switch and preserves formula selection',()=>{
 const origin='http://127.0.0.1:12345'
 for(const xml of ['<mxGraphModel math="0"/>','<mxGraphModel math="1"/>']){const base=drawioHostURL(origin,xml),candidate=fixedEditorProbeURL(base,origin,true),a=new URL(base),b=new URL(candidate);assert.equal(fixedEditorProbeURL(base,origin,false),base);assert.equal(b.searchParams.get('chrome'),'0');b.searchParams.delete('chrome');assert.deepEqual([...b.searchParams],[...a.searchParams]);assert.equal(b.searchParams.get('math'),xml.includes('math="1"')?null:'0')}
 assert.throws(()=>fixedEditorProbeURL(origin+'/drawio/v31.5.3/index.html?chrome=1',origin,true),{code:'CDP_EDITOR_CONFIG'})
 assert.throws(()=>fixedEditorProbeURL('https://other.invalid/drawio/v31.5.3/index.html?embed=1',origin,true),{code:'CDP_EDITOR_CONFIG'})
})
