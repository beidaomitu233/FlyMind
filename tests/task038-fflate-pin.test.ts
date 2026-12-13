import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'))

test('fflate stays at or above the ZIP64 DoS fix without floating forward unexpectedly',()=>{
 const pkg=json('package.json'),lock=json('package-lock.json'),dependency=pkg.dependencies?.fflate
 assert.equal(dependency,'0.8.3','fflate 0.8.2 is affected by GHSA-px8p-9vwx-vf98; keep the reviewed fixed pin explicit')
 assert.equal(lock.packages?.['']?.dependencies?.fflate,'0.8.3')
 assert.equal(lock.packages?.['node_modules/fflate']?.version,'0.8.3')
})
