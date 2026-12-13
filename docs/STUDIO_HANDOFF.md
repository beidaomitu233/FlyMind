# FlyMind 工作台交接与优化计划

2026-12-13 终态更新 · 验收结果汇总（PM-A）

**本批验收终态**（证据以 [任务台账](DEVELOPMENT_TRACKER.md) 与 docs/validation/ 为准）：

| 任务 | 状态 | 要点 |
|---|---|---|
| TASK-007..011 工作台/编辑/导入/导出/AI | 已验收 | 2026-12-13 证据复验全部仍成立（output/acceptance-refresh/） |
| TASK-012 安装登录 | 部分验收 | Node 22 干净安装/登录/MCP 全链通过；Node20 原生依赖阻断已由 TASK-037 修复；最终候选 Node20 隔离全链 14/14 通过，真实账号/生产边界仍未验 |
| TASK-013 数据可靠性 | 已验收 | 存储回归 55/55 集成复测 |
| TASK-014 性能容量 | 部分验收 | 内存三场景通过（stack 峰值 702MiB<1GiB、534/534 编辑、5/5 导出、零 OOM）；**开图未达标：small:cold 1249.7/1209.2ms 两次未达 1000ms、complex:cold 处 2000ms 边界** |
| TASK-015/016/018/020/022/035/036/037/038 | 已验收 | PM-B 线或后续补项，见台账；TASK-037 候选不替代 TASK-035 已验收制品，TASK-038 为 fflate 供应链修复 |
| TASK-017 AI 绘图质量评测 | 部分验收 | 离线 30 对样本/布局链路强，双人盲审严格 27/30=90%；真实 AI/真实 MCP、取消/超时/旧修订零误写、预览与确认一致仍未验收 |
| TASK-019 团队协作 | 已验收 | 14 case、并发冲突 [200,409]、越权 403 符合语义 |
| TASK-021 发布验收 | 阻塞 | TASK-012 真实账号/生产边界未验、TASK-014 开图硬目标未达标；不得从当前本地候选直接宣称可发布 |
| 全量测试基线 | **649/650 全绿** | 权威运行 16:43-16:51 exit 0：71 文件 650 节点，0 失败、1 项平台合理跳过（Linux symlink 语义 Windows 不可测）；零产品回归；证据 output/full-test-baseline.md。该基线早于 TASK-038 fflate 修复，正式发布前仍需最终全量重跑 |

**交付前必须知悉**：
1. TASK-037 已验收：`better-sqlite3` 固定 12.9.0 后，最终候选在全新 cache/prefix 下 Node20 ABI115 与 Node22 ABI127 均安装成功，候选在 `output/delivery/TASK-037/`。TASK-038 已将 fflate 修为 0.8.3 并重新构建；最终候选 Node20/22 干净安装生产依赖 audit 均为 0，Node20 隔离全链 install/setup/doctor/MCP/建图导出/改图/注销/重登 14/14 且 runtime shutdown 202 通过。因 control plane 仍为契约 fixture、真实账号/生产未验，TASK-012 仍为部分验收。
2. 开图性能硬目标未达成，残差为 4 核受限环境 drawio 引擎启动下限；生产 1s/2s 体验目标需上线后真实拓扑复测， dwell 停留敏感性分析列为可选后续验证。
3. 集成回归 95/95、vue-tsc/server-tsc/vite 三项构建通过（2026-12-13 15:45，Node 20.19.6）。
4. 内存缓涨观察项：连续编辑 +1.52MB/分未平台化，外推 6.7 小时连续编辑触及预算；建议后续批次加导出后冷却窗复核。

---

以下为 2026-12-12 原始交接内容（TASK-007 至 TASK-011 批次）：

## 交付边界

工作分支 `feature/TASK-007-studio` 基于 `3c0683e`，本批功能提交为 `7801a29`。请检出该功能分支获取源码。运行包、源代码快照和校验值仅保存在交付机器的 `output/delivery/TASK-007/`。接手人先核对 [任务台账](DEVELOPMENT_TRACKER.md)，保留原工作区中其他任务的改动。合并、上线与版本号调整另行授权。

| 范围 | 本批可复现结果 | 边界 |
|---|---|---|
| 工作台 | 流程图、泳道图、应用架构图、技术架构图、脑图、数据流图可命名创建，编辑保存后刷新重开 | 浏览器使用隔离数据，未接入生产用户库 |
| 连续编辑 | 脑图 Tab 建子主题、Enter 建同级、多行粘贴、撤销与重做 | 输入法使用合成事件，真机输入法与长时间编辑待测 |
| 导入导出 | Markdown 导入脑图后打开，浏览器下载 JSON、项目 JSON、draw.io、SVG、PNG | 现代 XMind 单图仅提取主题标题及层级，最多 500 项。图片无法还原节点。保留版式优先使用项目 JSON |
| AI | 创建和修改先预览，确认后写入，原图 ID 保持，确认的修改可撤销重做 | 模拟模型通过。真实登录、模型效果、生产 MCP 与多人协作待验收 |

## 在 Windows 运行

本机可直接从已构建的仓库启动。以下命令在仓库根目录的 PowerShell 执行。登录需要支持当前本地授权接口的控制面，地址由部署负责人确认。建议用独立测试目录，避免写入已有图形。已有其他 Runtime 时先结束测试实例，使用独立的私有目录。

```powershell
$env:FLYMIND_CONTROL_PLANE_ORIGIN = Read-Host '请输入可用的控制面 HTTPS 根地址'
$env:FLYMIND_DATA_DIR = Join-Path $env:LOCALAPPDATA 'FlyMind-Task007\data'
$env:FLYMIND_PRIVATE_RUNTIME_DIR = Join-Path $env:LOCALAPPDATA 'FlyMind-Task007\runtime'
$env:FLYMIND_RESOURCES_DIR = (Resolve-Path .\resources).Path
$node = "$env:LOCALAPPDATA\nvm\v20.19.6\node.exe"
& $node .\bin\flymind.mjs doctor
if ($LASTEXITCODE -eq 0) { & $node .\bin\flymind.mjs studio }
```

异机安装需 Windows 和 Node 20.19.x 或 22.12 及以上。本批实测为 20.19.6。另开 PowerShell，在交付目录运行下列命令。首次安装需联网下载依赖、draw.io 与 Chromium。包不含账号、数据库、模型密钥和完整运行资源。

```powershell
npm.cmd install --prefix .\FlyMind-Local .\flymind-drawing-studio-1.0.0.tgz
$cli = '.\FlyMind-Local\node_modules\.bin\flymind.cmd'
$env:FLYMIND_CONTROL_PLANE_ORIGIN = Read-Host '请输入可用的控制面 HTTPS 根地址'
& $cli setup
if ($LASTEXITCODE -eq 0) { & $cli doctor }
if ($LASTEXITCODE -eq 0) { & $cli studio }
```

登录后先建一张流程图，改名、加节点、刷新，再导出项目 JSON 并导回独立分组。手动创建可不选组，Agent 必须传任务名或分组。接入本地 MCP 时使用同一启动器的 `mcp` 子命令，控制面、数据和运行目录须和工作台一致。内嵌助手配置见 [AI 助手](AI_ASSISTANT.md)，只在服务端注入模型参数。未配置模型也能手动绘图。

## 后续派工

下表均待领取。人日为估算，先执行 012 和 013，再按依赖并行。每项交付一个可运行场景、相关变更、失败用例和复测记录。接手时按实际分支、负责人和时间登记台账。后续优先复用既有 editor、import、export 对应的工作上下文。

| 任务与优先级 | 建议负责人 / 人日 | 前置 | 修改入口与交付验收 |
|---|---|---|---|
| TASK-012 P0 真实安装与登录 | 发布工程、QA / 1–2 | 本批包 | bin、server/local-auth、runtime-instance。干净 Windows 安装，登录、重启、注销、过期重登。用真实 MCP 客户端完成建分组、建图、改图、导出，工作台见同一 ID。注销后请求被拒，日志无令牌 |
| TASK-013 P0 数据可靠性 | 存储、编辑器 / 3 | 隔离数据 | server/store.ts、native-session、collaboration/state。模拟断网、强退、超时重试、双窗口同时修改各 20 轮。已确认修订零丢失，重复请求只写一次，过期写入提示冲突，恢复后不复活已删图 |
| TASK-014 P0 性能与容量 | 引擎、运维 / 3–4 | 012 | DrawioHost、DrawioViewport、native-exports、deploy/cloud。分别测取数、引擎初始化、装图及可操作耗时。预热复用引擎，取消过期请求，导出单并发有界排队。达成下方资源门槛 |
| TASK-015 P1 人工编辑 | 前端 editor / 3–4 | 013 | NativeStudio、drawio。优先做脑图大纲双向同步、分支折叠与拖动换父，再做连线折点、注释和多选样式。连续录入 50 节点，中文输入法不误创建，撤销与重做还原结构、样式和选择。参考 [Xmind 主题操作](https://xmind.com/user-guide/add-topic-button)、[大纲](https://xmind.com/user-guide/outliner-new) |
| TASK-016 P1 排版质量 | 排版引擎、设计 / 4 | 013 | drawio 下各类布局与路由。六类各 5 张固定样本，覆盖长文、返回线、密集汇合、自由移动和锁定。节点零重叠、连线不穿无关节点、标签不裁切，局部改字不改变无关模块位置。对照 [ProcessOn 的编辑改进](https://www.processon.com/updatelog) 做人工评审 |
| TASK-017 P1 真实 AI 与 MCP | AI、业务 QA / 3 | 012、013 | server/application、mcp-native、assistant。每类 5 次创建和 5 次增改，核对任务归组、主线、分支含义和配色。双人盲审至少 90% 可直接交付。取消、超时、旧修订零误写，锁定对象零更改，预览与确认结果一致 |
| TASK-018 P1 导入与导出 | import、export / 3 | 013 | import-outline、import-files、native-imports、native-exports。支持多工作表选择与损失提示。目录混合 20 套同源文件只建 20 图，坏文件独立报告，重试不重复。核对字体、透明背景、修改时间、项目往返和可编辑性 |
| TASK-019 P1 团队协作 | 身份、协作 QA / 3 | 012、013 | server/cloud、workspace。两个真实账号按用户 ID 邀请、接受、编辑、撤权、离线重连。个人空间隔离，越权读写均拒绝，同图并发无静默覆盖，操作记录可追溯 |
| TASK-020 P2 工作台体验 | 设计、前端 / 2 | 015、018 | WorkspaceSidebar、NativeStudio、欢迎和导入弹窗。检查 1280×720、窄窗和 200% 缩放，深浅主题对比。键盘可完成创建、取消、归组、搜索、导出，弹窗关闭焦点复位，加载不闪屏 |
| TASK-021 P0 发布验收 | 发布工程、QA / 1–2 | 012–014，及当批选中项 | 从已审核的干净源构建，独立机器安装验证，备份并演练恢复。先在测试环境验收再申请上线。制品哈希、配置清单、数据库兼容性、回退命令和负责人一同交付 |

## 统一度量与停止条件

- 开图从点击到正确图形可选择并拖动。固定 4 核 4 GiB 环境与网络条件，20 节点 25 边和 300 节点 450 边各跑 30 次，冷启动与热切换分开报告 P50、P95、最大值。P95 目标分别小于 1 秒和 2 秒。记录机器、网络、样本与版本，不以加载动画或缩略图代替可操作时间。
- 资源以包含应用、Java、网关、渲染子进程的共同 cgroup 计量，记录共享数据库等外部服务用量。空闲 10 分钟、持续编辑 30 分钟、五个并发导出请求，合计峰值不超过 1 GiB，OOM 和非预期重启均为零。记录排队、超时、取消与失败后的释放情况。
- 构建放在本机或 CI，服务器只校验和切换。记录连续三次升级前后的各目录占用，程序只保留当前与上一可回退版本，安装临时文件验收后清理。用户数据、备份与部署制品分开管理，先报告候选清单再按审批清理。
- 任一越权、丢图、无法恢复、超限或真实 MCP 主链路失败均停止发布。已灰度则停止新增写入，留存失败日志，回退到已验证制品，涉及不兼容迁移时先验证备份恢复方案，复核图形 ID、修订与导出后再放行。

## 回归入口

仓库内使用 Node 20.19.6 安装匹配原生依赖，执行 `npm run build`。串行运行以下命令，避免多个 Chromium 进程相互干扰。工作台和助手报告在 `output/playwright/task-007/`。线上数据不得用作夹具。

```powershell
node --import tsx --test --test-concurrency=1 tests/cloud-merge.test.ts tests/native-session.test.ts tests/drawio-incremental-layout.test.ts tests/assistant.test.ts tests/native-import-batch.test.ts tests/native-export-controller.test.ts tests/native-canvas-title.test.ts tests/drawio-topic-paste.test.ts tests/native-business-service.test.ts
$env:SPA_ROOT = 'dist'
node --import tsx scripts/local-auth-ui-probe.mjs
node --import tsx scripts/studio-journey.mjs
node --import tsx scripts/assistant-journey.mjs
node --import tsx scripts/probes/task-008-continuous-editing.mjs
```
