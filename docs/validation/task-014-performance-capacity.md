# TASK-014 性能与容量验收记录

状态：**验收完成（部分通过）**——内存/容量/取消通过，开图性能目标未达成（详见 5.2b 与第 6 节终态结论）；未提交、未推送、未发布、未改版本号。

## 1 验收范围与口径

- 打开耗时：小图（20 节点/25 边）p95 ≤ 1000ms、复杂图（300 节点/450 边）p95 ≤ 2000ms，终点为**真实双击标签进入原生文本编辑**，而非 loading 隐藏或预览像素。
- 内存：应用+渲染子进程聚合峰值 < 1 GiB；覆盖静置 10 分钟、连续编辑 30 分钟、5 并发导出三场景；不允许未报告的重启或OOM。
- 容量：导出队列有界准入（per-workspace/store 上限）、过期请求可取消、重复/过期打开被抑制。
- 所有测量均为隔离环境，不触碰生产与用户数据。

## 2 固定测量环境（正式验收拓扑）

- Docker 不可用；使用 WSL2 Ubuntu-22.04 + cgroup v2。
- `task014-machine`：`cpuset.cpus=0-3`（真实 4 核隔离，非仅 cpu.max 限速）、`memory.max=4GiB`、`memory.swap.max=0`。
- 子分组：`stack`（被测产品树：fixture cloud server/SQLite/导出池/渲染子进程）与 `client`（驱动与交互浏览器，用户侧等价物，不计入产品内存口径）。
- 非 root 运行（muser + setpriv）；内存证据来自 `memory.current/memory.peak/memory.events`，不使用 WSL 全局 /proc/meminfo 或 Windows RSS。
- 1 GiB 口径说明：4 GiB envelope 是固定性能环境，不是 1 GiB 准入环境；1 GiB 结论按 stack cgroup 峰值判定，覆盖应用+渲染子进程，**不含** 网关与 Java 控制面（本地验收拓扑中不存在）；该边界在结论中显式声明。
- 服务器内存画像 `compact-1g`（与生产 1024 MiB flymind.slice 对齐）。

## 3 开图测量方法论

- 探针 `scripts/probes/task-014-opening-performance.mjs`：loopback cloud + fixture authority + 真实 SPA + 真实隐藏 Chromium；从捕获阶段 click 时间戳起测。
- 冷启动每轮独立浏览器会话；热切换在同会话内小图↔复杂图交替。
- 终点判定顺序：激活指标事件 → 编辑帧可见 → 业务标签在视口内可见 → 真实双击进入 mxCellEditor 并可输入；XML 身份校验在计时终点之后进行，不污染测量。
- 核心 native 文档若提前加载 shapes-14-6-5/stencils/extensions 兼容包则立即失败（懒加载门禁）。
- 外部网络请求必须为空集，否则失败。

## 4 实现要点（PM 逐项 diff 审查通过）

- 冷启动主因定位：drawio 兼容脚本（约 13MB）在 embed init 前同步解析。现改为服务端组合补丁（vendor 字节保持哈希校验原样，`resources/drawio/vendor/js/PostConfig.js` 不再被修改），`fmCoreOnly=1` 时拦截启动预加载数组，mxgraph/stencil 文档经 `flyMindLoadDrawioExtensions()` 懒加载，失败回退正常加载不悬挂握手。
- 引擎复用：温备引擎延至激活后 1000ms 启动（首秒留给用户图）；欢迎双引擎串联化；失败/inactive 引擎不再作为复用候选；重复激活短路。
- 收养机制：启动中的温引擎可将目标文档作为其首个文档直接收养（`adoptInitialDocument`），省去 boot→load 串行第二程；配合 `deferInitialLoadMs` 收养窗口。
- 打开取消：`activeOpenAbort`/`invalidateTransitions` 贯穿 processOpen，过期 GET 真实 abort，取消映射 `REQUEST_CANCELLED`；重复/过期打开抑制。
- 导出容量：持久队列准入上限 workspace 16 / store 64（429 EXPORT_QUEUE_FULL，幂等重放先于准入应答）；成功缓存 LRU 32、未确认提交 backlog 128；缓存键含 background/scale。
- 内存证据：Windows 侧探针增加 PrivateBytes/WorkingSetPrivate 口径（RSS 共享页重复计数问题）；heavy-work cgroup-aware 可用内存与分层预算审查后维持不变。
- hidden-browser：Windows 进程树关闭前捕获后代 PID，清理偶发幸存渲染进程，避免污染测量与泄漏。

## 5 结果

### 5.1 Windows 开发机迭代基线（非正式，仅供参考）

- n=5 基线（19:xx）：small/cold p95 783.6ms、complex/cold p95 1396.5ms、small/warm p95 344.1ms、complex/warm p95 861.5ms，四项全过；n 小不具备统计意义。
- 分段证据：数据获取仅约 15ms，主要耗时为引擎 configure/init/首次加载。

### 5.2 固定 4 核/4GiB cgroup 正式测量

2026-12-12 20:08-20:11 正式运行（最终集成代码，hash 快照见 output/task014-final-measurement-hashes.txt），n=30/样本：

| 样本 | n | min | p50 | p95 | 目标 | 判定 |
|---|---|---|---|---|---|---|
| small:cold | 30 | 974.9 | 1096.4 | **1249.7** | 1000 | **未达标** |
| complex:cold | 30 | — | — | **1989.5** | 2000 | 达标（余量仅 10ms） |
| small:warm | 30 | — | — | 468.9 | — | 参考 |
| complex:warm | 30 | — | — | 1105.5 | — | 参考 |

质量门禁：errors 0、external 外部请求 0、取消场景验证通过（complex 在途 GET 被拦截取消回到 small）、核心 native 文档未提前加载兼容脚本、probe 完整 finishedAt/ok:true。cgroup memory.events oom 全零。

**分段与边界分析**（诚实口径）：

- 30/30 冷启动命中温引擎收养（adoptedWarmEngine），数据获取仅 12-26ms，不构成瓶颈。
- 主导成本为 drawio 引擎在 4 核受限环境的启动+首次加载残余：两种时序形态合计均为约 600-830ms（prepareToTargetLoad 或 initToFirstLoad 口径）。
- 探针在登录完成后立即点击（非人类速度），温备引擎从工作台挂载才开始启动，瞬时点击必然支付残余启动成本；最佳样本 974.9ms 已贴近该架构在此约束下的下限。
- 测量拓扑比生产更严格：loopback server（SQLite/会话/导出池）与驱动浏览器共享同一 cpuset 0-3；生产中服务器在远端，客户端核不被服务端占用，且真实用户从看到列表到点击有秒级延迟，温备可在此期间完成启动。
- 结论：固定环境瞬时点击最坏情形下 small:cold p95 1249.7ms，未达 1000ms 硬目标；complex:cold 达标。差距约 25%，剩余成本为引擎启动下限，非管线浪费。**生产 1s/2s 体验目标不能宣称已验证**，上线后需以真实拓扑复测。

### 5.2b 集成快照确认测量（2026-12-13 16:04-16:07，n=30 cold / n=2 warm）

动机：冻结核查发现开图正式测量（昨晚 20:07）后开图路径相邻文件有并发集成漂移（library.ts 20:18、DrawioHost.vue 20:50 等），故在与内存测量同一 14:58 集成快照上复测。探针/环境/方法与 5.2 完全相同（dwellMs=0 默认语义不变，无停留参数介入）。

| 场景 | 原测（12-12 20:07 快照） | 确认测（12-13 14:58 快照） | 解读 |
|---|---|---|---|
| small:cold p95 | 1249.7ms 未达标 | **1209.2ms 未达标**（p50 1073.8，max 1236.9） | 两次独立测量一致未达 1000ms 硬目标，结论稳固 |
| complex:cold p95 | 1989.5ms 边缘达标 | **2105.2ms 未达标**（p50 1855.5，max 2152.1） | 边缘余量消失：真实状态在 2000ms 边界波动，不能宣称稳定达标 |
| small:warm p95 | 468.9ms | 335.1ms（n=2 参考） | 热路径不劣化 |
| complex:warm p95 | 1105.5ms | 974.5ms（n=2 参考） | 热路径不劣化 |

测量有效性核验：逐案例 segments 证据真实（prepareToTargetLoad ~700ms 引擎启动成本、adoptedWarmEngine=true、dataFetch 12-26ms）；cgroup 时间线呈浏览器循环锯齿（stack.cur 522↔1084MB 往返）；errors=[]、external=[]。诚实边界：确认测期间宿主有全量测试后台负载间歇运行（12 核机器，测量限核 0-3），数值可能略偏保守；即便剔除噪声，small:cold 约 1200ms 的失败结论与 complex:cold 边界状态不受定性影响。**综合判定：开图性能目标未达成——小图冷开明确未达 1 秒，复杂图冷开处于 2 秒边界不能宣称达标；热打开作为参考值满足。**

### 5.3 内存三场景（cgroup 证据）

正式测量环境：WSL2 cgroup v2，cpuset 硬隔离 0-3、machine 封套 memory.max=4GiB/swap=0（测量封套非验收目标），stack 子组=被测产品树（fixture server+导出 worker+渲染浏览器），client 子组=驱动+交互浏览器（用户侧等价物，单独记录不计入 stack 验收）。产物流式直写 Windows 盘（抗 WSL 重启）。快照哈希见 `output/playwright/task-014/memory-formal-live/snapshot-hashes.json`（25/25 文件与 Windows 树 SHA-256 一致，冻结核查代理复核）。

**正式测量（2026-12-13 14:58-15:39 宿主时间，40.5 分钟连续证据）——判定：通过**

| 指标 | 验收标准 | 实测 | 判定 |
|---|---|---|---|
| 静置阶段完整性 | 10min | 600.0s 完整（07:08:41Z 准点结束），40 次健康检查，restartDetected=false | 通过 |
| 编辑阶段完整性 | 30min 连续编辑 | 1800.0s 完整，534 周期 | 通过 |
| 编辑可靠性 | 全部保存就绪 | editFailures=0，saveReady 534/534，editFailureSamples 空 | 通过 |
| 编辑后 XML 证据 | 标签含编辑标记 | 31493 字节，目标节点标签终态 "改533"，sha256 与报告一致 | 通过 |
| 5 并发导出 | 全部成功 | 5/5 succeeded（67/96/130/151/171ms 受理，均单次尝试），零错误 | 通过 |
| 外部请求 | 0 | external=[] | 通过 |
| 服务重启 | 不允许 | restartDetected=false，最终健康 ok | 通过 |
| stack oom_kill | 0 | 0（machine 封套亦 0） | 通过 |
| stack 峰值 | < 1GiB | **702MB**（余量 322MB），峰值出现在 5 并发导出阶段 | 通过 |
| machine 封套峰值 | < 4GiB | 1560MB（stack+client 合计） | 通过 |

内存趋势分析（7 列时间线 4701 样本，0.5s 粒度，列序 ts/stack.cur/stack.peak/client.cur/machine.cur/stack.oom_kill/machine.oom_kill）：
- 静置期 stack.current 均值 365MB，零漂移（首尾 2 分钟均值 369→365）。
- 编辑期 stack.current 线性斜率 **+1.52MB/分**（首分钟均值 370.9→末分钟 415.3MiB，30 分钟 +44MB，约 80KB/编辑周期）。与此前被宿主休眠中断的独立部分运行（+1.39MB/分）斜率一致，可复现。
- 即使按最差线性外推，连续不间断编辑约 **6.7 小时**才触及 1GiB；真实用户为间歇编辑，且导出峰值已证明 5 并发渲染下仍余 322MB。
- 诚实边界（独立分析代理交叉确认）：末 10 分钟斜率仍 +1.23MB/分，**30 分钟内未观察到平台化**；导出瞬态峰值 676MiB 后回落约 170MiB，但终态 505.9MiB 仍比编辑结束点高 91.9MiB；导出后观察窗仅 4.07 秒——既不能区分真泄漏与可回收缓存，也不能证明缓涨在更长周期封顶。列为观察项而非泄漏定论，也不据此宣告无限时长安全；建议后续批次增加导出后 5 分钟冷却窗复核。
- client（驱动浏览器，用户侧等价物）峰值 883MB，单独记录，不计入产品 stack 预算。

测量口径诚实声明（冻结核查代理复核后补充）：
- fixture server 以 tsx 即时转译运行（非预编译产物），转译器驻留使实测内存偏保守（偏高）；在此偏严条件下仍达标，结论方向稳健。
- harness 未对 stack 子组施加 memory.max=1GiB 硬限额（封套为 4GiB），也未注入 NODE_OPTIONS/MALLOC 堆上限——即内存更自由的条件下实测峰值 702MB；这证明**工作负载适配 1GiB 预算**，但不构成"硬限额强制下产品行为"的直接证据。硬 cap 下的优雅降级由 heavy-work 准入机制（cgroup-aware 读取 memory.max 主动拒绝重活）及其单元测试覆盖，列为设计旁证而非本次实测。
- 测量拓扑为本地安装产品形态（fixture server+导出 worker+渲染浏览器），不含云端网关/Java 控制面；云端整栈 1GiB 验收属生产验证范围，见遗留边界。

证据：`output/playwright/task-014/memory-formal-live/`（driver.log、memory-scenarios-report.json、edited-document.xml、cgroup-timeline.txt 304KB/4701 样本、server.log）；分析脚本 `output/task014-harness/analyze-memory-timeline.py`；前两次失败尝试现场保留于 `memory-attempt1-failed/`、`memory-attempt2-sleep-interrupted/`（中断原因分别为 harness 标签匹配缺陷与宿主休眠，均非产品缺陷，第三次正式运行用 fmId 定位驱动一次通过）。

harness 演进记录（诚实披露）：
- 初版驱动编辑目标依赖原始标签精确匹配，编辑会改写标签文本，约 18 周期后无原始标签可匹配而持续超时——harness 缺陷非产品缺陷；首次正式尝试（00:29）因此失败，已保留失败现场 `memory-attempt1-failed/`。
- 修正版驱动（`scripts/probes/task-014-memory-scenarios.mjs`，与性能代理殊途同归的独立实现）改用 fmId 节点身份经 `window.flyMindTopicEditor.graph` 原生几何命中，不依赖标签文本；含编辑失败样本采集与编辑后 XML 哈希证据。
- 快速冒烟已验证机制端到端：编辑 19 周期 19/19 保存就绪、导出 5/5 成功（65-181ms 受理）、零外部请求；冒烟不代表正式时长证据。

### 5.4 容量与取消

- 持久队列准入上限已实施并审查：workspace 16 / store 64（queued+running 同事务计数），超限返回 429 `EXPORT_QUEUE_FULL`；幂等重放先于准入应答，不占用队列深度；`tests/native-exports.test.ts` 覆盖。
- 客户端导出控制器：成功缓存 LRU 32、未确认提交 backlog 128（429 `EXPORT_REQUEST_BACKLOG`）、缓存键含 background/scale；`tests/task-014-export-controller-capacity.test.ts` 覆盖。
- 打开取消：`tests/task-014-open-cancellation.test.ts` 覆盖；正式开图测量中取消场景端到端验证通过（在途 GET 真实 abort、返回仍开文档、无串图）。
- 代理导出容量探针（Windows，进程树口径，非整栈）：5 并发混合图 5/5 成功，peakTreeRSS 609-758MB，排水 p95 约 5.8s；明确不代表应用+网关+Java 整栈。
- 内存准入审查：`server/heavy-work/` runner/resources/memory-profile 维持不变——cgroup-aware 可用内存、deadline/cancel/pressure 分层预算正确，无需求变。
- Windows 开发机 2026-12-12 曾因并发构建峰值出现 10 项重活测试被准入正确拒绝（`HEAVY_WORK_MEMORY_LOW`），内存回落后同一树 37/37 全过——证明准入按设计保护主机，非产品回归。

## 6 遗留边界与终态结论

**终态（2026-12-13 PM-A）**：内存三场景与容量/取消验收**通过**；开图性能**未达成**——小图冷开两次独立 n=30 测量一致未达 1000ms（1249.7/1209.2ms），复杂图冷开处于 2000ms 边界（1989.5 边缘/2105.2 略超），不能宣称达标。实现侧全部到位（懒兼容/温备收养/取消/有界队列）且回归 95/95；未达标残差为 drawio 引擎在 4 核受限环境的启动下限，非管线浪费。

- 本地固定环境结果不代表生产公网体验；生产 1s/2s 目标仍需上线后验证。测量拓扑比生产更严格（服务端与浏览器共享 4 核、探针瞬时点击无人类停留），真实体验可能优于测量值——dwell 停留敏感性分析列为后续可选验证，不影响当前结论方向。
- stencil/mxgraph 文档的懒兼容路径有协议级测试与失败回退保护，但未做逐形状视觉回归。
- Windows RSS/PrivateBytes 仅为参考证据，正式口径以 Linux cgroup 为准。
- 内存测量未含导出后静置观察窗；编辑期 +1.52MB/分缓涨在 30 分钟窗口内无法区分封顶驻留与慢泄漏，外推 6.7 小时连续编辑才触及预算，列为观察项。
- 整栈（含云端网关/Java 控制面）1GiB 验收属生产范围；本地拓扑已显式声明边界。
