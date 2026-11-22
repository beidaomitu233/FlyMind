import type{DiagramContent}from'../../core/model'
import type{RenderingPreferences,RenderingProfile}from'../types'
import type{NativeLayoutHints}from'./layout-hints'
import{compileForRelayout}from'./index'
import{attr,parseNative,fail,setCellText,type NativeCell,type NativeDocument}from'./xml'
import{mainEntries,businessType,box,setBox,setStyle,styleValue,unlocked,removeEntry}from'./state'
import{controlledOwner,isControlled,writeControlledNode,needsControlledNode,controlledNodeMetrics}from'./controlled'
const key=(n:NativeDocument,e:NativeCell)=>{const type=businessType(e),role=attr(e.object,'fmRole')??'main';if(isControlled(e)){const owner=controlledOwner(n,e);return businessType(owner)+':'+attr(owner.object,'fmId')+':'+role+':'+(attr(e.object,'fmItemIndex')??'')}if(role==='intersection')return'intersection:'+attr(e.object,'fmLaneId')+':'+(attr(e.object,'fmPhaseId')??'');if(role==='parent-edge')return'parent-edge:'+attr(e.object,'fmChildId');if(role==='main'&&['node','edge','lane','phase','layer'].includes(type??''))return type+':'+attr(e.object,'fmId');if(['phase','layer'].includes(type??'')&&role==='title')return type+'-title:'+attr(e.object,'fmId');if(['table','header-row','corner','unphased-row','title'].includes(role))return role;return undefined}
/** Explicit global layout is the sole caller. Unknown native decorations/styles
 * are retained; grouped business nodes require an explicit group-aware policy. */
export async function relayoutSavedNative(n:NativeDocument,content:DiagramContent,preferences:RenderingPreferences,profile:RenderingProfile){
 const hints:NativeLayoutHints={nodes:{},ranks:{},groupColumns:{},phaseSizes:{},architectureTopHeaders:{}}
 for(const e of mainEntries(n).filter(e=>businessType(e)==='node')){unlocked(n,e);const id=attr(e.object,'fmId')!,p=attr(e.cell,'parent'),parent=p?n.cells.get(p):undefined;if(parent&&parent.id!=='1'&&!['layer'].includes(businessType(parent)??'')&&attr(parent.object,'fmRole')!=='intersection')fail('GROUPED_RELAYOUT_UNSUPPORTED','原生业务组合默认受保护，当前显式重新布局不能拆组');const b=box(e),s=attr(e.cell,'style')??'';hints.nodes![id]={width:b.width,height:b.height,font:Number(styleValue(e,'fontSize')??16),shape:s.includes('rhombus')?'diamond':s.split(';').includes('ellipse')?'ellipse':styleValue(e,'rounded')==='1'?'rounded':'rectangle'};const node=content.nodes.find(x=>x.id===id)!;if(needsControlledNode(node)&&attr(e.object,'fmArchitectureGrid')!=='1')hints.nodes![id].height=Math.max(b.height,controlledNodeMetrics(node,b.width,hints.nodes![id].font,hints.nodes![id].shape,b.height,content.kind==='flowchart'&&node.kind!=='note').height);const rank=attr(e.object,'fmRenderRank');if(rank!==undefined)hints.ranks![id]=Number(rank)}
 for(const e of mainEntries(n).filter(e=>businessType(e)==='layer')){if(content.kind==='architecture'&&attr(e.object,'fmArchitectureBand')!=='1'&&styleValue(e,'horizontal')!=='0')hints.architectureTopHeaders![attr(e.object,'fmId')!]=Number(styleValue(e,'startSize')??48);const columns=attr(e.object,'fmColumns');if(columns!==undefined)hints.groupColumns![attr(e.object,'fmId')!]=Number(columns)}
 const legacyTable=content.kind==='swimlane'&&[...n.cells.values()].some(e=>attr(e.object,'fmRole')==='legacy-lane-body')
 const wasHorizontal=[...n.cells.values()].some(e=>attr(e.object,'fmRole')==='title'&&attr(e.object,'fmOrientation')==='horizontal')
 // Migrated phase bands inherit the old background's extent, including empty
 // tracks. Rebuild those bands from their steps on the first full relayout.
 if(!legacyTable&&wasHorizontal===(preferences.orientation==='horizontal')){
  for(const e of mainEntries(n).filter(e=>businessType(e)==='phase'))hints.phaseSizes![attr(e.object,'fmId')!]=wasHorizontal?box(e).width:box(e).height
 }
 const fresh=parseNative((await compileForRelayout(content,{preferences,profile},hints)).xml),oldByKey=new Map([...n.cells.values()].map(e=>[key(n,e),e]).filter(([k])=>k!==undefined)as Array<[string,NativeCell]>),newToOld=new Map<string,string>()
 for(const e of fresh.cells.values()){const k=key(fresh,e),old=k?oldByKey.get(k):undefined;if(old)newToOld.set(e.id,old.id)}
 if(legacyTable){
  // These synthetic backgrounds are replaced by the new native table. Their
  // old absolute bounds would otherwise remain over the rearranged phases.
  for(const e of [...n.cells.values()])if(['legacy-lane-body','legacy-phase-line'].includes(attr(e.object,'fmRole')??'')){unlocked(n,e);removeEntry(n,e.id)}
 }
 const critical=['shape','childLayout','startSize','horizontal','swimlaneHead','swimlaneBody','fixedHeader','rowLines','columnLines',...(legacyTable?['fillColor','swimlaneFillColor','strokeColor']:[])]
 // Parent containers are updated before their owned main/text geometry.
 for(const e of fresh.cells.values()){
  const old=n.cells.get(newToOld.get(e.id)??'')
  if(!old||attr(e.cell,'vertex')!=='1')continue
  unlocked(n,old)
  setBox(old,box(e))
  const parent=attr(e.cell,'parent')
  if(parent&&(parent==='1'||newToOld.has(parent)))old.cell.setAttribute('parent',newToOld.get(parent)??parent)
  const role=attr(e.object,'fmRole'),type=businessType(e)
  if(['lane','phase'].includes(type??'')&&role==='main'||['table','header-row','intersection','unphased-row','corner'].includes(role??'')){
   setStyle(old,Object.fromEntries(critical.map(k=>[k,styleValue(e,k)])))
  }
  if(content.kind==='swimlane'&&role==='corner'){
   const lane=n.cells.get(attr(old.cell,'parent')??'')
   const laneColor=lane&&styleValue(lane,'fillColor')
   setStyle(old,{rounded:0,fillColor:laneColor&&laneColor!=='none'?laneColor:styleValue(e,'fillColor'),strokeColor:'none'})
  }
  if(type==='phase'&&role==='title'){
   const layout=attr(e.object,'fmTextLayout')
   if(layout)old.object.setAttribute('fmTextLayout',layout)
   else old.object.removeAttribute('fmTextLayout')
   setStyle(old,{html:styleValue(e,'html')})
   setCellText(old,content.phases.find(p=>p.id===attr(e.object,'fmId'))!.label)
  }
  if(role==='title'&&type==='decoration'){
   const orientation=attr(e.object,'fmOrientation')
   if(orientation)old.object.setAttribute('fmOrientation',orientation)
   else old.object.removeAttribute('fmOrientation')
  }
 }
 for(const node of content.nodes){const old=mainEntries(n).find(e=>businessType(e)==='node'&&attr(e.object,'fmId')===node.id)!;writeControlledNode(n,old,node)}
}
