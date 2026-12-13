// Real watchdog CLI argument parsing, without acknowledging isolation and
// therefore without permitting its preflight to launch a child process.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

test('fixed editor launcher and watchdog agree on the complex sample token',async()=>{
 const runner=await readFile(new URL('../scripts/probes/run-viewer-export-tracked.ps1',import.meta.url),'utf8')
 const probe=await readFile(new URL('../scripts/probes/linux-cdp-editor.mjs',import.meta.url),'utf8')
 assert.match(runner,/\$sample\s*=\s*if\s*\(\$CdpEditor\s+-and\s+\$Technical\)\s*\{\s*'complex'\s*\}\s*else\s*\{\s*'small'\s*\}/)
 assert.match(probe,/\['small','complex'\]\.includes\(sample\)/)
 assert.match(probe,/technical=sample==='complex'/)
 const watchdog=fileURLToPath(new URL('../scripts/probes/linux-render-watchdog.py',import.meta.url)),env={...process.env}
 delete env.FLYMIND_DIAG_DEDICATED;env.FLYMIND_DIAG_WATERMARK_MIB='560'
 for(const sample of ['small','complex','technical']){
  const result=spawnSync('python',[watchdog,'/node','/probe',sample,'/work','/work/resources'],{env,encoding:'utf8',timeout:10000})
  assert.equal(result.status,1);assert.equal(result.error,undefined)
  const parsed=JSON.parse(result.stdout.trim());assert.equal(parsed.kind,'fatal');assert.equal(parsed.cleanupVerified,false)
  if(sample==='technical')assert.match(parsed.error,/usage:/)
  else{assert.doesNotMatch(parsed.error,/usage:/);assert.match(parsed.error,/non-root Linux PID 1 supervisor|dedicated Docker container acknowledgement missing/)}
 }
})
