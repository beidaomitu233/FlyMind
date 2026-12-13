import {DrawioHostProtocolError} from './controller'
import {DRAWIO_ADAPTER_VERSION} from '../constants'
import {parseNative,attr as nativeAttr} from '../drawio/xml'

export type InsertTopicMode='child'|'sibling'|'next'
type Geometry={x:number;y:number;width:number;height:number;clone():Geometry}
type NativeCell={id:string;value?:Element;parent?:NativeCell;geometry?:Geometry;style?:string;vertex?:boolean;edge?:boolean;source?:NativeCell;target?:NativeCell;visible?:boolean;collapsed?:boolean;setVisible?(visible:boolean):void}
type NativeModel={cells:Record<string,NativeCell>;beginUpdate():void;endUpdate():void;setGeometry(cell:NativeCell,geometry:Geometry):void;setVisible?(cell:NativeCell,visible:boolean):void;setCollapsed?(cell:NativeCell,collapsed:boolean):void;isVisible?(cell:NativeCell):boolean;isCollapsed?(cell:NativeCell):boolean}
type NativeGraph={
  view?:{scale:number;setScale(scale:number):void}
  getGraphBounds?():{x:number;y:number;width:number;height:number}
  container:HTMLElement;init(container:HTMLElement):void;isEnabled():boolean;isEditing?():boolean;getModel():NativeModel;getSelectionModel():{addListener(name:string,listener:()=>void):void};getSelectionCells():NativeCell[];setSelectionCell(cell:NativeCell):void;setSelectionCells?(cells:NativeCell[]):void;setCellStyles?(key:string,value:string|null,cells:NativeCell[]):void;startEditingAtCell(cell:NativeCell):void;scrollCellToVisible(cell:NativeCell):void;insertVertex(parent:NativeCell,id:null,value:Element,x:number,y:number,width:number,height:number,style:string):NativeCell;insertEdge(parent:NativeCell,id:null,value:Element,source:NativeCell,target:NativeCell,style:string):NativeCell;selectCellForEvent(cell:NativeCell,event:Event):void;refresh?():void}
type NativeEditorUiPrototype={showTypingShim?:()=>void;flyMindParentFocusGuard?:boolean}
type NativeWindow=Window&{Graph?:{prototype:NativeGraph};EditorUi?:{prototype:NativeEditorUiPrototype};flyMindTopicEditor?:TopicEditor}
export type TopicSelection={cellId:string;businessId?:string;type?:string}[]
export type TopicFocusOptions={preserveFocus?:boolean}
const attr=(cell:NativeCell|undefined,name:string)=>cell?.value?.getAttribute?.(name)??null
const isMainNode=(cell:NativeCell|undefined)=>attr(cell,'fmType')==='node'&&(attr(cell,'fmRole')??'main')==='main'
const isMainBusinessObject=(cell:NativeCell|undefined)=>['node','annotation'].includes(attr(cell,'fmType')??'')&&(attr(cell,'fmRole')??'main')==='main'
const isMindmapTreeNode=(cell:NativeCell|undefined)=>isMainBusinessObject(cell)&&['topic','note'].includes(attr(cell,'fmKind')??'')&&!!attr(cell,'fmId')
const MAX_PASTED_TOPICS=100
type PastedTopic={label:string;parentIndex:number|null}

/** A deeper indentation belongs to the previous line; an outdent returns to its nearest ancestor. */
export function parseIndentedTopics(text:string):PastedTopic[]|undefined{
  const lines=text.split(/\r\n|\r|\n/).filter(line=>line.trim())
  if(lines.length<2)return
  if(text.length>128_000)throw new DrawioHostProtocolError('PASTE_TOO_LARGE','粘贴文本过长')
  if(lines.length>MAX_PASTED_TOPICS)throw new DrawioHostProtocolError('PASTE_TOO_MANY_TOPICS',`一次最多粘贴 ${MAX_PASTED_TOPICS} 个主题`)
  const result:PastedTopic[]=[],stack:Array<{indent:number;index:number}>=[]
  for(const line of lines){
    const prefix=line.match(/^[ \t]*/)?.[0]??'',label=line.trim()
    if(label.length>500)throw new DrawioHostProtocolError('PASTE_TOPIC_TOO_LONG','主题文字不能超过 500 字')
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(label))throw new DrawioHostProtocolError('PASTE_INVALID_TEXT','粘贴内容包含无法保存的字符')
    let indent=0;for(const character of prefix)indent=character==='\t'?indent+4-indent%4:indent+1
    while(stack.length&&stack[stack.length-1].indent>=indent)stack.pop()
    if(stack.length>=32)throw new DrawioHostProtocolError('PASTE_TOO_DEEP','粘贴主题层级不能超过 32 层')
    result.push({label,parentIndex:stack.at(-1)?.index??null});stack.push({indent,index:result.length-1})
  }
  return result
}

export type TopicBatchStyle={fillColor?:string;strokeColor?:string;fontColor?:string;fontSize?:number}

/** Reads the native collapsed attribute owned by the mindmap branch-fold
 * interaction. Invalid/incomplete XML simply has no known folded branches. */
export function readMindmapCollapsedIds(xml:string):string[]{
  try{
    const native=parseNative(xml)
    return [...native.cells.values()].filter(entry=>nativeAttr(entry.object,'fmType')==='node'&&nativeAttr(entry.object,'fmKind')==='topic'&&(nativeAttr(entry.object,'fmRole')??'main')==='main'&&['1','true'].includes(nativeAttr(entry.cell,'collapsed')??'')).map(entry=>nativeAttr(entry.object,'fmId')!).filter(Boolean)
  }catch{return[]}
}

/** Locate the already-installed adapter in the visible same-origin viewport.
 * DrawioHost/DrawioViewport encapsulation and warm-up ownership stay unchanged;
 * this is only a read/write bridge to the active editor window. */
export function activeTopicEditor(root:ParentNode):TopicEditor|undefined{
  const iframe=root.querySelector('.native-editor .drawio-viewport-active iframe, .drawio-viewport-active iframe') as HTMLIFrameElement|null
  try{return (iframe?.contentWindow as NativeWindow|null|undefined)?.flyMindTopicEditor}catch{return undefined}
}

/** Fixed draw.io runtime adapter. Mutations use one model transaction and native undo. */
export class TopicEditor {
  private graph?:NativeGraph
  constructor(private readonly runtime:NativeWindow,private readonly onError:(error:Error)=>void,private readonly onSelection:(selection:TopicSelection)=>void){}
  setGraph(graph:NativeGraph){
    if(this.graph===graph||!graph.container?.classList.contains('geDiagramContainer'))return
    this.graph=graph
    graph.getSelectionModel().addListener('change',()=>{
      if(this.graph!==graph)return
      this.onSelection(graph.getSelectionCells().map(cell=>({cellId:cell.id,...(attr(cell,'fmId')?{businessId:attr(cell,'fmId')!}:{}),...(attr(cell,'fmType')?{type:attr(cell,'fmType')!}:{})})))
    })
  }
  fitPreview(){
    const graph=this.graph,view=graph?.view,area=graph?.container
    if(!graph?.getGraphBounds||!view||!area?.isConnected)return
    const bounds=graph.getGraphBounds()
    if(!bounds.width||!bounds.height||!area.clientWidth||!area.clientHeight)return
    const scale=Math.min(1,view.scale*(area.clientWidth-24)/bounds.width,view.scale*(area.clientHeight-24)/bounds.height)
    if(!Number.isFinite(scale)||scale<=0)return
    if(Math.abs(view.scale-scale)>0.0001)view.setScale(scale)
    const fitted=graph.getGraphBounds()
    area.scrollLeft=fitted.x+(fitted.width-area.clientWidth)/2
    area.scrollTop=fitted.y+(fitted.height-area.clientHeight)/2
  }
  private requireGraph(){
    const graph=this.graph
    if(!graph?.container?.isConnected)throw new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪')
    return graph
  }
  private findBusinessCell(graph:NativeGraph,id:string){
    return Object.values(graph.getModel().cells).find(cell=>isMainBusinessObject(cell)&&attr(cell,'fmId')===id)
  }
  private parentFocusOwner(){
    try{
      const top=this.runtime.top,active=top?.document.activeElement
      if(!top||!active||active===top.document.body||active===this.runtime.frameElement)return
      return active as HTMLElement
    }catch{return}
  }
  private preservingParentFocus<T>(run:()=>T):T{
    const owner=this.parentFocusOwner()
    try{return run()}finally{
      try{if(owner?.isConnected&&this.runtime.top?.document.activeElement!==owner)owner.focus({preventScroll:true})}catch{}
    }
  }
  selectNode(id:string){
    const graph=this.requireGraph(),node=this.findBusinessCell(graph,id)
    if(!node)throw new DrawioHostProtocolError('NODE_NOT_FOUND','找不到该节点')
    this.preservingParentFocus(()=>{graph.setSelectionCell(node);graph.scrollCellToVisible(node)})
  }
  selectNodes(ids:string[]){
    const graph=this.requireGraph(),unique=[...new Set(ids)],nodes=unique.map(id=>{
      const node=this.findBusinessCell(graph,id)
      if(!node)throw new DrawioHostProtocolError('NODE_NOT_FOUND','找不到该节点')
      return node
    })
    if(!nodes.length)throw new DrawioHostProtocolError('SELECT_ONE_NODE','请先选择节点')
    if(graph.setSelectionCells)graph.setSelectionCells(nodes)
    else if(nodes.length===1)graph.setSelectionCell(nodes[0])
    else throw new DrawioHostProtocolError('MULTI_SELECT_UNSUPPORTED','当前编辑器不支持多选')
    graph.scrollCellToVisible(nodes[0]);graph.container.focus()
    return nodes.length
  }
  editNode(id:string){
    const graph=this.requireGraph(),node=this.findBusinessCell(graph,id)
    if(!node)throw new DrawioHostProtocolError('NODE_NOT_FOUND','找不到该节点')
    graph.setSelectionCell(node);graph.scrollCellToVisible(node);graph.startEditingAtCell(node);graph.container.focus()
  }
  private modelCollapsed(model:NativeModel,cell:NativeCell){return model.isCollapsed?model.isCollapsed(cell):cell.collapsed===true}
  private modelVisible(model:NativeModel,cell:NativeCell){return model.isVisible?model.isVisible(cell):cell.visible!==false}
  /** Native folded state is metadata on the collapsed topic; visibility is
   * derived for the business parent/child tree because FlyMind topics are
   * siblings in the mxCell hierarchy. Nested folded branches stay hidden. */
  private syncMindmapBranchVisibility(graph:NativeGraph,undoable=true){
    const model=graph.getModel(),cells=Object.values(model.cells),nodes=cells.filter(isMindmapTreeNode)
    const byBusiness=new Map(nodes.map(cell=>[attr(cell,'fmId')!,cell]))
    const collapsedTopics=new Set(nodes.filter(cell=>attr(cell,'fmKind')==='topic'&&this.modelCollapsed(model,cell)).map(cell=>attr(cell,'fmId')!))
    const hidden=new Set<NativeCell>()
    let changed=false
    const writeVisible=(cell:NativeCell,visible:boolean)=>{
      if(this.modelVisible(model,cell)===visible)return
      changed=true
      if(undoable)model.setVisible!(cell,visible)
      else if(cell.setVisible)cell.setVisible(visible)
      else cell.visible=visible
    }
    for(const node of nodes){
      let hiddenByAncestor=false,parentId=attr(node,'fmParentId')
      const seen=new Set<string>([attr(node,'fmId')!])
      while(parentId&&!seen.has(parentId)){
        if(collapsedTopics.has(parentId)){hiddenByAncestor=true;break}
        seen.add(parentId)
        parentId=attr(byBusiness.get(parentId),'fmParentId')
      }
      if(hiddenByAncestor)hidden.add(node)
      writeVisible(node,!hiddenByAncestor)
    }
    const nodeCells=new Set(nodes),hiddenIds=new Set([...hidden].map(cell=>cell.id))
    for(const edge of cells.filter(cell=>cell.edge)){
      const endpoints=[edge.source,edge.target]
      if(!endpoints.some(cell=>cell&&nodeCells.has(cell)))continue
      writeVisible(edge,!endpoints.some(cell=>cell&&hiddenIds.has(cell.id)))
    }
    if(changed&&!undoable)graph.refresh?.()
    return changed
  }
  /** Reconciles the derived visibility cache after a document load/business
   * merge. Direct cell writes deliberately do not create a fake Undo step for
   * an operation the user did not just perform; the persisted authority is
   * the topic's collapsed attribute. */
  reconcileMindmapBranchVisibility(){
    const graph=this.requireGraph()
    return this.syncMindmapBranchVisibility(graph,false)
  }
  private requireFoldSupport(graph:NativeGraph):NativeModel&Required<Pick<NativeModel,'setCollapsed'|'setVisible'>>{
    const model=graph.getModel()
    if(!model.setCollapsed||!model.setVisible)throw new DrawioHostProtocolError('FOLD_UNSUPPORTED','当前编辑器不支持可撤销的分支折叠')
    return model as NativeModel&Required<Pick<NativeModel,'setCollapsed'|'setVisible'>>
  }
  branchCollapsed(id:string){
    const graph=this.requireGraph(),node=this.findBusinessCell(graph,id)
    if(!node||attr(node,'fmKind')!=='topic')throw new DrawioHostProtocolError('NODE_NOT_FOUND','找不到该脑图主题')
    return this.modelCollapsed(graph.getModel(),node)
  }
  setBranchCollapsed(id:string,collapse:boolean,options:TopicFocusOptions={}){
    const graph=this.requireGraph(),model=this.requireFoldSupport(graph),node=this.findBusinessCell(graph,id)
    if(!node||attr(node,'fmKind')!=='topic')throw new DrawioHostProtocolError('NODE_NOT_FOUND','找不到该脑图主题')
    const currently=this.modelCollapsed(model,node),hasChildren=Object.values(model.cells).some(cell=>isMindmapTreeNode(cell)&&attr(cell,'fmParentId')===id)
    if(!hasChildren&&!currently)throw new DrawioHostProtocolError('NO_BRANCH_CHILDREN','该主题没有可折叠的分支')
    const update=()=>{
      model.beginUpdate()
      try{
        if(currently!==collapse)model.setCollapsed(node,collapse)
        this.syncMindmapBranchVisibility(graph)
      }finally{model.endUpdate()}
      graph.setSelectionCell(node);graph.scrollCellToVisible(node)
      if(!options.preserveFocus)graph.container.focus()
    }
    if(options.preserveFocus)this.preservingParentFocus(update)
    else update()
    return collapse
  }
  toggleBranchCollapsed(id:string,options?:TopicFocusOptions){return this.setBranchCollapsed(id,!this.branchCollapsed(id),options)}
  collapsedTopicIds(){
    const graph=this.requireGraph(),model=graph.getModel()
    return Object.values(model.cells).filter(cell=>isMindmapTreeNode(cell)&&attr(cell,'fmKind')==='topic'&&this.modelCollapsed(model,cell)).map(cell=>attr(cell,'fmId')!)
  }
  private syncAfterMindmapInsert(graph:NativeGraph,parent:NativeCell){
    const model=graph.getModel()
    if(!model.setCollapsed||!model.setVisible)return
    // Inserting into a folded branch expands its collapsed ancestors in the
    // same undoable transaction; otherwise the new editable topic would be
    // born invisible. Unfolded branches incur no extra model changes.
    for(const ancestor of this.collapsedTopicAncestors(graph,parent))model.setCollapsed(ancestor,false)
    this.syncMindmapBranchVisibility(graph)
  }
  private collapsedTopicAncestors(graph:NativeGraph,node:NativeCell){
    const cells=Object.values(graph.getModel().cells),model=graph.getModel(),result:NativeCell[]=[],seen=new Set<string>()
    let current:NativeCell|undefined=node
    while(current){
      const id=attr(current,'fmId')??current.id
      if(seen.has(id))break
      seen.add(id)
      if(attr(current,'fmKind')==='topic'&&this.modelCollapsed(model,current))result.push(current)
      const parentId=attr(current,'fmParentId')
      current=parentId?cells.find(cell=>isMindmapTreeNode(cell)&&attr(cell,'fmId')===parentId):undefined
    }
    return result
  }
  /** Batch styling intentionally uses draw.io's native multi-selection and
   * undoable style changes. fm* business identity is never rewritten. Font
   * changes also reach generated controlled text children; otherwise complex
   * cards would keep the old visible type while only their empty owner shape
   * changed. Fill/stroke remain owner-level so item wells and badges keep
   * their intentional information hierarchy. */
  applyStyleToSelection(style:TopicBatchStyle){
    const graph=this.requireGraph()
    if(!graph.setCellStyles)throw new DrawioHostProtocolError('STYLE_UNSUPPORTED','当前编辑器不支持批量样式')
    const entries:Array<[string,string]>=[]
    for(const [key,value] of Object.entries(style) as Array<[keyof TopicBatchStyle,unknown]>){
      if(value===undefined)continue
      if(key==='fontSize'){
        if(typeof value!=='number'||!Number.isFinite(value)||value<10||value>48)throw new DrawioHostProtocolError('INVALID_STYLE','字号范围为 10–48')
        entries.push(['fontSize',String(value)])
      }else{
        if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))throw new DrawioHostProtocolError('INVALID_STYLE','颜色必须为 #RRGGBB')
        entries.push([key,value])
      }
    }
    if(!entries.length)throw new DrawioHostProtocolError('INVALID_STYLE','没有可应用的样式')
    const cells=graph.getSelectionCells().filter(cell=>cell.vertex&&isMainBusinessObject(cell))
    if(!cells.length)throw new DrawioHostProtocolError('SELECT_STYLE_TARGETS','请先选择一个或多个业务节点')
    const model=graph.getModel(),textParts=(owner:NativeCell)=>{
      const descendant=(cell:NativeCell)=>{let current=cell.parent;while(current){if(current===owner)return true;current=current.parent}return false}
      return Object.values(model.cells).filter(cell=>cell!==owner&&cell.vertex&&descendant(cell)&&attr(cell,'fmId')===attr(owner,'fmId')&&['title','body','item','badge'].includes(attr(cell,'fmRole')??''))
    },fontOf=(cell:NativeCell,fallback:number)=>{
      const value=Number((cell.style??'').match(/(?:^|;)fontSize=([^;]+)/)?.[1])
      return Number.isFinite(value)&&value>0?value:fallback
    }
    // Child sizes are computed before mutation. Preserving each field's
    // existing offset keeps the generated title/body hierarchy and deliberate
    // per-field adjustments instead of flattening every line to one size.
    const sizeEntry=entries.find(([key])=>key==='fontSize'),adjustedSizes=new Map<number,NativeCell[]>()
    if(sizeEntry){
      const requested=Number(sizeEntry[1])
      for(const owner of cells){
        const base=fontOf(owner,16)
        for(const part of textParts(owner)){
          const size=Math.max(8,Math.min(72,Math.round(requested-(base-fontOf(part,base)))))
          adjustedSizes.set(size,[...(adjustedSizes.get(size)??[]),part])
        }
      }
    }
    model.beginUpdate()
    try{
      for(const [key,value] of entries){
        if(key==='fontSize'){
          graph.setCellStyles(key,value,cells)
          for(const [size,targets] of adjustedSizes)graph.setCellStyles(key,String(size),targets)
        }else if(key==='fontColor'){
          graph.setCellStyles(key,value,[...cells,...cells.flatMap(textParts)])
        }else graph.setCellStyles(key,value,cells)
      }
    }finally{model.endUpdate()}
    return cells.map(cell=>attr(cell,'fmId')!)
  }
  insert(mode:InsertTopicMode){
    const graph=this.graph
    if(!graph?.container?.isConnected)throw new DrawioHostProtocolError('SELECT_ONE_NODE','请先选择一个主题或步骤')
    if(!graph.isEnabled())throw new DrawioHostProtocolError('READ_ONLY','当前画布为只读')
    const model=graph.getModel(),cells=Object.values(model.cells),selected=graph.getSelectionCells()
    const title=cells.find(cell=>attr(cell,'fmRole')==='title'&&!!attr(cell,'fmDocumentId'))
    const kind=attr(title,'fmKind')
    if(mode==='next'&&kind!=='flowchart'||mode!=='next'&&kind!=='mindmap')throw new DrawioHostProtocolError('UNSUPPORTED_INSERT','当前图形不支持此操作')
    const candidates=cells.filter(isMainNode)
    const fallback=kind==='mindmap'?candidates.filter(cell=>attr(cell,'fmKind')==='topic'&&!attr(cell,'fmParentId')):candidates
    if(selected.length>1||!selected.length&&fallback.length!==1)throw new DrawioHostProtocolError('SELECT_ONE_NODE','请先选择一个主题或步骤')
    let node:NativeCell|undefined=selected[0]??fallback[0]
    while(node&&!isMainNode(node))node=node.parent
    if(!node?.geometry)throw new DrawioHostProtocolError('SELECT_ONE_NODE','请先选择一个主题或步骤')
    if(kind==='mindmap'&&attr(node,'fmKind')!=='topic')throw new DrawioHostProtocolError('SELECT_ONE_NODE','请选择一个脑图主题')
    const nodeId=attr(node,'fmId')
    if(!nodeId)throw new DrawioHostProtocolError('NODE_NOT_READY','主题身份尚未保存，请稍后重试')
    let parent=node
    if(mode==='sibling'){
      const parentId=attr(node,'fmParentId')
      if(parentId){const found=cells.find(cell=>isMainNode(cell)&&attr(cell,'fmId')===parentId);if(!found)throw new DrawioHostProtocolError('PARENT_NOT_FOUND','未找到父主题');parent=found}
    }
    const root=parent.parent
    if(!root)throw new DrawioHostProtocolError('PARENT_NOT_FOUND','无法确定画布位置')
    const geometry=node.geometry,width=kind==='flowchart'?200:geometry.width,height=kind==='flowchart'?64:geometry.height
    const vertical=kind==='mindmap'&&attr(title,'fmOrientation')==='vertical'
    let x:number,y:number
    if(mode==='sibling'&&parent!==node){x=geometry.x;y=geometry.y}
    else if(vertical||mode==='next'){x=geometry.x;y=geometry.y+geometry.height+80}
    else{x=geometry.x+geometry.width+80;y=geometry.y}
    // Place beside the selected branch without moving existing content.
    const occupied=cells.filter(cell=>cell.vertex&&isMainNode(cell)&&cell.geometry).map(cell=>cell.geometry!)
    const collides=()=>occupied.some(box=>x<box.x+box.width+24&&x+width+24>box.x&&y<box.y+box.height+24&&y+height+24>box.y)
    for(let i=0;collides();i++){if(i>10000)throw new DrawioHostProtocolError('CANVAS_FULL','无法放置新主题');if(vertical)x+=width+32;else y+=height+32}
    const id='node_'+this.runtime.crypto.randomUUID().replaceAll('-','')
    const document=this.runtime.document.implementation.createDocument(null,'',null)
    const value=document.createElement('UserObject')
    value.setAttribute('label',kind==='mindmap'?'新主题':'新步骤')
    value.setAttribute('fmType','node');value.setAttribute('fmRole','main');value.setAttribute('fmKind',kind==='mindmap'?'topic':'task');value.setAttribute('fmId',id)
    if(kind==='mindmap')value.setAttribute('fmParentId',attr(parent,'fmId')!)
    const edge=document.createElement('UserObject')
    edge.setAttribute('fmAdapter',DRAWIO_ADAPTER_VERSION)
    if(kind==='mindmap'){edge.setAttribute('fmType','decoration');edge.setAttribute('fmRole','parent-edge');edge.setAttribute('fmChildId',id)}
    else{edge.setAttribute('fmType','edge');edge.setAttribute('fmRole','main');edge.setAttribute('fmKind','flow');edge.setAttribute('fmId','edge_'+this.runtime.crypto.randomUUID().replaceAll('-',''))}
    model.beginUpdate()
    let created:NativeCell
    try{
      const style=kind==='flowchart'?'rounded=1;whiteSpace=wrap;html=0;fontFamily=Noto Sans CJK SC;fontSize=16;fillColor=#eef0ff;strokeColor=#596fea;fontColor=#3c4cad;strokeWidth=1.3;':node.style??'rounded=1;whiteSpace=wrap;html=0;'
      created=graph.insertVertex(root,null,value,x,y,width,height,style)
      graph.insertEdge(root,null,edge,kind==='mindmap'?parent:node,created,kind==='mindmap'?'edgeStyle=orthogonalEdgeStyle;rounded=0;endArrow=none;strokeColor=#596fea;strokeWidth=1.5;ignoreEdge=0;':'edgeStyle=orthogonalEdgeStyle;rounded=0;endArrow=block;strokeColor=#596fea;strokeWidth=1.5;')
      if(kind==='mindmap')this.syncAfterMindmapInsert(graph,parent)
      if(kind==='flowchart'){
        const background=cells.find(cell=>attr(cell,'fmRole')==='flowchart-background')
        if(background?.geometry){
          const frame=background.geometry.clone(),left=Math.min(frame.x,x-36),top=Math.min(frame.y,y-36),right=Math.max(frame.x+frame.width,x+width+36),bottom=Math.max(frame.y+frame.height,y+height+36)
          if(left!==frame.x||top!==frame.y||right!==frame.x+frame.width||bottom!==frame.y+frame.height){
            frame.x=left;frame.y=top;frame.width=right-left;frame.height=bottom-top;model.setGeometry(background,frame)
            if(title?.geometry){const heading=title.geometry.clone();heading.x=left+14;heading.width=frame.width-28;model.setGeometry(title,heading)}
          }
        }
      }
    }finally{model.endUpdate()}
    graph.setSelectionCell(created!)
    graph.startEditingAtCell(created!)
  }
  /** One model transaction keeps the complete pasted tree as a single native undo. */
  private pasteTopics(topics:PastedTopic[],graph:NativeGraph,anchor:NativeCell,cells:NativeCell[],title:NativeCell){
    const model=graph.getModel(),root=anchor.parent,geometry=anchor.geometry
    if(!root||!geometry||!attr(anchor,'fmId'))throw new DrawioHostProtocolError('NODE_NOT_READY','请选择已保存的脑图主题')
    const businessNodes=cells.filter(cell=>['node','annotation'].includes(attr(cell,'fmType')??'')&&(attr(cell,'fmRole')??'main')==='main')
    if(businessNodes.length+topics.length>500)throw new DrawioHostProtocolError('PASTE_TOO_MANY_TOPICS','粘贴后节点总数不能超过 500')
    const vertical=attr(title,'fmOrientation')==='vertical',width=geometry.width,height=geometry.height
    const occupied:Array<Pick<Geometry,'x'|'y'|'width'|'height'>>=businessNodes.filter(cell=>cell.vertex&&cell.geometry).map(cell=>cell.geometry!)
    const planned:Array<{id:string;parentId:string;parentIndex:number|null;label:string;x:number;y:number;width:number;height:number}>=[]
    for(const topic of topics){
      const parent=topic.parentIndex===null?{...geometry,id:attr(anchor,'fmId')!}:planned[topic.parentIndex]
      let x=vertical?parent.x:parent.x+parent.width+80,y=vertical?parent.y+parent.height+80:parent.y
      const collides=()=>occupied.some(box=>x<box.x+box.width+24&&x+width+24>box.x&&y<box.y+box.height+24&&y+height+24>box.y)
      for(let i=0;collides();i++){if(i>10000)throw new DrawioHostProtocolError('CANVAS_FULL','无法放置粘贴的主题');if(vertical)x+=width+32;else y+=height+32}
      if(Math.max(Math.abs(x),Math.abs(y),Math.abs(x+width),Math.abs(y+height))>50000)throw new DrawioHostProtocolError('CANVAS_FULL','粘贴的主题超出画布范围')
      const item={id:'node_'+this.runtime.crypto.randomUUID().replaceAll('-',''),parentId:parent.id,parentIndex:topic.parentIndex,label:topic.label,x,y,width,height}
      planned.push(item);occupied.push(item)
    }
    const document=this.runtime.document.implementation.createDocument(null,'',null),created:NativeCell[]=[]
    model.beginUpdate()
    try{
      for(const item of planned){
        const value=document.createElement('UserObject')
        for(const [key,valueText] of Object.entries({label:item.label,fmType:'node',fmRole:'main',fmKind:'topic',fmId:item.id,fmParentId:item.parentId}))value.setAttribute(key,valueText)
        const node=graph.insertVertex(root,null,value,item.x,item.y,item.width,item.height,anchor.style??'rounded=1;whiteSpace=wrap;html=0;')
        const edge=document.createElement('UserObject')
        for(const [key,valueText] of Object.entries({fmAdapter:DRAWIO_ADAPTER_VERSION,fmType:'decoration',fmRole:'parent-edge',fmChildId:item.id}))edge.setAttribute(key,valueText)
        graph.insertEdge(root,null,edge,item.parentIndex===null?anchor:created[item.parentIndex],node,'edgeStyle=orthogonalEdgeStyle;rounded=0;endArrow=none;strokeColor=#596fea;strokeWidth=1.5;ignoreEdge=0;')
        created.push(node)
      }
      this.syncAfterMindmapInsert(graph,anchor)
    }finally{model.endUpdate()}
    graph.setSelectionCell(created[0]);graph.scrollCellToVisible(created[0]);graph.container.focus()
  }
  paste=(event:ClipboardEvent)=>{
    const graph=this.graph,target=event.target as Element|null,data=event.clipboardData
    const shim=target?.classList?.contains('mxTypingShim')
    const clipboardTarget=!shim&&(target as HTMLElement|null)?.parentNode===graph?.container&&(target as HTMLElement|null)?.contentEditable==='true'
    if(!graph?.container?.isConnected||!graph.isEnabled()||graph.isEditing?.()||!target||!data||event.defaultPrevented||!shim&&!clipboardTarget&&!graph.container.contains(target)||!shim&&!clipboardTarget&&target.closest('input,textarea,select,button,[contenteditable]:not([contenteditable="false"]),.mxCellEditor'))return
    const types=Array.from(data.types,kind=>kind.toLowerCase())
    if(data.files.length||!types.includes('text/plain')||types.some(kind=>kind!=='text/plain'))return
    const text=data.getData('text/plain')
    // Native draw.io XML belongs to the editor's own clipboard handler.
    if(/^\s*<(?:\?xml\b|mxfile\b|mxGraphModel\b|mxCell\b|UserObject\b)/i.test(text))return
    const cells=Object.values(graph.getModel().cells),title=cells.find(cell=>attr(cell,'fmRole')==='title'&&!!attr(cell,'fmDocumentId'))
    if(!title||attr(title,'fmKind')!=='mindmap')return
    const selected=graph.getSelectionCells();if(selected.length!==1)return
    let anchor:NativeCell|undefined=selected[0];while(anchor&&!isMainNode(anchor))anchor=anchor.parent
    if(!anchor||attr(anchor,'fmKind')!=='topic')return
    try{
      const topics=parseIndentedTopics(text);if(!topics)return
      event.preventDefault();event.stopImmediatePropagation()
      this.pasteTopics(topics,graph,anchor,cells,title)
    }catch(error){event.preventDefault();event.stopImmediatePropagation();if(error instanceof Error)this.onError(error)}
  }
  keydown=(event:KeyboardEvent)=>{
    const graph=this.graph,target=event.target as Element|null
    const typingShim=target?.classList?.contains('mxTypingShim')
    if(!graph?.container?.isConnected||!target||!typingShim&&!graph.container.contains(target)||event.defaultPrevented||event.isComposing||event.keyCode===229||event.repeat||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||!typingShim&&target.closest('input,textarea,select,button,[contenteditable="true"],.mxCellEditor'))return
    const title=Object.values(graph.getModel().cells).find(cell=>attr(cell,'fmRole')==='title'&&!!attr(cell,'fmDocumentId'))
    if(attr(title,'fmKind')!=='mindmap'||event.key!=='Tab'&&event.key!=='Enter')return
    try{this.insert(event.key==='Tab'?'child':'sibling');event.preventDefault();event.stopImmediatePropagation()}catch(error){if(error instanceof Error)this.onError(error)}
  }
}

function installParentFocusGuard(runtime:NativeWindow){
  const prototype=runtime.EditorUi?.prototype
  if(!prototype?.showTypingShim||prototype.flyMindParentFocusGuard)return
  const show=prototype.showTypingShim
  prototype.showTypingShim=function(this:unknown){
    try{
      const top=runtime.top,active=top?.document.activeElement
      if(top&&active&&active!==top.document.body&&active!==runtime.frameElement)return
    }catch{}
    show.call(this)
  }
  prototype.flyMindParentFocusGuard=true
}

export function installTopicEditing(window:Window|null|undefined,onError:(error:Error)=>void,onSelection:(selection:TopicSelection)=>void=()=>{}){
  const runtime=window as NativeWindow|undefined,prototype=runtime?.Graph?.prototype
  if(!runtime||!prototype)return
  installParentFocusGuard(runtime)
  if(runtime.flyMindTopicEditor)return runtime.flyMindTopicEditor
  const editor=new TopicEditor(runtime,onError,onSelection),select=prototype.selectCellForEvent,init=prototype.init
  prototype.init=function(container){init.call(this,container);editor.setGraph(this)}
  prototype.selectCellForEvent=function(cell,event){editor.setGraph(this);return select.call(this,cell,event)}
  runtime.document.addEventListener('keydown',editor.keydown,true)
  runtime.document.addEventListener('paste',editor.paste,true)
  runtime.flyMindTopicEditor=editor
  return editor
}
