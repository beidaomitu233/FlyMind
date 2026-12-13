// Private fixed-sample diagnostic only; no general font support is implied.
import {createHash} from 'node:crypto'
import {buildSampleSubsetCSS,fontText,technicalSampleText} from './cdp-viewer-page.mjs'

export async function fixedEditorSubsetPreflight({fonts,runtime,manifest,fontRoot,technicalContent}){
 const fail=()=>Object.assign(Error('EDITOR_SUBSET_CONFIG'),{code:'EDITOR_SUBSET_CONFIG'})
 if(fonts.length!==1||fonts[0]!==runtime.RUNTIME_FONT_FAMILY)throw fail()
 const technical=technicalContent!==undefined,text=technical?technicalSampleText(technicalContent):fontText
 if(technical&&[...text].length!==182)throw fail()
 const subsetCSS=await buildSampleSubsetCSS(manifest,fontRoot,runtime.RUNTIME_FONT_FAMILY,text,technical)
 const bytes=Buffer.byteLength(subsetCSS),sha256=createHash('sha256').update(subsetCSS).digest('hex')
 if(technical?(bytes!==1828545||sha256!=='339ac7f4f578c5d2f28275dd421d4c923f37b794342d618cebde58c4e18d6e02'):(bytes!==669345||sha256!=='c6ff2582e0af5d0e91792324c92177a261b6f9556d59e817021e50e02fdffdc3'))throw fail()
 return {fontSubset:{subsetCSS,pageCSS:runtime.runtimeFontCSS(fonts),family:runtime.RUNTIME_FONT_FAMILY},evidence:{faces:technical?14:5,bytes,sha256,scope:'fixed fixture; image export only'}}
}
