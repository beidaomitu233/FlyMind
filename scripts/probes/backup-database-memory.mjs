// Isolated in-memory fixture; no user database, browser, forced GC or network.
import Database from 'better-sqlite3'
import {performance} from 'node:perf_hooks'
import {databaseState,canonicalHash} from '../../server/backups/workspace.ts'
import {canonicalContentJson} from '../../src/drawing/engine/content-hash.ts'

const mode=process.argv[2]
if(!['previous','streamed'].includes(mode))throw Error('expected previous or streamed')
const db=new Database(':memory:')
try{
 const count=8,rows=256,payload='文x'.repeat(4096)
 for(let t=0;t<count;t++){
  db.exec(`CREATE TABLE fixture_${t} (id INTEGER, content TEXT)`)
  const insert=db.prepare(`INSERT INTO fixture_${t} VALUES (?, ?)`)
  db.transaction(()=>{for(let i=0;i<rows;i++)insert.run(i,payload+i)})()
 }
 const before=process.resourceUsage().maxRSS,start=performance.now()
 let result
 if(mode==='streamed')result=databaseState(db)
 else{
  const tables=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
  const records=tables.map(t=>({name:t.name,sql:t.sql,rows:db.prepare('SELECT * FROM "'+t.name.replaceAll('"','""')+'"').all().map(row=>canonicalContentJson(row)).sort()}))
  const schema=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all()
  result={stateHash:canonicalHash({schema,records}),counts:Object.fromEntries(records.map(t=>[t.name,t.rows.length]))}
 }
 console.log(JSON.stringify({mode,tables:count,rowsPerTable:rows,payloadCharacters:payload.length,elapsedMs:performance.now()-start,peakBeforeKiB:before,peakKiB:process.resourceUsage().maxRSS,stateHash:result.stateHash,counts:result.counts,forcedGC:false}))
}finally{db.close()}
