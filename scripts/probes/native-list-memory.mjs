// Separate invocations; synthetic native canvas projects only. No browser or user data.
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {createNativeCanvasProject} from '../../src/drawing/engine/native-canvas.ts'
import {NativeDiagramService} from '../../server/application/native-diagrams.ts'

const mode=process.argv[2]
if(!['previous','bounded'].includes(mode))throw Error('expected previous or bounded')
const cells=Array.from({length:600},(_,i)=>`<mxCell id="n${i}" value="节点${i}" vertex="1" parent="1"><mxGeometry x="${i}" y="0" width="100" height="50" as="geometry"/></mxCell>`).join('')
const xml=`<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel></diagram></mxfile>`
const template=await createNativeCanvasProject(xml,{id:'diagram-0',title:'合成样本',createdAt:1,updatedAt:2})
const records=Array.from({length:12},(_,i)=>({format:3,document:{...template,id:`diagram-${i}`,rendering:{engine:{...template.rendering.engine,xml:Buffer.from(xml).toString()}}},revision:1,savedAt:2,createdAt:1,workspaceGroupId:null}))
const service=Object.create(NativeDiagramService.prototype)
service.available=()=>{}
service.store={listStored:async()=>records}
const before=process.resourceUsage().maxRSS,start=performance.now()
const result=mode==='bounded'?await service.listRecords():await Promise.all(records.map(record=>service.synchronizedRecord(record)))
console.log(JSON.stringify({mode,records:result.length,cellsPerDiagram:600,xmlBytes:Buffer.byteLength(xml),elapsedMs:performance.now()-start,peakBeforeKiB:before,peakKiB:process.resourceUsage().maxRSS,sha256:createHash('sha256').update(JSON.stringify(result)).digest('hex'),forcedGC:false}))
