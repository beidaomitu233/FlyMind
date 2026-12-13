// Fixed synthetic input through the real AI creation service and heavy-work
// compiler, with an in-memory store substitute. No user workspace or browser.
import {createHash} from 'node:crypto'
import {technicalReferenceContent} from '../../src/drawing/core/technical-sample.ts'
import {nativeContentSchema} from '../../server/mcp-native/contracts.ts'
import {NativeDiagramService} from '../../server/application/native-diagrams.ts'

const content=nativeContentSchema.parse(technicalReferenceContent('memory-technical'))
let created=0
const store={id(value){if(value!=='memory-technical')throw Error('FIXTURE_ID')},groupName(value){if(value!=='隔离技术图')throw Error('FIXTURE_GROUP')},async replayNative(){return undefined},async createNative(project){created++;return {document:project}}}
const service=Object.assign(Object.create(NativeDiagramService.prototype),{enabled:true,store})
try{
 const record=await service.createAI({content,taskName:'隔离技术图',requestId:'technical-preflight'})
 const xml=record?.document?.rendering?.engine?.xml
 if(created!==1||typeof xml!=='string')throw Error('PREFLIGHT_INVALID')
 console.log(JSON.stringify({ok:true,xmlBytes:Buffer.byteLength(xml),xmlSHA256:createHash('sha256').update(xml).digest('hex'),kind:content.kind,nodes:content.nodes.length,edges:content.edges.length,groups:content.groups.length,note:'real createAI validation and heavy-work compile; in-memory store, no HTTP/SQLite'}))
}catch(error){console.log(JSON.stringify({ok:false,code:typeof error?.code==='string'?error.code:'PREFLIGHT_FAILED'}));process.exitCode=1}
