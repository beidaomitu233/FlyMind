// Exercises the same compiled modules and actual checked font supply mounted
// into the Linux probe, without starting a browser or container.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {compileDrawio} from '../lib/src/drawing/engine/drawio/index.js'
import {createDrawingProject} from '../lib/src/drawing/engine/project.js'
import {parseNative,attr} from '../lib/src/drawing/engine/drawio/xml.js'
import * as runtime from '../lib/src/drawing/engine/runtime-assets.js'
import {BROWSER_FONT_MANIFEST} from '../lib/src/drawing/engine/browser-font-manifest.js'
import {editorProbeFonts} from '../scripts/probes/cdp-editor-semantics.mjs'
import {fixedEditorSubsetPreflight} from '../scripts/probes/cdp-editor-subset-preflight.mjs'
import {technicalReferenceContent} from '../lib/src/drawing/core/technical-sample.js'
import {installFixedEditorFontSubset} from '../scripts/probes/cdp-editor-font-subset.mjs'

test('fixed editor subset preflight accepts the compiled fixture and verified font files',async()=>{
 const small={schemaVersion:1,id:'memory-small',kind:'flowchart',title:'内存隔离核验',nodes:[{id:'a',kind:'task',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}
 const project=await createDrawingProject(small,await compileDrawio(small),{createdAt:1,updatedAt:1}),xml=project.rendering.engine.xml
 assert.equal(createHash('sha256').update(xml).digest('hex'),'c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3')
 const fonts=editorProbeFonts(xml,{parseNative,attr,family:runtime.RUNTIME_FONT_FAMILY,aliases:runtime.RUNTIME_FONT_ALIASES})
 const config={fonts,runtime,manifest:BROWSER_FONT_MANIFEST,fontRoot:fileURLToPath(new URL('../resources/fonts',import.meta.url))}
 const actual=await fixedEditorSubsetPreflight(config)
 assert.equal(actual.evidence.bytes,669345)
 assert.equal(actual.evidence.sha256,'c6ff2582e0af5d0e91792324c92177a261b6f9556d59e817021e50e02fdffdc3')
 assert.equal(actual.fontSubset.pageCSS,runtime.runtimeFontCSS(fonts))
 await assert.rejects(fixedEditorSubsetPreflight({...config,fonts:[...fonts,'Helvetica']}),{code:'EDITOR_SUBSET_CONFIG'})
 const damaged=structuredClone(BROWSER_FONT_MANIFEST);damaged.files=damaged.files.map(item=>({...item,sha256:'0'.repeat(64)}))
 await assert.rejects(fixedEditorSubsetPreflight({...config,manifest:damaged}),/VIEWER_FONT_INVALID/)
})
test('fixed technical fixture uses the checked 14 font subsets and fits the unchanged CDP command bound',async()=>{
 const technicalContent=technicalReferenceContent('memory-technical'),project=await createDrawingProject(technicalContent,await compileDrawio(technicalContent),{createdAt:1,updatedAt:1}),xml=project.rendering.engine.xml
 assert.equal(Buffer.byteLength(xml),85521)
 assert.equal(createHash('sha256').update(xml).digest('hex'),'7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980')
 const fonts=editorProbeFonts(xml,{parseNative,attr,family:runtime.RUNTIME_FONT_FAMILY,aliases:runtime.RUNTIME_FONT_ALIASES})
 const config={fonts,runtime,manifest:BROWSER_FONT_MANIFEST,fontRoot:fileURLToPath(new URL('../resources/fonts',import.meta.url)),technicalContent}
 const result=await fixedEditorSubsetPreflight(config)
 assert.equal(result.evidence.faces,14);assert.equal(result.evidence.bytes,1828545);assert.equal(result.evidence.sha256,'339ac7f4f578c5d2f28275dd421d4c923f37b794342d618cebde58c4e18d6e02')
 const expression=`(${installFixedEditorFontSubset.toString()})(${JSON.stringify(result.fontSubset)})`
 const command=JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression,contextId:1,awaitPromise:true,returnByValue:true},sessionId:'fixed-test-session'})
 assert.ok(Buffer.byteLength(command)<2*1024*1024,'actual fixed CSS command exceeds existing CDP message limit')
 await assert.rejects(fixedEditorSubsetPreflight({...config,technicalContent:{}}),{code:'EDITOR_SUBSET_CONFIG'})
})
