param(
 [Parameter(Mandatory=$true)][ValidateSet('direct','child','cancel')][string]$Mode,
 [Parameter(Mandatory=$true)][ValidateSet('valid','truncated','corrupt','nonpng','large')][string]$Case,
 [switch]$ValidateOnly
)
$ErrorActionPreference='Stop'
if($Mode -eq 'cancel' -and $Case -ne 'large'){throw 'CANCEL_REQUIRES_LARGE'}
$base=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$node=Join-Path $base 'output/u40-memory/linux-node-browser/node-v22.23.3-linux-x64/bin/node'
$modules=Join-Path $base 'output/u40-memory/browser-probe/release/application/node_modules'
$probe=Join-Path $base 'scripts/probes/linux-sharp-metadata-differential.mjs'
foreach($path in @($node,$modules,$probe,(Join-Path $modules 'sharp/package.json'),(Join-Path $modules 'sharp/dist/index.cjs'))){
 $item=Get-Item -LiteralPath $path -Force
 if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'INPUT_SYMLINK_REJECTED'}
}
if(((Get-Content -LiteralPath (Join-Path $modules 'sharp/package.json') -Raw | ConvertFrom-Json).version) -ne '0.35.5'){throw 'SHARP_VERSION_MISMATCH'}
if($ValidateOnly){Write-Output 'FIXED_PATHS_AND_MODE_OK';return}
$runId=[guid]::NewGuid().ToString('N')
$containerName='flymind-sharp-diff-'+$runId
$log=Join-Path $base ('output/u40-memory/linux-sharp-diff-'+$Mode+'-'+$Case+'-'+$runId+'.log')
New-Item -ItemType File -Path $log -ErrorAction Stop | Out-Null
Set-Content -LiteralPath $log -Value "container=$containerName"
Write-Output "log=$log"
Write-Output "container=$containerName"
$dockerArgs=@('run','--rm','--name',$containerName,'--pull','never','--network','none','--memory','384m','--memory-swap','384m','--pids-limit','32','--cpus','1','--read-only','--security-opt','no-new-privileges','--cap-drop','ALL','--user','65534:65534','--workdir','/work')
foreach($pair in @(@($modules,'/work/node_modules'),@($node,'/node'),@($probe,'/work/probe.mjs'))){$dockerArgs+=@('--mount',"type=bind,source=$($pair[0]),target=$($pair[1]),readonly")}
$dockerArgs+=@('--entrypoint','/usr/bin/timeout','sha256:db20d8506e2f15b6db39b40b6015ca46bae855dec6dd326d462cfe79ae972893','--kill-after=2s','30s','/node','--max-old-space-size=192','/work/probe.mjs',$Mode,$Case)
& docker @dockerArgs 2>&1 | ForEach-Object { $line=$_.ToString();Add-Content -LiteralPath $log -Value $line;Write-Output $line }
$code=$LASTEXITCODE
Add-Content -LiteralPath $log -Value "containerExit=$code"
if($code -ne 0){throw "CONTAINER_FAILED_$code"}
