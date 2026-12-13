param([ValidateRange(1,99)][int]$Run = 1, [switch]$CloudMcp, [switch]$CdpPipe, [switch]$CdpViewer, [switch]$CdpMcp, [switch]$CdpEditor, [switch]$EditorChromeZero, [switch]$EditorFontSubset, [switch]$Technical, [switch]$ParentRestore, [switch]$PageSubset, [switch]$Screenshot, [switch]$BlobUri, [switch]$ChunkUri, [switch]$TypedUri, [switch]$InProcess, [switch]$EditorSvg, [switch]$EditorSvgCompare, [switch]$NormalizeView, [switch]$SaveSyntheticSvg, [string]$Overlay)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (@($CloudMcp,$CdpPipe,$CdpViewer,$CdpMcp,$CdpEditor).Where({$_}).Count -gt 1) { throw 'Select only one probe.' }
if ($CdpEditor -and ($ParentRestore -or $PageSubset -or $Screenshot -or $BlobUri -or $ChunkUri -or $TypedUri -or $InProcess -or $EditorSvg -or $EditorSvgCompare -or $NormalizeView -or $SaveSyntheticSvg -or $Overlay)) { throw 'Unsupported editor probe option.' }
if ($CdpEditor -and $Technical -and !($EditorChromeZero -and $EditorFontSubset)) { throw 'Technical editor diagnostic requires chrome zero and fixed font subsets.' }
if ($EditorChromeZero -and !$CdpEditor) { throw 'Chrome-zero diagnostic requires the fixed editor probe.' }
if ($EditorFontSubset -and !$CdpEditor) { throw 'Font subset requires the fixed editor probe.' }
if ($Technical -and !($CdpViewer -or $CdpMcp -or $CdpEditor)) { throw 'Technical is available only in isolated CDP probes.' }
if ($ParentRestore -and !($Technical -and $CdpMcp)) { throw 'Parent restore is available only for the fixed technical MCP probe.' }
if ($PageSubset -and !(($Technical -and $CdpViewer -and $Screenshot) -or ($CdpMcp -and $ParentRestore))) { throw 'Page subsets require a fixed technical experiment.' }
if ($Screenshot -and !($Technical -and ($CdpViewer -or ($CdpMcp -and $ParentRestore))) -or ($Screenshot -and $PageSubset -and $CdpMcp)) { throw 'Screenshot requires the fixed technical viewer or MCP parent-restore probe.' }
if ($BlobUri -and !($Technical -and $CdpViewer -and !$Screenshot -and !$PageSubset)) { throw 'Blob URI is available only for the fixed technical native-canvas probe.' }
if ($ChunkUri -and !($Technical -and $CdpViewer -and !$Screenshot -and !$PageSubset -and !$BlobUri)) { throw 'Chunk URI is available only for the fixed technical native-canvas probe.' }
if ($TypedUri -and !($Technical -and $CdpViewer -and !$Screenshot -and !$PageSubset -and !$BlobUri -and !$ChunkUri)) { throw 'Typed URI is available only for the fixed technical native-canvas probe.' }
if ($InProcess -and !($CdpMcp -and $Technical -and $ParentRestore -and !$Screenshot -and !$PageSubset -and !$BlobUri -and !$ChunkUri)) { throw 'In-process mode is available only for the fixed technical MCP native-canvas probe.' }
if ($EditorSvg -and !($CdpViewer -and !$Screenshot -and !$BlobUri -and !$ChunkUri -and !$TypedUri -and !$PageSubset -and !$InProcess)) { throw 'Editor SVG path is available only for fixed viewer components.' }
if ($EditorSvgCompare -and !($EditorSvg -and $Technical)) { throw 'Editor SVG comparison requires the fixed technical editor SVG probe.' }
if ($NormalizeView -and !$EditorSvgCompare) { throw 'View normalization requires the fixed editor SVG comparison.' }
if ($SaveSyntheticSvg -and !$NormalizeView) { throw 'Synthetic capture requires the fixed normalized-view comparison.' }
$name = if ($CloudMcp) { 'cloud-mcp' } elseif ($CdpPipe) { 'cdp-pipe' } elseif ($CdpViewer) { 'cdp-viewer' } elseif ($CdpMcp) { 'cdp-cloud-mcp' } elseif ($CdpEditor) { 'cdp-editor' } else { 'export-tracked' }
if ($Technical) { $name += '-technical' }
if ($ParentRestore) { $name += '-parent-restore' }
if ($PageSubset) { $name += '-page-subset' }
if ($Screenshot) { $name += '-screenshot' }
if ($BlobUri) { $name += '-blob' }
if ($ChunkUri) { $name += '-chunk' }
if ($TypedUri) { $name += '-typed' }
if ($InProcess) { $name += '-in-process' }
if ($EditorSvg) { $name += '-editor-svg' }
if ($EditorSvgCompare) { $name += '-compare' }
if ($NormalizeView) { $name += '-normalize-view' }
if ($SaveSyntheticSvg) { $name += '-save-synthetic' }
if ($EditorChromeZero) { $name += '-chrome-zero' }
if ($EditorFontSubset) { $name += '-font-subset' }
$probePath = if ($CloudMcp) { '/probes/linux-viewer-cloud-mcp.mjs' } elseif ($CdpPipe) { '/probes/linux-cdp-pipe.mjs' } elseif ($CdpViewer) { '/probes/linux-cdp-viewer.mjs' } elseif ($CdpMcp) { '/probes/linux-cdp-cloud-mcp.mjs' } elseif ($CdpEditor) { '/probes/linux-cdp-editor.mjs' } else { '/probes/linux-viewer-export-tracked.mjs' }
$log = Join-Path $base "output\u40-memory\linux-viewer-$name-$Run.log"
$lockPath = Join-Path $base 'output\u40-memory\viewer-roundtrip.lock'
$guard = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
try {
  if (Test-Path -LiteralPath $log) { throw 'The diagnostic log already exists; preserve it before another run.' }
  $dockerArgs = @('run','--rm','--pull','never','--network','none','--memory','704m','--memory-swap','704m','--pids-limit','160','--cpus','1','--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=64m,mode=1777','--security-opt','no-new-privileges','--security-opt',"seccomp=$base\output\u40-memory\browser-probe\playwright-seccomp-pidfd.json",'--cap-drop','ALL','--cap-add','SYS_CHROOT','--user','65534:65534')
  $binds = @(
    @('output\u40-memory\linux-node-browser\node-v22.23.3-linux-x64\bin\node','/node'),
    @('output\u40-memory\browser-probe\release\application\node_modules','/work/node_modules'),
    @('output\u40-memory\browser-probe\release\application\resources\browsers','/work/resources/browsers'),
    @('output\u40-memory\linux-browser-deps','/deps'), @('output\u40-memory\linux-browser-base-deps','/extra'), @('output\u40-memory\linux-browser-gpg-dep','/extra2'), @('output\u40-memory\linux-fontconfig-test','/fc'),
    @('resources\fonts','/work/resources/fonts'), @('resources\drawio','/work/resources/drawio'), @('lib','/work/lib'), @('package.json','/work/package.json'), @('server\start.mjs','/work/server/start.mjs'),
    @('docs\DRAWING_STANDARD.md','/work/docs/DRAWING_STANDARD.md'), @('docs\AI_DRAWING_GUIDE.md','/work/docs/AI_DRAWING_GUIDE.md'),
    @('scripts\probes','/probes')
  )
  foreach ($pair in $binds) { $source = Join-Path $base $pair[0]; $dockerArgs += @('--mount',"type=bind,source=$source,target=$($pair[1]),readonly") }
  if ($EditorSvgCompare) {
    $reference = Join-Path $base 'output\u40\final-current-before\technical.native.svg'
    if (!(Test-Path -LiteralPath $reference -PathType Leaf) -or (Get-Item -LiteralPath $reference).Length -ne 88194 -or (Get-FileHash -LiteralPath $reference -Algorithm SHA256).Hash -ne 'C90477BB67273535AAE5ECCD7B48E516C29CBD14E87EEC792AA9321BC27F9DA1') { throw 'Fixed historical editor SVG is missing or changed.' }
    $dockerArgs += @('--mount',"type=bind,source=$reference,target=/technical-reference.svg,readonly")
  }
  if ($SaveSyntheticSvg) {
    $captureRoot = (Resolve-Path -LiteralPath (Join-Path $base 'output\u40-memory')).Path
    $capturePath = Join-Path $captureRoot "synthetic-editor-svg-capture-$Run"
    if (Test-Path -LiteralPath $capturePath) { throw 'Synthetic capture directory already exists.' }
    $created = New-Item -Path $capturePath -ItemType Directory
    if (($created.Attributes -band [IO.FileAttributes]::ReparsePoint) -or !(Split-Path -Parent $created.FullName).Equals($captureRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid synthetic capture directory.' }
    $dockerArgs += @('--mount',"type=bind,source=$($created.FullName),target=/probe-output")
  }
  if ($CdpMcp) {
    if (!$Overlay) { throw 'The pinned HTTP overlay is required.' }
    $overlayPath = (Resolve-Path -LiteralPath $Overlay).Path
    $overlayRoot = Join-Path $base 'output\u40-memory'
    if (!(Split-Path -Parent (Split-Path -Parent $overlayPath)).Equals($overlayRoot, [System.StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $overlayPath) -ne 'http.js' -or (Split-Path -Leaf (Split-Path -Parent $overlayPath)) -notmatch '^cloud-cdp-overlay-[A-Za-z0-9]+$' -or (Get-FileHash -LiteralPath $overlayPath -Algorithm SHA256).Hash -ne '2CA6F6A07318C515503C3A340D860414A9F3C29CA7FAF99DDD4817FFE9BB29B1') { throw 'Invalid pinned overlay.' }
    $guardPath = Join-Path $base 'scripts\probes\cdp-no-playwright.mjs'
    $dockerArgs += @('--mount',"type=bind,source=$overlayPath,target=/work/lib/server/cloud/http.js,readonly",'--mount',"type=bind,source=$guardPath,target=/probe/cdp-no-playwright.mjs,readonly")
  }
  if ($CdpEditor) {
    $guardPath = Join-Path $base 'scripts\probes\cdp-no-playwright.mjs'
    $captureRoot = (Resolve-Path -LiteralPath (Join-Path $base 'output\u40-memory')).Path
    $captureName = if ($Technical) { "cdp-editor-fixed-technical-chrome-zero-font-subset-$Run" } elseif ($EditorFontSubset -and $EditorChromeZero) { "cdp-editor-fixed-small-chrome-zero-font-subset-$Run" } elseif ($EditorFontSubset) { "cdp-editor-fixed-small-font-subset-$Run" } elseif ($EditorChromeZero) { "cdp-editor-fixed-small-chrome-zero-$Run" } else { "cdp-editor-fixed-small-$Run" }
    $capturePath = Join-Path $captureRoot $captureName
    if (Test-Path -LiteralPath $capturePath) { throw 'Editor baseline directory already exists.' }
    $created = New-Item -Path $capturePath -ItemType Directory
    if (($created.Attributes -band [IO.FileAttributes]::ReparsePoint) -or !(Split-Path -Parent $created.FullName).Equals($captureRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid editor baseline directory.' }
    $dockerArgs += @('--mount',"type=bind,source=$guardPath,target=/probe/cdp-no-playwright.mjs,readonly",'--mount',"type=bind,source=$($created.FullName),target=/probe-output")
  }
  $envs = @('LD_LIBRARY_PATH=/fc:/extra2:/extra/lib/x86_64-linux-gnu:/extra/usr/lib/x86_64-linux-gnu:/deps/usr/lib/x86_64-linux-gnu:/deps/lib/x86_64-linux-gnu:/deps/usr/lib:/deps/lib','PATH=/fc:/usr/local/bin:/usr/bin:/bin','FONTCONFIG_FILE=/fc/western-fonts.conf','HOME=/tmp','FLYMIND_DIAG_DEDICATED=1','PYTHONDONTWRITEBYTECODE=1','FLYMIND_DIAG_WATERMARK_MIB=560')
  foreach ($entry in $envs) { $dockerArgs += @('--env',$entry) }
  if ($CdpMcp) { $dockerArgs += @('--env','NODE_OPTIONS=--import=/probe/cdp-no-playwright.mjs') }
  if ($CdpEditor) { $dockerArgs += @('--env','NODE_OPTIONS=--import=/probe/cdp-no-playwright.mjs') }
  if ($EditorChromeZero) { $dockerArgs += @('--env','FLYMIND_CDP_EDITOR_CHROME_ZERO=1') }
  if ($EditorFontSubset) { $dockerArgs += @('--env','FLYMIND_CDP_EDITOR_FONT_SUBSET=1') }
  if ($Technical) { $dockerArgs += @('--env','FLYMIND_CDP_TECHNICAL=1') }
  if ($ParentRestore) { $dockerArgs += @('--env','FLYMIND_CDP_PARENT_RESTORE=1') }
  if ($PageSubset) { $dockerArgs += @('--env','FLYMIND_CDP_PAGE_SUBSET=1') }
  if ($Screenshot) { $dockerArgs += @('--env','FLYMIND_CDP_SCREENSHOT=1') }
  if ($BlobUri) { $dockerArgs += @('--env','FLYMIND_CDP_BLOB_URI=1') }
  if ($ChunkUri) { $dockerArgs += @('--env','FLYMIND_CDP_CHUNK_URI=1') }
  if ($TypedUri) { $dockerArgs += @('--env','FLYMIND_CDP_TYPED_URI=1') }
  if ($InProcess) { $dockerArgs += @('--env','FLYMIND_CDP_INPROCESS=1') }
  if ($EditorSvg) { $dockerArgs += @('--env','FLYMIND_CDP_EDITOR_SVG=1') }
  if ($EditorSvgCompare) { $dockerArgs += @('--env','FLYMIND_CDP_EDITOR_SVG_COMPARE=1') }
  if ($NormalizeView) { $dockerArgs += @('--env','FLYMIND_CDP_NORMALIZE_VIEW=1') }
  if ($SaveSyntheticSvg) { $dockerArgs += @('--env','FLYMIND_CDP_SAVE_SYNTHETIC_SVG=1') }
  $sample = if ($CdpEditor -and $Technical) { 'complex' } else { 'small' }
  $dockerArgs += @('--entrypoint','/usr/local/bin/python','sha256:db20d8506e2f15b6db39b40b6015ca46bae855dec6dd326d462cfe79ae972893','/probes/linux-render-watchdog.py','/node',$probePath,$sample,'/work','/work/resources')
  & docker @dockerArgs *> $log
  $code = $LASTEXITCODE
  $result = Get-Content -LiteralPath $log -Tail 1 | ConvertFrom-Json
  if ($Screenshot -and $result.probe.output) { $result.probe.output.PSObject.Properties.Remove('pngDataURI') }
  [pscustomobject]@{kind=$result.kind;error=$result.error;reason=$result.reason; cleanupVerified=$result.cleanupVerified; trigger=$result.trigger; finalMemory=$result.finalMemory; probe=$result.probe; phases=$result.phases; containerExit=$code} | ConvertTo-Json -Depth 12 -Compress
  if ($code -ne 0) { exit $code }
} finally { $guard.Dispose() }
