// Two separately invoked processes use the same synthetic, in-memory workspace.
// No user data, browser, network or forced GC. Peak includes fixture creation.
import Database from 'better-sqlite3'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {diagramMetadata,decodeDiagramRow} from '../../server/document-record.ts'
import {readDiagramMetadata,readStoredDiagrams,readTrashRows} from '../../server/store.ts'

const mode=process.argv[2]
if(!['previous','streamed','stored-previous','stored-streamed','trash-previous','trash-streamed'].includes(mode))throw Error('invalid mode')
const db=new Database(':memory:')
try{
 db.exec('CREATE TABLE diagrams(id TEXT,document TEXT,revision INTEGER,saved_at INTEGER,created_at INTEGER,workspace_group_id TEXT,deleted_at INTEGER)')
 const insert=db.prepare('INSERT INTO diagrams VALUES(?,?,?,?,?,?,?)'),padding='x'.repeat(512*1024)
 const trash=mode.startsWith('trash-')
 db.transaction(()=>{for(let i=0;i<80;i++){const id='canvas-'+i,createdAt=i+1,document=JSON.stringify({schemaVersion:3,mode:'canvas-only',id,title:'图形 '+id,createdAt,updatedAt:createdAt+1,rendering:{engine:{xml:padding,xmlHash:'hash'}}});insert.run(id,document,1,createdAt+1,createdAt,null,trash?createdAt+2:null)}})()
 const before=process.resourceUsage().maxRSS,start=performance.now()
 const stored=mode.startsWith('stored-'),streamed=mode.endsWith('streamed')
 const trashMap=row=>{const raw=JSON.parse(row.document),content=raw.content||raw;return {id:row.id,title:content.title,...(raw.mode==='canvas-only'?{mode:'canvas-only'}:{kind:content.kind}),revision:row.revision,deletedAt:row.deleted_at,createdAt:row.created_at,workspaceGroupId:row.workspace_group_id}}
 const records=streamed?(trash?readTrashRows(db):stored?readStoredDiagrams(db):readDiagramMetadata(db)):db.prepare(trash?'SELECT * FROM diagrams WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC,id':'SELECT * FROM diagrams WHERE deleted_at IS NULL ORDER BY created_at DESC,id').all().map(trash?trashMap:stored?decodeDiagramRow:diagramMetadata)
 const hash=createHash('sha256');for(const record of records)hash.update(JSON.stringify(record)).update('\0')
 console.log(JSON.stringify({mode,records:records.length,xmlBytesPerRecord:padding.length,elapsedMs:performance.now()-start,peakBeforeKiB:before,peakKiB:process.resourceUsage().maxRSS,sha256:hash.digest('hex'),forcedGC:false}))
}finally{db.close()}
