import {DrawioHostProtocolError} from './controller'
import {DRAWIO_ADAPTER_VERSION} from '../constants'

export type InsertTopicMode='child'|'sibling'|'next'
type Geometry={x:number;y:number;width:number;height:number;clone():Geometry}
type NativeCell={id:string;value?:Element;parent?:NativeCell;geometry?:Geometry;style?:string;vertex?:boolean}
type NativeModel={cells:Record<string,NativeCell>;beginUpdate():void;endUpdate():void;setGeometry(cell:NativeCell,geometry:Geometry):void}
type NativeGraph={container:HTMLElement;init(container:HTMLElement):void;isEnabled():boolean;getModel():NativeModel;getSelectionModel():{addListener(name:string,listener:()=>void):void};getSelectionCells():NativeCell[];setSelectionCell(cell:NativeCell):void;startEditingAtCell(cell:NativeCell):void;scrollCellToVisible(cell:NativeCell):void;insertVertex(parent:NativeCell,id:null,value:Element,x:number,y:number,width:number,height:number,style:string):NativeCell;insertEdge(parent:NativeCell,id:null,value:Element,source:NativeCell,target:NativeCell,style:string):NativeCell;selectCellForEvent(cell:NativeCell,event:Event):void}
type NativeWindow=Window&{Graph?:{prototype:NativeGraph};flyMindTopicEditor?:TopicEditor}
export type TopicSelection={cellId:string;businessId?:string;type?:string}[]
const attr=(cell:NativeCell|undefined,name:string)=>cell?.value?.getAttribute?.(name)??null
const isMainNode=(cell:NativeCell|undefined)=>attr(cell,'fmType')==='node'&&(attr(cell,'fmRole')??'main')==='main'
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
  selectNode(id:string){const graph=this.graph;if(!graph?.container?.isConnected)throw new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪');const node=Object.values(graph.getModel().cells).find(cell=>isMainNode(cell)&&attr(cell,'fmId')===id);if(!node)throw new DrawioHostProtocolError('NODE_NOT_FOUND','找不到该节点');graph.setSelectionCell(node);graph.scrollCellToVisible(node);graph.container.focus()}
  insert(mode:InsertTopicMode){
    const graph=this.graph
    if(!graph?.container?.isConnected)throw new DrawioHostProtocolError('SELECT_ONE_NODE','请先选择一个主题或步骤')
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
    }finally{model.endUpdate()}
    graph.setSelectionCell(created[0]);graph.scrollCellToVisible(created[0]);graph.container.focus()
  }
  paste=(event:ClipboardEvent)=>{
    const graph=this.graph,target=event.target as Element|null,data=event.clipboardData
    const shim=target?.classList?.contains('mxTypingShim')
    if(!graph?.container?.isConnected||!graph.isEnabled()||!target||!data||event.defaultPrevented||!shim&&!graph.container.contains(target)||!shim&&target.closest('input,textarea,select,button,[contenteditable]:not([contenteditable="false"]),.mxCellEditor'))return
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

export function installTopicEditing(window:Window|null|undefined,onError:(error:Error)=>void,onSelection:(selection:TopicSelection)=>void=()=>{}){
  const runtime=window as NativeWindow|undefined,prototype=runtime?.Graph?.prototype
  if(!runtime||!prototype)return
  if(runtime.flyMindTopicEditor)return runtime.flyMindTopicEditor
  const editor=new TopicEditor(runtime,onError,onSelection),select=prototype.selectCellForEvent,init=prototype.init
  prototype.init=function(container){init.call(this,container);editor.setGraph(this)}
  prototype.selectCellForEvent=function(cell,event){editor.setGraph(this);return select.call(this,cell,event)}
  runtime.document.addEventListener('keydown',editor.keydown,true)
  runtime.document.addEventListener('paste',editor.paste,true)
  runtime.flyMindTopicEditor=editor
  return editor
}
