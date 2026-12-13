// TASK-016 layout audit probe: compile the fixed 6×5 sample matrix, then
// measure machine-detectable geometry/text defects. No DB, UI, network, or user data.
import {mkdir,writeFile} from 'node:fs/promises';import {resolve,join} from 'node:path'
import {compileDrawio,projectDrawio} from '../../src/drawing/engine/drawio/index.ts'
import {parseNative,attr,cellText,children} from '../../src/drawing/engine/drawio/xml.ts'
import {box,mainEntries,businessType,styleValue} from '../../src/drawing/engine/drawio/state.ts'
import {inspectNativeLayout,absoluteRouteBox,measureTextOverflow} from '../../src/drawing/engine/drawio/routing.ts'
import {textUnits} from '../../src/drawing/engine/drawio/template.ts'
import {TASK016_SCENARIOS} from '../../tests/fixtures/task016-layout/scenarios.ts'

const out=resolve(process.env.FLYMIND_PROBE_OUTPUT??'output/task016');await mkdir(out,{recursive:true})

// Independent text-fit measurement, mirroring the compile-time budgets so the
// audit exposes exactly those cases where allocation and text need diverge.
function wrapLines(text,font,width){
 if(!text)return 0
 return text.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(textUnits(line)*font/Math.max(font,width))),0)
}
function measureCell(entry){
 const style=attr(entry.cell,'style')??'',text=cellText(entry)
 if(!text.trim())return
 const g=children(entry.cell,'mxGeometry')[0];if(!g)return
 const w=Number(attr(g,'width')??0),h=Number(attr(g,'height')??0);if(!w||!h)return
 const font=Number((style.match(/fontSize=([^;]+)/)??[])[1]??16)
 const sp=Number((style.match(/(?:^|;)spacing=([^;]+)/)??[])[1]??0)
 const spX=sp*2+Number((style.match(/spacingLeft=([^;]+)/)??[])[1]??0)+Number((style.match(/spacingRight=([^;]+)/)??[])[1]??0)
 const spY=sp*2+Number((style.match(/spacingTop=([^;]+)/)??[])[1]??0)+Number((style.match(/spacingBottom=([^;]+)/)??[])[1]??0)
 const diamond=/(?:^|;)(?:shape=)?rhombus(?:;|$)/.test(style),ellipse=/(?:^|;)ellipse(?:;|$)/.test(style)&&!/(?:^|;)shape=/.test('x')
 const shapeFactor=diamond?.5:ellipse?.72:1
 const usableW=Math.max(font,w*shapeFactor-spX-8)
 const lines=wrapLines(text,font,usableW)
 // Native line height is ~1.2-1.45em depending on renderer; compile budgets use 1.5.
 const neededH=lines*font*1.45+spY+8
 const widthNeed=Math.max(...text.split('\n').map(line=>textUnits(line)*font),0)
 return {id:entry.id,text:text.slice(0,40),font,w,h,usableW:Math.round(usableW),lines,neededH:Math.ceil(neededH),overflow:Math.ceil(neededH-h),singleLineWidthOverflow:Math.ceil(widthNeed/(wrapLines(text,font,usableW)||1))-Math.floor(usableW)}
}

const report={samples:[],defects:[],compileFailures:[]}
for(const scenario of TASK016_SCENARIOS){
 const entry={name:scenario.name,kind:scenario.kind,tag:scenario.tag}
 try{
  const content=scenario.build()
  const engine=await compileDrawio(content)
  entry.compiled=true
  const roundtrip=await projectDrawio(engine.xml)
  entry.projectionMatch=roundtrip.contentHash===engine.contentHash
  const n=parseNative(engine.xml)
  entry.issues=inspectNativeLayout(n)
  entry.aspectIssues=inspectNativeLayout(n,true).filter(i=>i.code==='UNREADABLE_ASPECT_RATIO').map(i=>i.code)
  await writeFile(join(out,content.id+'.drawio'),engine.xml)
  // Measure every vertex cell that carries visible text.
  const fits=[]
  for(const cell of n.cells.values()){
   if(attr(cell.cell,'vertex')!=='1')continue
   const m=measureCell(cell)
   if(m)fits.push(m)
  }
  entry.textOverflows=fits.filter(f=>f.overflow>1)
  // Text clipping uses the compile gate's own budget so the audit never
  // double-counts padding already included in the allocated boxes.
  const gateFits=[]
  for(const cell of n.cells.values()){
   if(attr(cell.cell,'vertex')!=='1')continue
   const fit=measureTextOverflow(cell)
   if(fit&&fit.deficitHeight>1)gateFits.push({id:cell.id,text:fit.text.slice(0,40),font:fit.font,lines:fit.lines,deficit:Math.ceil(fit.deficitHeight*10)/10})
  }
  entry.gateOverflows=gateFits
  // Controlled field children must stay inside owner bounds. Edge labels are
  // excluded: their geometry is relative to the edge path by native design,
  // so raw x/y boxes are offsets, not positions inside a box.
  const escapes=[]
  for(const cell of n.cells.values()){
   const parent=attr(cell.cell,'parent');if(!parent||parent==='1')continue
   const owner=n.cells.get(parent);if(!owner)continue
   if(businessType(owner)!=='node')continue
   if(!attr(cell.object,'fmRole')||attr(cell.object,'fmRole')==='main')continue
   const cb=box(cell),ob=box(owner)
   if(cb.x<-1||cb.y<-1||cb.x+cb.width>ob.width+1||cb.y+cb.height>ob.height+1){
    escapes.push({id:cell.id,role:attr(cell.object,'fmRole'),child:cb,owner:ob})
   }
  }
  entry.controlledEscapes=escapes
  // Absolute span for aspect measurements.
  const nodes=mainEntries(n).filter(e=>businessType(e)==='node').map(e=>absoluteRouteBox(n,e))
  if(nodes.length){entry.span={width:Math.max(...nodes.map(b=>b.x+b.w))-Math.min(...nodes.map(b=>b.x)),height:Math.max(...nodes.map(b=>b.y+b.h))-Math.min(...nodes.map(b=>b.y))}}
 }catch(error){
  entry.compiled=false;entry.error=String(error?.message??error)
  report.compileFailures.push({name:scenario.name,error:entry.error})
 }
 report.samples.push(entry)
}
for(const s of report.samples){
 if(!s.compiled){report.defects.push({sample:s.name,kind:'compile-failure',detail:s.error});continue}
 for(const i of s.issues??[])report.defects.push({sample:s.name,kind:'inspect:'+i.code,cells:i.cellIds})
 for(const f of s.gateOverflows??[])report.defects.push({sample:s.name,kind:'text-overflow',detail:f})
 for(const e of s.controlledEscapes??[])report.defects.push({sample:s.name,kind:'controlled-escape',detail:e})
}
await writeFile(join(out,'audit-report.json'),JSON.stringify(report,null,2))
const summary=report.samples.map(s=>`${s.name}\t${s.compiled?'compiled':'FAILED'}\tissues=${(s.issues??[]).length}\tgateOverflows=${(s.gateOverflows??[]).length}\tlegacyProbeOverflows=${(s.textOverflows??[]).length}\tescapes=${(s.controlledEscapes??[]).length}\t${s.error??''}`)
console.log(summary.join('\n'))

console.log(`\nTOTAL defects=${report.defects.length} compileFailures=${report.compileFailures.length}`)
if(report.defects.length)console.log(JSON.stringify(report.defects.slice(0,60),null,2))
