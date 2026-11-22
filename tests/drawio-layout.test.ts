import{test}from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{compileDrawio,configureDrawio,projectDrawio,normalizeDrawioEdits}from'../src/drawing/engine/drawio';import{createDrawingProject}from'../src/drawing/engine/project';import{parseNative,serialize,attr,children}from'../src/drawing/engine/drawio/xml';import{mainEntry,setStyle,box,setBox,styleValue,cellSignature,appendObject}from'../src/drawing/engine/drawio/state';import{absoluteRouteBox}from'../src/drawing/engine/drawio/routing';import type{DiagramContent}from'../src/drawing/core/model';
function checkRoutes(xml:string){const n=parseNative(xml);for(const e of n.cells.values()){if(attr(e.cell,'edge')!=='1'||!['edge','decoration'].includes(attr(e.object,'fmType')??''))continue;assert.equal(styleValue(e,'edgeStyle'),'orthogonalEdgeStyle');assert.equal(styleValue(e,'curved'),'0');assert.equal(styleValue(e,'bezier'),'0');const s=n.cells.get(attr(e.cell,'source')!)!,t=n.cells.get(attr(e.cell,'target')!)!;if(s.id===t.id)continue;const sb=absoluteRouteBox(n,s),tb=absoluteRouteBox(n,t),parent=n.cells.get(attr(e.cell,'parent')!),origin=parent&&children(parent.cell,'mxGeometry').length?absoluteRouteBox(n,parent):{x:0,y:0},g=children(e.cell,'mxGeometry')[0],arr=children(g,'Array').find(a=>attr(a,'as')==='points');const pts=[{x:sb.x+Number(styleValue(e,'exitX'))*sb.w,y:sb.y+Number(styleValue(e,'exitY'))*sb.h},...(arr?children(arr,'mxPoint').map(p=>({x:origin.x+Number(attr(p,'x')),y:origin.y+Number(attr(p,'y'))})):[]),{x:tb.x+Number(styleValue(e,'entryX'))*tb.w,y:tb.y+Number(styleValue(e,'entryY'))*tb.h}];for(let i=1;i<pts.length;i++)assert.ok(Math.abs(pts[i-1].x-pts[i].x)<1e-7||Math.abs(pts[i-1].y-pts[i].y)<1e-7,`${e.id}: ${JSON.stringify(pts)}`)}}
for(const kind of ['swimlane','flowchart','architecture','mindmap','dataflow'])test(`${kind}: explicit horizontal/vertical relayout preserves semantic fields and manual paint/size, reroutes native orthogonal`,async()=>{const content=JSON.parse(await readFile(`tests/fixtures/drawio-baseline/${kind}.content.json`,'utf8'))as DiagramContent;let p=await createDrawingProject(content,await compileDrawio(content),{createdAt:1,updatedAt:1});const n=parseNative(p.rendering.engine.xml),anchor=mainEntry(n,'node',content.nodes.find(n=>n.kind!=='note')!.id);setStyle(anchor,{fillColor:'#123456',strokeColor:'#654321',fontColor:'#334455'});setBox(anchor,{x:box(anchor).x+400});const originalSize={width:box(anchor).width,height:box(anchor).height},originalStyle=attr(anchor.cell,'style');const decor=appendObject(n,'layout-untouched-decoration','人工装饰',{}, {vertex:1,parent:'1',style:'text;fontColor=#102030;'},{x:7,y:9,width:50,height:20}),decorationSignature=cellSignature(decor);p.rendering.engine.xml=serialize(n.document);for(const edge of n.cells.values())if(attr(edge.cell,'edge')==='1')setStyle(edge,{curved:1,bezier:1,exitDx:11,entryDy:17,strokeColor:'#917253'});p.rendering.engine.xml=serialize(n.document);const phaseSizes=[...n.cells.values()].filter(e=>attr(e.object,'fmType')==='phase'&&attr(e.object,'fmRole')==='main').map(e=>({id:attr(e.object,'fmId'),width:box(e).width,height:box(e).height}));const before=p.rendering.engine.xml;for(const orientation of ['horizontal','vertical']as const){const result=await configureDrawio(p,{orientation,relayout:true}),q=parseNative(result.engine.xml);if(orientation==='horizontal')assert.equal(p.rendering.engine.xml,before);assert.equal(result.engine.contentHash,p.rendering.engine.contentHash);assert.deepEqual((await projectDrawio(result.engine.xml)).content,content);assert.equal(attr(mainEntry(q,'node',content.nodes[0].id).cell,'style'),originalStyle);assert.deepEqual({width:box(mainEntry(q,'node',content.nodes[0].id)).width,height:box(mainEntry(q,'node',content.nodes[0].id)).height},originalSize);assert.equal(cellSignature(q.cells.get('layout-untouched-decoration')!),decorationSignature);checkRoutes(result.engine.xml);for(const edge of q.cells.values())if(attr(edge.cell,'edge')==='1'){assert.equal(styleValue(edge,'strokeColor'),'#917253');assert.equal(styleValue(edge,'exitDx'),undefined);assert.equal(styleValue(edge,'entryDy'),undefined)}if(kind==='mindmap')for(const e of q.cells.values())if(attr(e.object,'fmRole')==='parent-edge'){assert.equal(styleValue(e,orientation==='horizontal'?'exitX':'exitY'),'1');assert.equal(styleValue(e,orientation==='horizontal'?'entryX':'entryY'),'0')}p=await createDrawingProject(content,result.engine,{preferences:result.preferences,profile:result.profile,createdAt:1,updatedAt:2})}if(kind==='swimlane'){const after=parseNative(p.rendering.engine.xml);assert.deepEqual([...after.cells.values()].filter(e=>attr(e.object,'fmType')==='phase'&&attr(e.object,'fmRole')==='main').map(e=>({id:attr(e.object,'fmId'),width:box(e).width,height:box(e).height})),phaseSizes,'V→H→V must not inflate phase sizes')}const saved=p.rendering.engine.xml;assert.equal((await normalizeDrawioEdits(saved,p)).xml,saved)})
test('public layout API rejects unfinished settings and missing explicit reset, refuses native groups atomically',async()=>{const c={schemaVersion:1 as const,id:'layout-errors',kind:'flowchart'as const,title:'显式布局边界',nodes:[{id:'a',kind:'task'as const,label:'办理'}],edges:[],lanes:[],phases:[],groups:[]};const p=await createDrawingProject(c,await compileDrawio(c),{createdAt:1,updatedAt:1});await assert.rejects(()=>configureDrawio(p,{theme:'forest',relayout:true}),/UNSUPPORTED_RENDERING_OPTION/);await assert.rejects(()=>configureDrawio(p,{orientation:'horizontal'}),/RELAYOUT_REQUIRED/);const n=parseNative(p.rendering.engine.xml),e=mainEntry(n,'node','a');appendObject(n,'manual-group','',{}, {vertex:1,parent:'1',style:'group;'},{x:0,y:0,width:500,height:500});e.cell.setAttribute('parent','manual-group');p.rendering.engine.xml=serialize(n.document);const source=p.rendering.engine.xml;await assert.rejects(()=>configureDrawio(p,{relayout:true}),/GROUPED_RELAYOUT_UNSUPPORTED/);assert.equal(p.rendering.engine.xml,source)})
test('full swimlane layout reclaims migrated background space and preserves ordinary phase sizing',async()=>{
 const content:DiagramContent={schemaVersion:1,id:'phase-height',title:'交接',kind:'swimlane',lanes:[{id:'r',label:'负责人'}],phases:[{id:'p',label:'受理'}],groups:[],nodes:[{id:'step',label:'接收资料',kind:'task',laneId:'r',phaseId:'p'}],edges:[]}
 const project=await createDrawingProject(content,await compileDrawio(content))
 const xml=project.rendering.engine.xml
 for(const legacy of [false,true]){
  const source=parseNative(xml),phase=mainEntry(source,'phase','p'),originalHeight=box(phase).height
  setBox(phase,{height:originalHeight+640})
  if(legacy)appendObject(source,'old-lane','',{fmType:'decoration',fmRole:'legacy-lane-body'},{vertex:1,parent:'1',style:'rounded=0;'},{x:0,y:0,width:400,height:1200})
  const edited={...project,rendering:{...project.rendering,engine:{...project.rendering.engine,xml:serialize(source.document)}}}
  const result=await configureDrawio(edited,{relayout:true}),after=parseNative(result.engine.xml)
  assert.equal(box(mainEntry(after,'phase','p')).height,legacy?originalHeight:originalHeight+640)
  assert.deepEqual((await projectDrawio(result.engine.xml)).content,content)
 }
})

test('flowchart creation and relayout keep an editable diagram over a decoration canvas',async()=>{
 const content:DiagramContent={schemaVersion:1,id:'flowchart-canvas',title:'资料确认',kind:'flowchart',lanes:[],phases:[],groups:[],
  nodes:[{id:'start',label:'开始',kind:'start'},{id:'task',label:'核对资料',kind:'task'},{id:'end',label:'完成',kind:'end'}],
  edges:[{id:'accept',source:'start',target:'task',label:''},{id:'finish',source:'task',target:'end',label:'通过'}]}
 const project=await createDrawingProject(content,await compileDrawio(content))
 const relayout=await configureDrawio(project,{orientation:'horizontal',relayout:true})
 for(const {xml} of [project.rendering.engine,relayout.engine]){
  const n=parseNative(xml),cells=[...n.cells.values()]
  const frame=cells.find(e=>attr(e.object,'fmRole')==='flowchart-background')!
  const title=cells.find(e=>attr(e.object,'fmRole')==='title')!
  assert.equal(styleValue(frame,'fillColor'),'#f5f7fc')
  assert.equal(styleValue(title,'fontColor'),'#ffffff')
  for(const label of cells.filter(e=>attr(e.object,'fmRole')==='edge-label')){
   assert.equal(styleValue(label,'fillColor'),attr(label.object,'fmId')==='accept'?'none':'#f5f7fc')
  }
  assert.equal(children(n.root)[2],frame.object)
  const canvas=box(frame)
  for(const node of content.nodes){
   const e=mainEntry(n,'node',node.id),b=box(e)
   assert.equal(attr(e.cell,'parent'),'1')
   assert.ok(b.x>canvas.x&&b.y>canvas.y&&b.x+b.width<canvas.x+canvas.width&&b.y+b.height<canvas.y+canvas.height)
  }
  assert.deepEqual((await projectDrawio(xml)).content,content)
 }
})

test('swimlane title touches the table and its corner matches the role header',async()=>{
 const content:DiagramContent={schemaVersion:1,id:'swimlane-header',title:'网申模板复用',kind:'swimlane',lanes:[{id:'r',label:'网申人员'}],phases:[{id:'p',label:'受理'}],groups:[],nodes:[{id:'step',label:'核对模板',kind:'task',laneId:'r',phaseId:'p'}],edges:[]}
 const assertHeader=(xml:string,horizontal:boolean,expectedColor?:string)=>{
  const n=parseNative(xml)
  const decoration=(role:string)=>[...n.cells.values()].find(e=>attr(e.object,'fmRole')===role)!
  const title=box(decoration('title')),table=box(decoration('table')),corner=decoration('corner'),lane=mainEntry(n,'lane','r')
  const c=absoluteRouteBox(n,corner),r=absoluteRouteBox(n,lane)
  assert.equal(title.y+title.height,table.y)
  assert.equal(title.x,table.x)
  assert.equal(title.width,table.width)
  assert.equal(c.x,table.x)
  assert.equal(c.y,table.y)
  if(horizontal)assert.deepEqual([c.x,c.y+c.h,c.w],[r.x,r.y,r.w])
  else assert.deepEqual([c.x+c.w,c.y,c.h],[r.x,r.y,r.h])
  assert.equal(styleValue(corner,'shape'),'rectangle')
  assert.equal(styleValue(corner,'fillColor'),styleValue(lane,'fillColor'))
  assert.notEqual(styleValue(corner,'fillColor'),undefined)
  if(expectedColor)assert.equal(styleValue(corner,'fillColor'),expectedColor)
  return n
 }
 for(const orientation of ['vertical','horizontal'] as const){
  const preferences={orientation},engine=await compileDrawio(content,{preferences})
  const n=assertHeader(engine.xml,orientation==='horizontal')
  const corner=[...n.cells.values()].find(e=>attr(e.object,'fmRole')==='corner')!
  const table=[...n.cells.values()].find(e=>attr(e.object,'fmRole')==='table')!
  setBox(table,{y:box(table).y+24})
  setStyle(corner,{shape:undefined,fillColor:undefined})
  setStyle(mainEntry(n,'lane','r'),{fillColor:'#25488b'})
  const project=await createDrawingProject(content,{...engine,xml:serialize(n.document)},{preferences})
  const result=await configureDrawio(project,{relayout:true})
  assertHeader(result.engine.xml,orientation==='horizontal','#25488b')
  assert.deepEqual((await projectDrawio(result.engine.xml)).content,content)
 }
})
