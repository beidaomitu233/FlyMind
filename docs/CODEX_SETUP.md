# 用 Agent 继续编辑同一张图

## 云端工作台

如果你在云端画图，请直接把这段话发给 Agent：

> 请安装并使用 FlyMind MCP：https://fly.hui7.fun/mcp。先检查并复用同地址连接，发起浏览器授权，由我登录、选择空间。先读取 get_drawing_guide，按任务分组绘图。修改已有图时先读取最新修订，再修改同一张图，保留其他内容。

也可以用 Codex CLI 手动连接。先用 `codex mcp list` 检查已有连接；若名称已被其他配置占用，请保留原配置，换一个名称。

```powershell
codex mcp add flymind --url https://fly.hui7.fun/mcp
codex mcp login flymind
```

账号密码和授权确认由本人在浏览器中完成。复制消息不会自动完成登录。

## Windows 本机工作台

先按[安装与使用](INSTALL_AND_USE.md)完成安装、准备资源和本地授权。把以下消息发给 Agent，并提供部署方给你的公开 HTTPS 根地址：

> 请使用本机已安装的 FlyMind 配置名为 flymind-local 的 STDIO MCP。用当前 node.exe 和 npm 全局目录下 flymind-drawing-studio/bin/flymind.mjs 的绝对路径，参数 mcp。将我提供的授权服务根地址设为 FLYMIND_CONTROL_PLANE_ORIGIN，沿用工作台的数据、运行和资源目录。保留已有云端配置。连接后读 get_drawing_guide 和 list_diagrams，先让我确认图名再修改。

### Codex CLI 手动配置

在刚打开工作台的**同一个 PowerShell 窗口**执行。以下命令显式传递授权服务地址，以及当前窗口已自定义的目录和端口。未自定义时，使用相同 Windows 用户的默认目录。

```powershell
codex mcp list
```

确认没有同名服务再执行。已有 `flymind-local` 时先对照客户端设置，确认地址和目录，避免重复添加。

```powershell
if (-not $env:FLYMIND_CONTROL_PLANE_ORIGIN) { throw '请先按安装说明第 2 步设置授权服务地址' }
$nodeExe = (Get-Command node.exe).Source
$flymindCli = Join-Path (npm.cmd root -g) 'flymind-drawing-studio\bin\flymind.mjs'
if (-not (Test-Path -LiteralPath $flymindCli)) { throw '请先安装随包 tgz' }
$flymindEnv = @('--env', "FLYMIND_CONTROL_PLANE_ORIGIN=$env:FLYMIND_CONTROL_PLANE_ORIGIN")
foreach ($key in 'FLYMIND_DATA_DIR','FLYMIND_PRIVATE_RUNTIME_DIR','FLYMIND_RESOURCES_DIR','FLYMIND_PORT') {
  $value = [Environment]::GetEnvironmentVariable($key)
  if ($value) { $flymindEnv += @('--env', "$key=$value") }
}
codex mcp add flymind-local @flymindEnv -- $nodeExe $flymindCli mcp
codex mcp list
```

自定义目录请使用绝对路径。其他支持 STDIO 的客户端也可按上述命令中的 `command`（node.exe）、`args`（入口文件、mcp）和环境变量配置。浏览器显示的本机地址是工作台，不能当作远程 MCP 地址。

## 验证接力编辑

重连工具或新开会话，然后发送：

> 请从我刚配置的 FlyMind 工作区查找「设备借用」。如果同名图不止一张，先问我选哪张。读取最新修订，在“登记借用”和“交付设备”之间增加“扫码核验”。保留无库存回路和其他手动调整，返回图形 ID、修订号和 PNG。

核对图形 ID 与网页中一致。修改前读取最新修订，遇到冲突重新读取并合并；已保存但导出失败时只重试导出。网页还在显示旧图时，先保存本地编辑，再重新打开该图。

若本机工具返回 `LOCAL_LOGIN_REQUIRED`，请重新运行 `flymind.cmd studio` 并完成授权。本地工作区和云端空间分开存储，跨空间使用请先导出并显式导入目标空间。
