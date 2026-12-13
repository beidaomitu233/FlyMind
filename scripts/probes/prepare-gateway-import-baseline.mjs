// Reconstruct the measured historical baseline from the retained candidate overlay.
// No current lib/, user data, pre-existing snapshots or logs are modified.
import {copyFile,lstat,mkdir,readdir,readFile,writeFile} from 'node:fs/promises'
import {constants} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve,join} from 'node:path'
const source=resolve('output/u40-memory/gateway-import-candidate/application/lib')
const targetRoot=resolve('output/u40-memory/gateway-import-baseline-r2')
const target=join(targetRoot,'application/lib')
const hash=value=>createHash('sha256').update(value).digest('hex')
const changed={
 'server/drawing-guide.js':{from:'import { PACKAGE_ROOT as PROJECT_ROOT } from "./package-paths.js";',to:'import { PROJECT_ROOT } from "./store.js";',candidate:'67e7d13371b7de4a68d671f9c8d7fb26ab7fc1628adf9a4e34bcc0d911490a51',baseline:'dd07d8da84f7f174154ca3db1f4b2e87543d8a2ff6d7620cecc388e83609801b'},
 'server/mcp-native/server.js':{from:'import { EXPORT_FORMATS } from "../exports/formats.js";',to:'import { EXPORT_FORMATS } from "../exports/types.js";',candidate:'ad7cdc27eee9d3671f90609408db62bbd8dbbfcce8cbd4f191475a4e903f9a3a',baseline:'d31f63b877ff56aa8275d4a314d31bd7c3a636bea71c1993f4cbb4f0573bee54'},
 'server/exports/types.js':{from:'import { EXPORT_FORMATS } from "./formats.js";\nexport { EXPORT_FORMATS } from "./formats.js";',to:"export const EXPORT_FORMATS = ['png', 'svg', 'drawio', 'json', 'project.json'];",candidate:'85bb48dbb83d86c95edaec70f1a002b95b24314a4751e4225e53da071002f529',baseline:'ea8363afcd8bda418f0736f95902b7bd7263c79929e5fc5daef855b5b184c027'},
}
const originals=new Map()
for(const [name,spec] of Object.entries(changed)){
 const text=await readFile(join(source,name),'utf8')
 if(hash(text)!==spec.candidate||text.split(spec.from).length!==2)throw Error('CANDIDATE_OR_ANCHOR_MISMATCH')
 const restored=text.replace(spec.from,spec.to)
 if(hash(restored)!==spec.baseline)throw Error('RECONSTRUCTED_BASELINE_SHA_MISMATCH')
 originals.set(name,restored)
}
const formats='server/exports/formats.js'
if(hash(await readFile(join(source,formats)))!=='d9eb0d71bf22f5f2ea6e0463a76806ef907071583ed86e6d491e542596d530a8')throw Error('CANDIDATE_FORMATS_SHA_MISMATCH')
// Exclusive creation: a previous run is never overwritten or removed.
await mkdir(targetRoot);await mkdir(join(targetRoot,'application'));await mkdir(target)
async function copyTree(part=''){
 const root=join(source,part)
 for(const entry of await readdir(root,{withFileTypes:true})){
  const name=part?part+'/'+entry.name:entry.name,from=join(source,name),to=join(target,name)
  const info=await lstat(from)
  if(info.isSymbolicLink())throw Error('COMPILED_LINK_REJECTED')
  if(info.isDirectory()){await mkdir(to);await copyTree(name)}
  else if(info.isFile()){if(name!==formats&&!originals.has(name))await copyFile(from,to,constants.COPYFILE_EXCL)}
  else throw Error('COMPILED_NONFILE_REJECTED')
 }
}
await copyTree()
for(const [name,text] of originals)await writeFile(join(target,name),text,{flag:'wx'})
console.log(JSON.stringify({baseline:'output/u40-memory/gateway-import-baseline-r2/application/lib',candidate:'output/u40-memory/gateway-import-candidate/application/lib',sha256:Object.fromEntries(Object.entries(changed).map(([name,spec])=>[name,spec.baseline])),note:'historical reconstructed snapshot; not the rebuilt lib or a deployable build'}))
