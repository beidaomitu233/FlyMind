/// <reference path="../elk-worker.d.ts" />
import{layoutTechnical,technicalCategory,styleTechnicalDependencies,TECHNICAL_REGION_STYLE,TECHNICAL_NODE_STYLE,TECHNICAL_EDGE_STYLE}from'./technical-layout'
import{layoutArchitecture,architectureTone}from'./architecture-layout'
import{genericNodeStyle,genericGroupStyle,genericEdgeStyle}from'./generic-visual'
import type{NativeLayoutHints}from'./layout-hints'
import type {DiagramContent,DiagramNode,Box} from '../../core/model'
import {palette} from '../../core/model'
import {standardNodePresets} from '../../core/render-config'
import type {DrawioCompileOptions,DrawioEngineDocument} from '../types'
import {defaultProfileForKind} from '../profiles'
import {DRAWIO_VERSION,DRAWIO_ADAPTER_VERSION} from '../constants'
import {contentHash} from '../content-hash'
import {newDocument,element,parseNative,serialize,fail,attr} from './xml'
import {appendObject,bindingId,mainEntry,mainEntries,businessType} from './state'
import {FONT,fontStyle,nodeMetadata,styleShape,dimensions,textUnits} from './template'
import {needsControlledNode,controlledNodeMetrics,writeControlledNode,writeControlledEdge} from './controlled'
import {routeNativeEdges,assertNativeLayout} from './routing'
import type {ElkNode} from 'elkjs/lib/elk-api'
import {writeTechnologyIcon} from './technology'
import {alignRankedLayout,compactLayoutCost} from './layout-policy'
import {frameFlowchart} from './flowchart-canvas'

interface Placed {node:DiagramNode;box:Box;parent?:string}
interface Region {id:string;box:Box}
/** First-layout only. Incremental patches never call this ELK adapter. */
async function elkLayout(graph:ElkNode){
 const {default:ELK}=await import('elkjs/lib/elk-api.js'),module=await import('elkjs/lib/elk-worker.min.js'),Worker=module.Worker??module.default.Worker,worker=new Worker()
 // 0.9.3's documented synchronous Worker has no terminate(), while the public
 // ELK terminateWorker() calls it unconditionally. Own this inline worker via
 // workerFactory and dispose its sole callback; no OS worker/thread is started.
 worker.terminate=()=>{worker.onmessage=null};const elk=new ELK({workerFactory:()=>worker as unknown as Worker})
 try{return await elk.layout(graph)}catch{fail('ELK_LAYOUT_FAILED','固定ELK首次布局失败，未改用旧自研layout')}finally{elk.terminateWorker()}
}
export function genericNodeSize(node:DiagramNode,options:DrawioCompileOptions,contentKind?:DiagramContent['kind']){
 const defaults=standardNodePresets[node.kind],preset=options.preferences?.nodeDefaults?.[node.kind],seed={width:defaults.width,height:defaults.height,fontSize:defaults.fontSize,shape:defaults.shape,...(node.kind==='note'?{width:320,height:48,fontSize:15}:{}),...preset},size=dimensions(node,{preferences:{...options.preferences,nodeDefaults:{...options.preferences?.nodeDefaults,[node.kind]:seed}}})
 if(contentKind==='technical'&&node.kind!=='note'){size.width=options.preferences?.nodeDefaults?.[node.kind]?.width??180;size.height=148;size.font=options.preferences?.nodeDefaults?.[node.kind]?.fontSize??18}
 if(needsControlledNode(node)||contentKind==='technical')size.height=controlledNodeMetrics(node,size.width,size.font,size.shape,size.height,['flowchart','technical'].includes(contentKind??'')&&node.kind!=='note',contentKind==='technical'?98:12).height
 if(size.height>50000)fail('GEOMETRY_LIMIT','可见字段超出固定高度预算')
 return size
}
const boxOf=(node:ElkNode):Box=>{const box={x:node.x??0,y:node.y??0,width:node.width??0,height:node.height??0};if(Object.values(box).some(x=>!Number.isFinite(x)||Math.abs(x)>50000)||box.width<=0||box.height<=0)fail('ELK_GEOMETRY_LIMIT','ELK输出超出固定几何预算');return box}

export async function compileGeneric(content:DiagramContent,options:DrawioCompileOptions,hints:NativeLayoutHints={}):Promise<DrawioEngineDocument>{
 if(!['flowchart','architecture','mindmap','dataflow','technical'].includes(content.kind))fail('UNSUPPORTED_DIAGRAM_KIND','当前模板批次未实现此类型')
 if(content.lanes.length||content.phases.length||!['architecture','technical'].includes(content.kind)&&content.groups.length)fail('UNSUPPORTED_CONTAINER_KIND','此模板不接受泳道/阶段或额外业务分层')
 const preferences=options.preferences??{},profile=options.profile??defaultProfileForKind(content.kind),p=palette[preferences.theme??(content.kind==='architecture'?'blue':'indigo')],nodes=content.nodes.filter(n=>n.kind!=='note'),sizes=new Map(content.nodes.map(n=>[n.id,hints.nodes?.[n.id]?{...hints.nodes[n.id]}:genericNodeSize(n,options,content.kind)])),placed:Placed[]=[],regions:Region[]=[]
 let architecturePlan:ReturnType<typeof layoutArchitecture>|undefined
 let orientation=preferences.orientation??'vertical'
 if(!['architecture','technical'].includes(content.kind)){
  const layout=async(direction:'vertical'|'horizontal')=>alignRankedLayout(await elkLayout({id:'root',layoutOptions:{'elk.algorithm':'layered','elk.direction':direction==='horizontal'?'RIGHT':'DOWN','elk.spacing.nodeNode':content.kind==='dataflow'?'112':content.kind==='mindmap'?'32':'72','elk.layered.spacing.nodeNodeBetweenLayers':String(Math.max(content.kind==='dataflow'?160:96,direction==='horizontal'?Math.max(0,...content.edges.map(e=>Math.min(180,Math.ceil(textUnits(e.label??'')*13)+8)))+40:0)),'elk.layered.nodePlacement.bk.fixedAlignment':'BALANCED',...(content.kind==='mindmap'?{'elk.layered.considerModelOrder.strategy':'NODES_AND_EDGES','elk.layered.crossingMinimization.forceNodeModelOrder':'true','elk.layered.crossingMinimization.strategy':'LAYER_SWEEP','elk.layered.nodePlacement.strategy':'BRANDES_KOEPF'}:{}),'elk.padding':'[top=0,left=0,bottom=0,right=0]'},children:nodes.map(n=>({id:bindingId('node',n.id),width:sizes.get(n.id)!.width,height:sizes.get(n.id)!.height})),edges:(content.kind==='mindmap'?nodes.filter(n=>n.parentId).map(n=>({id:'parent-'+n.id,source:n.parentId!,target:n.id})):content.edges).filter(e=>(!('kind' in e)||e.kind!=='feedback')&&e.source!==e.target&&nodes.some(n=>n.id===e.source)&&nodes.some(n=>n.id===e.target)).map(e=>({id:bindingId('edge',e.id),sources:[bindingId('node',e.source)],targets:[bindingId('node',e.target)]}))}),content,direction==='horizontal')
  let graph=await layout(orientation)
  if(content.kind==='mindmap'&&preferences.orientation===undefined){const other=await layout('horizontal');if(compactLayoutCost(other)<compactLayoutCost(graph)){graph=other;orientation='horizontal'}}
  for(const node of nodes){const b=boxOf(graph.children!.find(e=>e.id===bindingId('node',node.id))!);placed.push({node,box:{...b,x:b.x+64,y:b.y+128}})}
 }else if(content.kind==='technical'){const layout=layoutTechnical(content,sizes,preferences.orientation??'horizontal');placed.push(...layout.placed);regions.push(...layout.regions);orientation=layout.orientation
 }else{architecturePlan=layoutArchitecture(content,hints,preferences.orientation==='horizontal',preferences.nodeDefaults?.module?.width===undefined);placed.push(...architecturePlan.placed);regions.push(...architecturePlan.regions)}
 const document=newDocument(),file=document.documentElement;file.setAttribute('host','FlyMind');file.setAttribute('version',DRAWIO_VERSION);file.setAttribute('compressed','false');const diagram=element(document,'diagram',{id:bindingId('page',content.id),name:content.title}),model=element(document,'mxGraphModel',{page:0,grid:1,gridSize:10,guides:1,background:'#ffffff',math:0,shadow:0}),root=element(document,'root');file.appendChild(diagram);diagram.appendChild(model);model.appendChild(root);root.appendChild(element(document,'mxCell',{id:'0'}));root.appendChild(element(document,'mxCell',{id:'1',parent:'0'}));const native=parseNative(serialize(document)),right=Math.max(800,...placed.filter(x=>!x.parent).map(x=>x.box.x+x.box.width),...regions.map(r=>r.box.x+r.box.width))
 appendObject(native,bindingId('title',content.id),content.title,{fmType:'decoration',fmRole:'title',fmId:content.id,fmDocumentId:content.id,fmKind:content.kind,fmOrientation:orientation,fmAutoOrientation:['mindmap','technical'].includes(content.kind)&&preferences.orientation===undefined?'1':undefined,fmProfile:profile.id,fmProfileVersion:profile.version},{vertex:1,parent:'1',style:content.kind==='architecture'?`rounded=1;fillColor=${p.dark};strokeColor=none;${fontStyle(29)}fontStyle=1;fontColor=#ffffff;align=center;verticalAlign=middle;spacing=0;`:`text;${fontStyle(25)}fontStyle=1;fontColor=${p.dark};align=left;verticalAlign=middle;spacing=0;`},{x:64,y:24,width:right-64,height:64})
 for(const [index,group]of content.groups.entries()){const region=regions.find(r=>r.id===group.id)!,a=architecturePlan?.regions.find(r=>r.id===group.id),tone=a&&architectureTone(a.index,a.governance),layer=appendObject(native,bindingId('layer',group.id),a&&!a.governance?'':group.label,{fmType:'layer',fmRole:'main',fmId:group.id,fmKind:group.kind,fmColor:group.color,fmIndex:String(index),fmArchitectureBand:a&&!a.governance?'1':undefined},{vertex:1,parent:'1',style:genericGroupStyle(content.kind,group,preferences,a)},region.box);if(a&&!a.governance){const title=appendObject(native,layer.id+':title',group.label,{fmType:'layer',fmRole:'title',fmId:group.id},{vertex:1,parent:layer.id,style:`text;${fontStyle(21)}fontStyle=1;fontColor=#ffffff;align=center;verticalAlign=middle;spacing=0;connectable=0;`});const g=element(native.document,'mxGeometry',{x:0,y:.5,width:100,height:76,relative:1,as:'geometry'});g.appendChild(element(native.document,'mxPoint',{x:0,y:-38,as:'offset'}));title.cell.appendChild(g);}}
 for(const item of placed){const {node,box,parent}=item,size=sizes.get(node.id)!,preset=preferences.nodeDefaults?.[node.kind],a=architecturePlan?.placed.find(p=>p.node.id===node.id),tone=a&&architectureTone(a.index,a.governance);appendObject(native,bindingId('node',node.id),node.label,{...Object.fromEntries(Object.entries(nodeMetadata(node)).map(([k,v])=>[k,v===undefined?undefined:String(v)])),fmIndex:String(content.nodes.findIndex(n=>n.id===node.id)),fmArchitectureGrid:a?'1':undefined,fmItemColumns:a?String(a.columns):undefined},{vertex:1,parent:parent?bindingId('layer',parent):'1',style:genericNodeStyle(content.kind,node,size,preferences,a)},box)}
 let noteY=128;for(const node of content.nodes.filter(n=>n.kind==='note')){const size=sizes.get(node.id)!,entry=appendObject(native,bindingId('node',node.id),node.label,{...Object.fromEntries(Object.entries(nodeMetadata(node)).map(([k,v])=>[k,v===undefined?undefined:String(v)])),fmIndex:String(content.nodes.findIndex(n=>n.id===node.id))},{vertex:1,parent:'1',style:`text;${fontStyle(size.font)}fillColor=none;strokeColor=none;fontColor=${preferences.nodeDefaults?.note?.textColor??node.color??p.dark};align=left;verticalAlign=middle;spacing=0;`},{x:right+48,y:noteY,width:Math.max(240,size.width),height:size.height});noteY+=size.height+24;writeControlledNode(native,entry,node)}
 for(const node of nodes){writeControlledNode(native,mainEntry(native,'node',node.id),node);if(content.kind==='technical')writeTechnologyIcon(native,mainEntry(native,'node',node.id),node)}
 for(const [index,edge]of content.edges.entries()){const defaults=preferences.edgeDefaults,arrow=defaults?.arrow??'end';appendObject(native,bindingId('edge',edge.id),edge.label??'',{fmType:'edge',fmRole:'main',fmId:edge.id,fmKind:edge.kind,fmIndex:String(index),fmLabelPresent:edge.label!==undefined?'1':undefined},{edge:1,parent:'1',source:mainEntry(native,'node',edge.source).id,target:mainEntry(native,'node',edge.target).id,style:genericEdgeStyle(content.kind,edge,preferences,Math.max(24,Math.min(180,Math.ceil(textUnits(edge.label??'')*13)+8)))})}
 if(content.kind==='mindmap')for(const node of nodes.filter(n=>n.parentId))appendObject(native,bindingId('parent-edge',node.id),'',{fmType:'decoration',fmRole:'parent-edge',fmChildId:node.id},{edge:1,parent:'1',source:mainEntry(native,'node',node.parentId!).id,target:mainEntry(native,'node',node.id).id,style:`edgeStyle=orthogonalEdgeStyle;rounded=0;endArrow=none;strokeColor=${p.edge};strokeWidth=1.5;ignoreEdge=0;`})
 await routeNativeEdges(native,[...mainEntries(native).filter(e=>businessType(e)==='edge'),...[...native.cells.values()].filter(e=>attr(e.object,'fmRole')==='parent-edge')])
 if(content.kind==='technical')styleTechnicalDependencies(native,content)
 for(const edge of content.edges)if(edge.label!==undefined)writeControlledEdge(native,mainEntry(native,'edge',edge.id),edge.label)
 if(content.kind==='flowchart')frameFlowchart(native,preferences.theme)
 assertNativeLayout(native,content.kind==='mindmap')
 return {name:'drawio',version:DRAWIO_VERSION,adapterVersion:DRAWIO_ADAPTER_VERSION,xml:serialize(native.document),contentHash:await contentHash(content)}
}
