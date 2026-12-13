// Assemble the GitHub download bundle from an already verified npm tarball.
import {readFile,writeFile,mkdir,copyFile,stat} from 'node:fs/promises'
import {dirname,resolve,join,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {zipSync,strToU8} from 'fflate'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const argument=name=>process.argv.find(a=>a.startsWith(name+'='))?.slice(name.length+1)
if(!argument('--tarball'))throw Error('Pass --tarball=<verified npm .tgz>')
const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8')),out=resolve(argument('--output')||join(root,'output/npm-release/github'))
const source=resolve(argument('--tarball')),tarName=basename(source),tag='mcp-v'+pkg.version,zipName=`FlyMind-MCP-${pkg.version}-Windows.zip`
if(tarName!==`${pkg.name.replace(/^@/,'').replace('/','-')}-${pkg.version}.tgz`)throw Error('TARBALL_IDENTITY_MISMATCH')
await mkdir(out,{recursive:true})
const tar=await readFile(source),hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const files={
 [tarName]:tar,
 'README.md':strToU8(`# FlyMind MCP ${pkg.version}

Windows 用户请打开 [安装与使用](docs/INSTALL_AND_USE.md)，用本目录的 ${tarName} 安装。需要 Node.js、npm、部署方提供的授权服务 HTTPS 根地址和绘图账号。首次准备资源需要联网。

登录本机工作台后可以手动画图，也可以[连接 Agent](docs/CODEX_SETUP.md)继续编辑同一张图。本机与云端分别保存图形。

支持流程图、泳道图、应用架构图、技术架构图、思维导图和数据流图。

[源码](https://github.com/beidaomitu233/FlyMind) · [MIT](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md)
`)
}
for(const file of ['docs/INSTALL_AND_USE.md','docs/CODEX_SETUP.md','LICENSE','THIRD_PARTY_NOTICES.md'])files[file]=await readFile(join(root,file))
files['SHA256SUMS.txt']=strToU8(`${hash(tar)}  ${tarName}\n`)
const zip=zipSync(files,{level:6})
await writeFile(join(out,zipName),zip)
if(source!==join(out,tarName))await copyFile(source,join(out,tarName))
await copyFile(join(root,'docs/INSTALL_AND_USE.md'),join(out,'INSTALL_AND_USE.md'))
const assets=[tarName,zipName,'INSTALL_AND_USE.md'],records=[]
for(const name of assets){const bytes=await readFile(join(out,name));records.push({name,bytes:bytes.length,sha256:hash(bytes)})}
await writeFile(join(out,'SHA256SUMS.txt'),records.map(r=>`${r.sha256}  ${r.name}`).join('\n')+'\n')
await writeFile(join(out,'artifacts.json'),JSON.stringify({version:pkg.version,tag,platform:'win32',assets:records},null,2))
console.log(JSON.stringify({version:pkg.version,tag,assets:records},null,2))
