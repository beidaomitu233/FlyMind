// Focused diagnosis for the three compile-failing samples. Read-only analysis.
import {compileDrawio} from '../../src/drawing/engine/drawio/index.ts'
import {archDense,techReturnLine,techDense} from '../../tests/fixtures/task016-layout/scenarios.ts'
import {layoutArchitecture} from '../../src/drawing/engine/drawio/architecture-layout.ts'
import {layoutTechnical} from '../../src/drawing/engine/drawio/technical-layout.ts'
import {genericNodeSize} from '../../src/drawing/engine/drawio/generic.ts'

for(const [name,build] of [['archDense',archDense],['techReturnLine',techReturnLine],['techDense',techDense]]){
 const content=build()
 console.log('=== '+name)
 try{await compileDrawio(content);console.log('compiled OK')}catch(e){console.log('FAIL:',e.message)}
 if(content.kind==='architecture'){
  const sizes=new Map(content.nodes.map(n=>[n.id,genericNodeSize(n,{preferences:{}},content.kind)]))
  const plan=layoutArchitecture(content)
  console.log('regions:',JSON.stringify(plan.regions.map(r=>({id:r.id,box:r.box}))))
  console.log('placed:',JSON.stringify(plan.placed.map(p=>({id:p.node.id,parent:p.parent,box:p.box}))))
  // Gap between service band bottom and data band top:
  const service=plan.regions.find(r=>r.id==='service'),data=plan.regions.find(r=>r.id==='data')
  if(service&&data)console.log('inter-band vertical gap:',data.box.y-(service.box.y+service.box.height))
 }else{
  const sizes=new Map(content.nodes.map(n=>[n.id,genericNodeSize(n,{preferences:{}},content.kind)]))
  const layout=layoutTechnical(content,sizes,'horizontal')
  console.log('regions:',JSON.stringify(layout.regions.map(r=>({id:r.id,box:r.box}))))
  console.log('placed:',JSON.stringify(layout.placed.map(p=>({id:p.node.id,parent:p.parent,box:{x:Math.round(p.box.x),y:Math.round(p.box.y),width:p.box.width,height:p.box.height}}))))
 }
}
