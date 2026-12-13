# FlyMind 安装与使用

**在本机试用随附的 Windows 包**，从下面第 1 步开始。**只用云端**，直接打开[云端工作台](https://fly.hui7.fun/#/cloud)，登录后把这条消息发给 Codex、WorkBuddy 或支持远程 MCP 和浏览器授权的 Agent：

> 请连接 FlyMind MCP：https://fly.hui7.fun/mcp。复用已有的同地址连接，由我在浏览器登录并选择空间。先读 get_drawing_guide，按当前任务分组，画一张有库存和缺货两种情况的订单处理流程图，返回图片和编辑链接。后续修改同一张图。

云端与本机各自保存图形。本机登录只授予使用权限，不自动上传或同步本地图。要在云端继续编辑，请导出工作区文件（project.json），再导入目标空间。

## 1. 安装 Windows 包

需要 Windows、Node.js 20.19.x 或 22.12 及以上、npm，以及部署方提供的**支持本地授权的 HTTPS 服务地址和绘图账号**。首次安装和准备资源需联网。安装和运行请使用同一 Node.js 大版本。

支持矩阵：ZIP 是交付外壳，内部 `flymind-drawing-studio-1.0.0.tgz` 含预编译 JavaScript、页面和绘图资源，但不是免 npm 的绿色运行包，也不内置 Node.js。Node.js 20.19.x（ABI v115）和 22.12 及以上（ABI v127）都通过 `npm install` 安装该 tgz；`better-sqlite3` 固定为 12.9.0，两个 Windows x64 ABI 均使用上游预编译产物，不要求本机安装 Visual Studio C++ 工作负载。更换 Node.js 大版本后需重新安装随包 tgz。

解压 ZIP，在包含 `flymind-drawing-studio-1.0.0.tgz` 的目录打开 PowerShell。将第一条命令输出的哈希与随包 `SHA256SUMS.txt` 中的值核对。使用随包文件，不需要从 npm 搜索 FlyMind。

```powershell
Get-FileHash .\flymind-drawing-studio-1.0.0.tgz -Algorithm SHA256
npm.cmd install -g .\flymind-drawing-studio-1.0.0.tgz
flymind.cmd setup
flymind.cmd doctor
```

看到 `"ok":true` 表示本地依赖和资源检查通过。若本机已安装其他版本并希望保留，可按部署方提供的独立目录安装方案操作，避免覆盖原入口。

## 2. 打开工作台并登录

在 PowerShell 里运行下面两行。按提示输入部署方提供的 HTTPS 根地址，**只包含协议、主机名和可选端口**。不要填 MCP 地址、网页路由或密码。

```powershell
$env:FLYMIND_CONTROL_PLANE_ORIGIN = (Read-Host 'FlyMind 授权服务 HTTPS 根地址').Trim().TrimEnd('/')
flymind.cmd studio
```

在自动打开的本机网页输入账号和密码。如提示选择空间，请选择目标空间，点击「授权本地工作区」。以后可以直接手动画图，不需要打开 AI 客户端。新开 PowerShell 窗口时重新运行上面两行即可，安装和资源准备只需一次。

## 3. 画第一张图

1. 点击侧栏「新建图形」，填写名称并选类型。手动创建时分组可选，Agent 新建时必须按任务归组。
2. 双击节点改字，拖动节点调整位置。脑图选中主题后用 Tab 加子主题、Enter 加同级主题。等待「已保存」再刷新。
3. 从图形列表或文件夹导入。XMind 多张工作表或 draw.io 多页文件可逐项选择，导入前检查备注、样式等损失提示。
4. 右上角「导出」可下载 PNG、SVG、draw.io、内容 JSON 或工作区文件。需要保留排版继续编辑，选工作区文件；纯画布图没有业务内容 JSON。脑图还可导出 Markdown 大纲。
5. 想让 Agent 继续编辑本机的图，请按[本地 MCP 接入](CODEX_SETUP.md)连接，并提供图形 ID 或唯一的图名。

| 图形 | 示例 |
|---|---|
| 流程图 | 按库存是否充足分支，缺货补货后回到库存检查 |
| 泳道图 | 按申请人、审核人、财务画报销流程 |
| 应用架构图 | 分层展示订单系统的入口、业务模块和数据层 |
| 技术架构图 | 用技术图标按职责分组展示 Nginx、Spring Boot、MySQL 和 Redis |
| 思维导图 | 把产品需求分为用户、功能、运营三个分支 |
| 数据流图 | 展示订单数据的采集、校验、汇总和反馈 |

## 4. 找回工作区和处理错误

默认图形、历史和制品保存在 `%LOCALAPPDATA%\FlyMind\data`。换电脑前请先导出工作区文件。不要复制或分享 `runtime` 目录内的授权凭据。

| 遇到的问题 | 处理 |
|---|---|
| 找不到 flymind.cmd | 检查 npm 全局安装目录是否在 PATH，重新打开 PowerShell |
| 缺后台地址或无法授权 | 重做第 2 步，确认服务支持本地授权，并检查账号的空间权限 |
| 找不到浏览器或字体 | 重新运行 `flymind.cmd setup` 和 `flymind.cmd doctor` |
| NATIVE_NODE_MISMATCH | 切回安装时的 Node.js 大版本，或用当前 Node.js 重新安装随包 tgz |
| Agent 看不到网页里的图 | 检查本机和云端是否混用，以及工作区目录和授权地址是否一致 |
| 保存冲突 | 保留草稿，读取最新修订再决定如何合并 |
| 图片导出失败 | 图形已保存时直接「重试导出」。继续编辑后重试会先保存新内容，无需重复建图 |

在设置了授权地址的终端运行 `flymind.cmd logout` 打开退出页面。卸载可用 `npm.cmd uninstall -g flymind-drawing-studio`，本机数据目录会保留。

[MIT 许可](../LICENSE) · [第三方声明](../THIRD_PARTY_NOTICES.md)
