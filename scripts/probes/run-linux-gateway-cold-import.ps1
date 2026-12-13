param(
 [Parameter(Mandatory=$true)][ValidateSet('baseline','candidate')][string]$Mode,
 [switch]$ValidateOnly
)
$ErrorActionPreference='Stop'
$base=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$baseline=Join-Path $base 'output/u40-memory/gateway-import-baseline-r2/application/lib'
$candidate=Join-Path $base 'output/u40-memory/gateway-import-candidate/application/lib'
$node=Join-Path $base 'output/u40-memory/linux-node-browser/node-v22.23.3-linux-x64/bin/node'
$modules=Join-Path $base 'output/u40-memory/browser-probe/release/application/node_modules'
$probe=Join-Path $base 'scripts/probes/linux-gateway-cold-import.mjs'
$package=Join-Path $base 'package.json'
$start=Join-Path $base 'server/start.mjs'
foreach($path in @($baseline,$candidate,$node,$modules,$probe,$package,$start)){
 $item=Get-Item -LiteralPath $path -Force
 if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'INPUT_SYMLINK_REJECTED'}
}
# Verify every unchanged compiled file matches the baseline; reject links and extras.
$changed=@('server/drawing-guide.js','server/mcp-native/server.js','server/exports/types.js')
function Collect-Files([string]$root){
 $result=@{}
 foreach($item in Get-ChildItem -LiteralPath $root -Force -Recurse){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'COMPILED_LINK_REJECTED'}
  if(!$item.PSIsContainer){$relative=$item.FullName.Substring($root.Length+1).Replace('\','/');$result[$relative]=$item.FullName}
 }
 return $result
}
$a=Collect-Files $baseline
$b=Collect-Files $candidate
foreach($name in $a.Keys){
 if(!$b.ContainsKey($name)){throw 'CANDIDATE_FILE_MISSING'}
 if($name -notin $changed -and (Get-FileHash -Algorithm SHA256 -LiteralPath $a[$name]).Hash -ne (Get-FileHash -Algorithm SHA256 -LiteralPath $b[$name]).Hash){throw 'COMPILED_UNRELATED_DIFFERENCE'}
}
foreach($name in $b.Keys){if(!$a.ContainsKey($name) -and $name -ne 'server/exports/formats.js'){throw 'CANDIDATE_UNEXPECTED_FILE'}}
if(!$b.ContainsKey('server/exports/formats.js')){throw 'CANDIDATE_FORMATS_MISSING'}
$expected=@{
 'server/drawing-guide.js'=@('dd07d8da84f7f174154ca3db1f4b2e87543d8a2ff6d7620cecc388e83609801b','67e7d13371b7de4a68d671f9c8d7fb26ab7fc1628adf9a4e34bcc0d911490a51')
 'server/mcp-native/server.js'=@('d31f63b877ff56aa8275d4a314d31bd7c3a636bea71c1993f4cbb4f0573bee54','ad7cdc27eee9d3671f90609408db62bbd8dbbfcce8cbd4f191475a4e903f9a3a')
 'server/exports/types.js'=@('ea8363afcd8bda418f0736f95902b7bd7263c79929e5fc5daef855b5b184c027','85bb48dbb83d86c95edaec70f1a002b95b24314a4751e4225e53da071002f529')
}
foreach($name in $changed){
 if((Get-FileHash -Algorithm SHA256 -LiteralPath $a[$name]).Hash -ne $expected[$name][0] -or (Get-FileHash -Algorithm SHA256 -LiteralPath $b[$name]).Hash -ne $expected[$name][1]){throw 'COMPILED_SHA_MISMATCH'}
}
if((Get-FileHash -Algorithm SHA256 -LiteralPath $b['server/exports/formats.js']).Hash -ne 'd9eb0d71bf22f5f2ea6e0463a76806ef907071583ed86e6d491e542596d530a8'){throw 'FORMATS_SHA_MISMATCH'}
if($ValidateOnly){Write-Output 'FIXED_PATHS_AND_COMPILED_HASHES_OK';return}
$lib=if($Mode -eq 'baseline'){$baseline}else{$candidate}
$runId=[guid]::NewGuid().ToString('N')
$containerName='flymind-gateway-cold-'+$Mode+'-'+$runId
$log=Join-Path $base ('output/u40-memory/linux-gateway-cold-'+$Mode+'-'+$runId+'.log')
New-Item -ItemType File -Path $log -ErrorAction Stop | Out-Null
Set-Content -LiteralPath $log -Value "container=$containerName"
Write-Output "log=$log"
Write-Output "container=$containerName"
$dockerArgs=@('run','--rm','--name',$containerName,'--pull','never','--network','none','--memory','256m','--memory-swap','256m','--pids-limit','32','--cpus','1','--read-only','--security-opt','no-new-privileges','--cap-drop','ALL','--user','65534:65534','--workdir','/work')
foreach($pair in @(@($lib,'/work/lib'),@($modules,'/work/node_modules'),@($node,'/node'),@($probe,'/probe.mjs'),@($package,'/work/package.json'),@($start,'/work/server/start.mjs'))){$dockerArgs+=@('--mount',"type=bind,source=$($pair[0]),target=$($pair[1]),readonly")}
$dockerArgs+=@('--entrypoint','/usr/bin/timeout','sha256:db20d8506e2f15b6db39b40b6015ca46bae855dec6dd326d462cfe79ae972893','--kill-after=2s','30s','/node','--max-old-space-size=192','/probe.mjs',$Mode)
& docker @dockerArgs 2>&1 | ForEach-Object { $line=$_.ToString();Add-Content -LiteralPath $log -Value $line;Write-Output $line }
$code=$LASTEXITCODE
Add-Content -LiteralPath $log -Value "containerExit=$code"
if($code -ne 0){throw "CONTAINER_FAILED_$code"}
