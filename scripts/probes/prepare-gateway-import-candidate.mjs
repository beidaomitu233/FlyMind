// Prepare a disposable package-shaped overlay for the cold import probe.
// This is not a build or deployable artifact; it never modifies lib/.
import ts from 'typescript'
import {mkdir,readFile,writeFile,copyFile,cp,lstat} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {resolve,dirname,join} from 'node:path'
import {createHash} from 'node:crypto'

const root=resolve('.'),destination=resolve('output/u40-memory/gateway-import-candidate')
const expected={
 'lib/server/drawing-guide.js':'dd07d8da84f7f174154ca3db1f4b2e87543d8a2ff6d7620cecc388e83609801b',
 'lib/server/mcp-native/server.js':'d31f63b877ff56aa8275d4a314d31bd7c3a636bea71c1993f4cbb4f0573bee54',
 'lib/server/exports/types.js':'ea8363afcd8bda418f0736f95902b7bd7263c79929e5fc5daef855b5b184c027',
}
const hash=value=>createHash('sha256').update(value).digest('hex')
for(const [file,sha] of Object.entries(expected))if(hash(await readFile(resolve(root,file)))!==sha)throw Error('BASELINE_CHANGED')
// Fail if an earlier run exists. Never clean up or overwrite a previous run.
await mkdir(destination)
const out=join(destination,'application');await mkdir(out)
await cp(join(root,'lib'),join(out,'lib'),{recursive:true,errorOnExist:true,force:false,filter:async path=>{if((await lstat(path)).isSymbolicLink())throw Error('SYMLINK_IN_COMPILED_TREE');return true}})
for(const file of ['package.json','server/start.mjs','docs/AI_DRAWING_GUIDE.md','docs/DRAWING_STANDARD.md']){
 const source=join(root,file),target=join(out,file)
 if(!(await lstat(source)).isFile()||(await lstat(source)).isSymbolicLink())throw Error('INVALID_INPUT')
 await mkdir(dirname(target),{recursive:true});await copyFile(source,target,1)
}
function specifier(value,file){
 if(!value.startsWith('.'))return value
 const target=resolve(dirname(file),value)
 if(value.endsWith('.ts'))return value.slice(0,-3)+'.js'
 if(existsSync(target+'.ts'))return value+'.js'
 if(existsSync(join(target,'index.ts')))return value.replace(/\/$/,'')+'/index.js'
 return value
}
function transformer(file){return context=>source=>{
 const visit=node=>{
  if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier))return ts.factory.updateImportDeclaration(node,node.modifiers,node.importClause,ts.factory.createStringLiteral(specifier(node.moduleSpecifier.text,file)),node.attributes)
  if(ts.isExportDeclaration(node)&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))return ts.factory.updateExportDeclaration(node,node.modifiers,node.isTypeOnly,node.exportClause,ts.factory.createStringLiteral(specifier(node.moduleSpecifier.text,file)),node.attributes)
  if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&node.arguments.length&&ts.isStringLiteral(node.arguments[0]))return ts.factory.updateCallExpression(node,node.expression,node.typeArguments,[ts.factory.createStringLiteral(specifier(node.arguments[0].text,file)),...node.arguments.slice(1)])
  return ts.visitEachChild(node,visit,context)
 };return ts.visitNode(source,visit)
}}
const sources=['server/drawing-guide.ts','server/exports/formats.ts','server/exports/types.ts','server/mcp-native/server.ts'],digests={}
for(const file of sources){
 const full=join(root,file),text=await readFile(full,'utf8')
 const result=ts.transpileModule(text,{fileName:full,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,verbatimModuleSyntax:false},transformers:{after:[transformer(full)]}})
 const target=join(out,'lib',file.replace(/\.ts$/,'.js'))
 // Copied baseline files are exclusively ours in the new overlay.
 await writeFile(target,result.outputText,{flag:file.endsWith('/formats.ts')?'wx':'w'})
 digests[file]={source:hash(text),output:hash(result.outputText)}
}
console.log(JSON.stringify({destination:'output/u40-memory/gateway-import-candidate/application',baseline:expected,digests,note:'probe-only partial transpilation; not a full build or deployment'}))
