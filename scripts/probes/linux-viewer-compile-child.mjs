// Private worker for linux-viewer-static.mjs. Produces only a fixed synthetic
// drawing's XML over IPC; it does not load a workspace or write any files.
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

const [compiledArgument,resourcesArgument,sample='product-small',...extra]=process.argv.slice(2)
const manual=sample==='sample-manual-flowchart',fixedKinds=['flowchart','swimlane','mindmap','architecture','dataflow'],fixedKind=manual?'flowchart':sample.startsWith('sample-')?sample.slice(7):undefined
if(process.platform!=='linux'||process.getuid()===0||process.env.FLYMIND_DIAG_DEDICATED!=='1'||typeof process.send!=='function'||!compiledArgument||!resourcesArgument||!(['product-small','product-technical'].includes(sample)||fixedKinds.includes(fixedKind))||extra.length)throw Error('private Linux diagnostic IPC worker only')
const compiled=resolve(compiledArgument)
process.env.FLYMIND_RESOURCES_DIR=resolve(resourcesArgument)
const moduleAt=p=>import(pathToFileURL(join(compiled,'lib',p)).href)
let reply
try{
 const [{compileDrawio,projectDrawio,drawioRenderSignature},{createDrawingProject},{technicalReferenceContent}]=await Promise.all([moduleAt('src/drawing/engine/drawio/index.js'),moduleAt('src/drawing/engine/project.js'),moduleAt('src/drawing/core/technical-sample.js')])
 // Keep this content exactly aligned with small in renderer-memory.mjs.
 const small={schemaVersion:1,id:'memory-small',kind:'flowchart',title:'内存隔离核验',nodes:[{id:'a',kind:'task',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}
 let content
 if(fixedKind){const [{sampleFor},{extractContent}]=await Promise.all([moduleAt('src/drawing/core/samples.js'),moduleAt('src/drawing/core/layers.js')]);content=extractContent(sampleFor(fixedKind))}
 else content=sample==='product-small'?small:technicalReferenceContent('memory-technical')
 let engine=await compileDrawio(content),manualEvidence
 if(manual){
  const [{parseNative,attr,children,element,serialize},{geometry,box,setBox,setStyle},{assertNativeResourceSafety}]=await Promise.all([moduleAt('src/drawing/engine/drawio/xml.js'),moduleAt('src/drawing/engine/drawio/state.js'),moduleAt('src/drawing/engine/native-canvas.js')])
  const baseline=engine.xml,native=parseNative(baseline),find=(type,id)=>{const matches=[...native.cells.values()].filter(entry=>attr(entry.object,'fmType')===type&&(attr(entry.object,'fmRole')??'main')==='main'&&attr(entry.object,'fmId')===id);if(matches.length!==1)throw Error('manual fixture binding not unique');return matches[0]}
  const node=find('node','f2'),edge=find('edge','fe0'),noteId='manual-probe-text';if(native.cells.has(noteId))throw Error('manual fixture ID already exists')
  const metadata=entry=>{const values=[];for(let i=0;i<entry.object.attributes.length;i++){const item=entry.object.attributes.item(i);values.push([item.name,item.value])}return values.sort(([a],[b])=>a<b?-1:a>b?1:0)}
  const beforeMetadata=[...native.cells.values()].map(entry=>[entry.id,metadata(entry)]),beforeBox=box(node),beforeStyle=attr(node.cell,'style')??''
  if(!Object.values(beforeBox).every(Number.isFinite))throw Error('manual fixture node geometry invalid')
  setBox(node,{x:beforeBox.x+17,y:beforeBox.y+13,width:beforeBox.width+36,height:beforeBox.height+18})
  setStyle(node,{fillColor:'#f4e3bd',strokeColor:'#5b3b17',strokeWidth:3})
  const edgeGeometry=geometry(edge),beforePoints=children(edgeGeometry,'Array').filter(item=>attr(item,'as')==='points').map(serialize);for(const old of children(edgeGeometry,'Array').filter(item=>attr(item,'as')==='points'))edgeGeometry.removeChild(old)
  const points=element(native.document,'Array',{as:'points'});points.appendChild(element(native.document,'mxPoint',{x:140,y:310}));points.appendChild(element(native.document,'mxPoint',{x:360,y:310}));edgeGeometry.appendChild(points)
  const note=element(native.document,'mxCell',{id:noteId,value:'离线手工标注',vertex:1,parent:'1',style:'text;html=0;fontFamily=Noto Sans CJK SC;fontSize=14;whiteSpace=wrap;align=left;verticalAlign=middle;'});note.appendChild(element(native.document,'mxGeometry',{x:420,y:80,width:150,height:34,as:'geometry'}));native.root.appendChild(note)
  const edited=serialize(native.document),parsed=parseNative(edited);assertNativeResourceSafety(edited)
  const previous=await projectDrawio(baseline),current=await projectDrawio(edited),beforeSignature=drawioRenderSignature(baseline),afterSignature=drawioRenderSignature(edited),hash=value=>createHash('sha256').update(value).digest('hex')
  if(previous.contentHash!==engine.contentHash||current.contentHash!==engine.contentHash||beforeSignature===afterSignature||beforeStyle===(attr(parsed.cells.get(node.id).cell,'style')??'')||JSON.stringify(beforeBox)===JSON.stringify(box(parsed.cells.get(node.id))))throw Error('manual fixture failed content or edit validation')
  for(const [id,original] of beforeMetadata){const entry=parsed.cells.get(id);if(!entry||JSON.stringify(metadata(entry))!==JSON.stringify(original))throw Error('manual fixture changed business metadata')}
  const savedNote=parsed.cells.get(noteId),savedPoints=children(geometry(parsed.cells.get(edge.id)),'Array').filter(item=>attr(item,'as')==='points')
  if(!savedNote||attr(savedNote.cell,'parent')!=='1'||attr(savedNote.object,'fmType')!==undefined||savedPoints.length!==1||children(savedPoints[0],'mxPoint').length!==2||JSON.stringify(beforePoints)===JSON.stringify(savedPoints.map(serialize)))throw Error('manual fixture missing text or modified waypoints')
  manualEvidence={baselineXMLSHA256:hash(baseline),editedXMLSHA256:hash(edited),baselineSignatureSHA256:hash(beforeSignature),editedSignatureSHA256:hash(afterSignature),signatureChanged:true,businessHashUnchanged:true,metadataUnchanged:true,nodeGeometryChanged:true,nodeStyleChanged:true,edgeWaypointsChanged:true,freeTextAdded:true,nodeId:node.id,edgeId:edge.id,noteId}
  engine={...engine,xml:edited}
 }
 const project=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const xml=project?.rendering?.engine?.xml
 if(typeof xml!=='string'||Buffer.byteLength(xml)>5*1024*1024)throw Error('invalid generated XML')
 reply=JSON.stringify({ok:true,xml,contentHash:project.rendering.engine.contentHash,...(process.env.FLYMIND_VIEWER_RESTORE_CHECK==='1'?{project}:{}),...(manualEvidence?{manualEvidence}:{})})
 if(Buffer.byteLength(reply)>8*1024*1024)throw Error('compile reply exceeds IPC budget')
}catch(error){reply=JSON.stringify({ok:false,error:String(error?.message??error).slice(0,500)})}
await new Promise((yes,no)=>process.send(reply,error=>error?no(error):yes()))
process.disconnect()
