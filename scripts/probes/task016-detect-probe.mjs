import {compileDrawio} from '../../src/drawing/engine/drawio/index.ts'
import {parseNative} from '../../src/drawing/engine/drawio/xml.ts'
import {inspectNativeLayout,measureTextOverflow} from '../../src/drawing/engine/drawio/routing.ts'
import {readFile} from 'node:fs/promises'
import {attr,cellText} from '../../src/drawing/engine/drawio/xml.ts'
// check detection against existing baseline fixtures
for(const f of ['architecture','dataflow','flowchart','mindmap','swimlane','pbs-main']){
 const c=JSON.parse(await readFile('tests/fixtures/drawio-baseline/'+f+'.content.json','utf8'))
 try{
  const engine=await compileDrawio(c),n=parseNative(engine.xml)
  const issues=inspectNativeLayout(n).filter(i=>i.code==='TEXT_OVERFLOW')
  console.log(f,'compile ok, TEXT_OVERFLOW:',issues.length,JSON.stringify(issues.slice(0,5)))
 }catch(e){console.log(f,'compile FAIL:',e.message.slice(0,200))}
}
