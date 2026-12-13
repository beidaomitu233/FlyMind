import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'))

test('better-sqlite3 stays exactly pinned in the package manifest and lockfile',()=>{
 const pkg=json('package.json'),lock=json('package-lock.json'),dependency=pkg.dependencies?.['better-sqlite3']
 assert.equal(dependency,'12.9.0','Node 20 Windows installs must not drift to a release without ABI v115 prebuilds')
 assert.doesNotMatch(dependency,/^[\^~]/,'the native dependency must not use a floating semver range')
 assert.equal(lock.packages?.['']?.dependencies?.['better-sqlite3'],'12.9.0')
 assert.equal(lock.packages?.['node_modules/better-sqlite3']?.version,'12.9.0')
})
