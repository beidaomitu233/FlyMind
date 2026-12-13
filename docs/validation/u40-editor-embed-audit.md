# U40：真实 editor 嵌入配置只读审计（2026-11-03）

范围为本地固定 draw.io 31.5.3 与生产 `NativeDrawioRenderer`；未接触生产、启动浏览器或改变产品代码。此文是实验方案，不是性能或输出验收。

## 已确认的加载边界

- renderer 使用 `drawioHostURL`：`embed=1`、`configure=1`、`offline=1`、`local=1`、`ui=min`、`sidebar=0`、`format=0`；只有在模型明确不启用公式时附加 `math=0`。现有页面外联阻断、固定字体和编辑器 XML/业务/几何验证不应改变。
- 固定 `App.js` 的插件加载条件要求 `offline != 1`，因此当前 `offline=1` 已跳过此插件加载分支；`Init.js` 同时禁用在线 picker、Google、Dropbox、OneDrive、GitHub、GitLab、Trello 和 Microsoft 365。显式增加 `plugins=0` 对该分支预计无变化，不能据此宣称省内存。
- 正常非 dev 启动固定由 `bootstrap.js` 加载 `app.min.js`（本地 9,772,826 字节）；仅隐藏侧栏、格式面板或改 URL 中的常规 UI 选项，不会从该 bundle 卸载代码。`serviceWorkers: 'block'` 已在浏览器上下文启用；公式文档和形状资源不能为省内存而禁用。
- 现有 `sidebar=0`/`format=0` 不等于全部编辑器 UI 没实例化。`ui=min` 的构造和页面尺寸、可编辑状态会影响其他分支，需要观察而不能推测省下多少内存。

## 候选与风险

可作**隔离研究**的单变量是仅给后台 renderer 的 editor URL 添加 `chrome=0`，不改变用户工作台。它是固定源码内的 chromeless 参数；但不能当成纯隐藏工具栏：`App.js` 会改变 `new Editor(..., editable)` 的参数、App 的 lightbox 选择；`Minimal.js` 会停止 minimal 主题初始化。由此可能影响模型加载、视图变换、边界、样式和原生 export。此模式虽然仍加载原 `app.min.js`，能否正确响应现有 `configure`/`load`/XML/PNG/SVG 请求、能否降低 cgroup 峰值均未知。`lightbox=1` 还会强制 `chrome=0` 并引入更多 lightbox 行为，不能视为同义或自动采用。`embedInline=1` 会改为 sketch UI 并强制字体预取，也不适合作为单变量。

先保留现状：既有受控真实 editor 小图在 704 MiB 无交换容器的 560 MiB 监督下，已在绘图阶段取消，未得完整输出；故直接运行两个完整对照很可能都无法完成，不能以失败前片段证明等价。待能在预算下取得基线后，以同编译源码的只读、固定 SHA 临时覆盖文件单独加参数，每次新容器串行比较小图、技术图和公式/图片/HTML/shape 等样本；保留 cgroup current/peak/OOM、sandbox 参数、资源请求及浏览器树退出证据。两侧均须比较真实 XML 业务与几何签名、原始/封装 SVG 及 PNG SHA 或像素、尺寸/缩放、错误和超时取消清理、外联/font 校验；再通过真实 MCP/完整应用预算验收。某样本失败即记录失败，不放宽 512 MiB 准入、128 MiB 压力保护或 560 MiB 监督线。

## 已排除的低收益调整

- 交换 SVG→PNG 导出顺序会改变两种请求同时失败时的错误优先级，并让 PNG base64 在 SVG 期间驻留；已有真实 editor 小图/技术图原始 SVG 分别仅 6,271/88,194 字节（`u40-renderer-lifecycle.md`），难解释数百 MiB 峰值，暂不改。
- 每次封装前无条件关闭浏览器虽然可减少浏览器与 SVG worker 重叠，却不会影响当前已在绘制阶段触发监督的瓶颈，并会损失短间隔浏览器复用、引入额外清理失败和冷启动。当前低余量下的有界提前关闭及并发 fence 保留。

## viewer 与 editor SVG 调用差异及隔离探针

固定 editor 的嵌入协议 `EditorUi.js` 的 SVG 分支将 `mxSvgCanvas2D.prototype.foAltText` 设为 null，创建 `graph.createSvgImageExport(false,false)`；在 `getSvgWithFontLookup` 内调用 `graph.getSvg(bg,scale,border,null,null,null,null,imgExport,null,graph.shadowVisible||data.shadow,null,'auto')`。然后按需加 shadow，以 `embedFonts=false` 添加字体 CSS，调用 `editor.convertImages`，最后以 `mxUtils.getXml` 序列化。当前 viewer 探针调用 `graph.getSvg('#ffffff',1,8)` 后直接序列化，缺少上述明确 theme、字体 CSS、图片转换和 shadow 等步骤。固定源码的 `Graph.getSvg` 在非空 theme 下会增加 `color-scheme` 样式；此前保留的 editor 原始小图和技术图各有一个 `@font-face` 和一个 `color-scheme`。因此两条路径确有可定位的构造差异，但不能认为这就是历史 SHA 差异的唯一原因；历史两个 viewer 比较的背景和 scale 参数本身也不一致。

`scripts/probes/cdp-editor-svg-path.mjs` 与对应测试实现单页、固定白底/比例 1/边距 8 的独立诊断：按 vendor 调用顺序产生候选 SVG，恢复原图启用状态和全局 `foAltText`，比较捕获前后模型；图片转换仍走原有资源拦截。`-CdpViewer -EditorSvg` 在已有限额探针中先捕获旧 viewer SVG/PNG，再获取候选 SVG 并走原字体 worker，校验旧 SVG、PNG 和模型摘要，输出两种 SVG 摘要。无浏览器 41/41 通过，包含两种固定样本模式的传输和尺寸失配拒绝。

固定小图隔离运行 `output/u40-memory/linux-viewer-cdp-viewer-editor-svg-2.log` 成功，cgroup 峰值 436,150,272 B，无 OOM，监督器确认进程树清理；原始候选 SVG 为 6,271 B、SHA-256 `799540d5e298075096e52c923cf676bcac5e4bdcff9545ceccf17132f4583ca9`，与此前 **Windows** 真实 editor 同一合成小图的原始 SVG 摘要一致。本次 viewer 在 **Linux**，该单样本跨平台摘要一致是明确的字节证据，但不是同环境、其他文档或完整 editor 的等价验收。原始旧 viewer SVG 5,951 B、SHA `bd2fe288a92e3daad865cd7cc124c9e27169829bac2020c2b5a5aca1ff0a25c6`；新 SVG 经原字体 worker 后为 675,196 B、SHA `86751ca753f1611decbe2edf284623d98818cac6e059388fd55cc438d7e0ee92`，并没有与相同版本的 editor 封装结果比对。PNG SHA `66724684cd8df55e0a4cb3faa229081d8dbd863e38b53e0d9daafb81e832706a`、捕获模型 SHA `e9a83af7c786ee4007b0b114f962fd36c0de90961f41176b6b13e7ed4536be6e`、恢复 XML SHA `3836e4507723224331de91efe4fad7d22f82211e9528e6b4c1a2276802d97129` 均与先前 Linux 固定 viewer 样本一致；这三项不是 editor 对照。历史 Windows editor PNG SHA 为 `625a2bea2889531374b2496b84804ce0d43fd3ca7c76aba1ffdc357e77e9489c`，与本次不同，操作系统、调用及字体路径都有差异，不能推断原因或声称 PNG 等价。首次 Run 1 在普通沙箱因无法连接 Docker 未进入容器，日志为空，不能计为一次浏览器测试。

下一项最小保真度测试使用同一探针的固定技术图：`powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpViewer -Technical -EditorSvg -Run 1`。固定技术图 1842×1568、约 289 万像素，低于探针 2048×2048/400 万像素上限；历史 Windows editor 原始 SVG 为 88,194 B、SHA `c90477bb67273535aae5eccd7b48e516c29cbd14e87eec792aa9321bc27f9da1`。该图含 HTML 标签和技术图标，可对比候选 SHA，但即使匹配也仍是单样本跨平台证据。原同类 Linux 技术 viewer 的一次峰值 525,139,968 B，距 560 MiB 水位约 59 MiB；新增第二次 SVG 导出可能导致水位取消，按原门槛和清理规则执行，不放宽。

上述固定技术图 Run 1 已完成：`output/u40-memory/linux-viewer-cdp-viewer-technical-editor-svg-1.log` 返回成功、cgroup 峰值 516,362,240 B、无 OOM，监督器确认清理。Linux viewer 按 editor SVG 步骤生成的原始 SVG 为 89,884 B、SHA `76f7e4bfab8cf3902bd8b2562163f6164daa90c36d5c9f6c06805b0a99fe06e2`，与历史 Windows editor 基线 `c90477…` 不一致；PNG SHA `8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb`、捕获模型和恢复 XML 与此前固定 Linux viewer 相同，并非 editor PNG 或 editor 原生 XML 等价证明。结果跨操作系统，不能先认定差异来源。

下一项诊断在浏览器完全关闭后，仅读取绑定到容器的固定合成 Windows 技术 SVG；长度、SHA、句柄和路径均经验证，使用 DOM 逐位置生成有限的节点/属性类别、数量和差异值摘要，不输出原始 SVG、属性值或图中文字。插入节点可能造成位置差异级联，报告须结合路径与组计数解释。首次 `-EditorSvgCompare -Run 1`（`output/u40-memory/linux-viewer-cdp-viewer-technical-editor-svg-compare-1.log`）在浏览器退出后比较启动失败，峰值 524,623,872 B、无 OOM、监督器确认清理；SVG 生成成功，但结构比较、模型恢复和字体 worker 未完成。静态检查确认资产预检将句柄读至 EOF，随后 `readFile` 从该偏移读取；相同调用顺序在无浏览器的合成临时文件测试中复现，故这是明确的探针缺陷，不改算通过。现用从零开始的显式有界位置读取并重新校验文件长度和 SHA，句柄关闭行为保留，补充 EOF、截断及摘要失配测试；相关无浏览器回归 44/44 通过。修正后的诊断仍在原 704 MiB、零交换、560 MiB 监督和沙箱配置中运行。

修正后的 Run 2（`output/u40-memory/linux-viewer-cdp-viewer-technical-editor-svg-compare-2.log`）成功、峰值 521,527,296 B、无 OOM、清理确认；位置比较访问 835 个节点，记录 456 处差异，包括 69 对 rect x/y、45 处 HTML 文字 transform、45 对 foreignObject 宽高、42 处 div 样式和 28 处 path 数据。节点插入可能引起级联，历史 editor 在 Windows、本次 viewer 在 Linux，不能将差异直接归因于某一原因。两边脚本均构造 `technicalReferenceContent('memory-technical')` 并以白底、1 倍、边距 8 导出，尺寸均 1842×1568。当前源码编译该 fixture 的 XML 为 85,521 B、SHA `7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980`，与 Linux probe 的固定输入相符；历史 Windows 运行没有保存原始输入 XML 或其 SHA，不能证明两次输入字节相同。

对固定合成样本差异中的数值摘要做有界反查：前 32 例中的 18 个 x/y 项全部找到对应值，x 差分分别为 -0.88（7 项）、-1（3 项），y 为 +0.3（7 项）、+1（1 项），不能解释成单一平移。45 处 viewer 文字 transform 摘要对应 `scale(0.9999999999999999)`，相应 foreignObject 为 101%，历史 editor 为 100%。固定 `mxSvgCanvas2D.updateTextNodes` 对该 scale 用 `ceil(1/min(1,s)*100)` 设置宽高，能解释此特定数值差异；不能据此解释其余位置或内容差异。

源码显示 GraphViewer 初始设置 zoom=1，但过宽图可能经 `positionGraph → fitGraph → graph.fit` 缩小视图；SVG 导出会先按 `scale/view.scale` 缩放 canvas，shape 绘制再乘自身 scale，浮点运算可能产生上述值。隔离探针已增加仅技术样本启用的 `-NormalizeView`：调用原厂 `view.scaleAndTranslate(1,原x,原y)` 并重算，生成 SVG 后恢复原 scale/translate；模型字节、尺寸、属性状态或恢复不符即拒绝，记录前/中/后的有限数值和结构差异，不修改 SVG 数值或正式产品。fake 边界与传输测试等 47/47 通过。命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpViewer -Technical -EditorSvg -EditorSvgCompare -NormalizeView -Run 1`，使用相同内存和沙箱保护。

该 NormalizeView Run 1 已完成（`output/u40-memory/linux-viewer-cdp-viewer-technical-editor-svg-compare-normalize-view-1.log`）：峰值 519,475,200 B、无 OOM、清理确认；view 从 scale `0.9759036144578314`、translate `(-55,-16)` 暂时设为 1 后精确恢复。候选原 SVG 为 87,639 B、SHA `06fcad75975c2943d67821db3b9ccb9b631a02c35216ae15551533b0f5932b29`，不同于 Windows editor 的 `c90477…`；位置式差异由 456 降到 238，45 处文字缩放和 45 对 foreignObject 宽高差异消失，坐标、路径及文字差异仍在。PNG、捕获模型与恢复 XML 仅与此前 Linux viewer 基线一致，不是 editor PNG 对照。对首 32 条已记录的 x/y 差异摘要逆查：16 个 x 均为候选相对 Windows +0.1，15 个 y 均为 +0.3，另一个 text y 为 +1；这些只是有限样例，不能代表全部 238 处，也无法排除历史输入版本或系统差异。

历史记录只保留前 32 条差异的摘要，没有保存 Linux 候选原 SVG，无法无浏览器恢复其完整原文并做全量分析。受控合成样本捕获模式 `-SaveSyntheticSvg` 仅当生成 SVG 长度和 SHA 与上述已验证固定样本完全相同时，浏览器关闭后写入新建且空的 `output/u40-memory/synthetic-editor-svg-capture-1/technical-viewer.svg`，不覆盖其他文件；原内存与安全门槛保留。完整真实 editor 在同一系统、使用同一个已固定 XML 和参数的基线仍是判定是否等价的必要证据；它目前在 560 MiB 监督下未能成功完成。

受控捕获 Run 1（`output/u40-memory/linux-viewer-cdp-viewer-technical-editor-svg-compare-normalize-view-save-synthetic-1.log`）成功，cgroup 峰值 526,032,896 B，无 OOM、监督器确认清理；磁盘文件单独核实为 87,639 B，SHA `06fcad75975c2943d67821db3b9ccb9b631a02c35216ae15551533b0f5932b29`。`node scripts/probes/analyze-synthetic-svg-diffs.mjs` 在无浏览器条件下固定核验两份合成 SVG 的长度和 SHA，再以位置配对输出计数和坐标差值，不输出原始图形或文字。28/28 条有差异的 path 在受支持的绝对 M/L/Q/Z 命令集下命令及参数序列相同；108 个 x 参数全部为 Linux viewer 相对 Windows editor +0.1，108 个 y 全部 +0.3。16 个 image 和 8 个 use 的 x/y 差分也全为 +0.1/+0.3。69 个 rect.x 中 63 个为 +0.1，其余 6 个为其他值；69 个 rect.y 中 65 个为 +0.3，其余 4 个为其他值。45 对 foreignObject 的文本内容全部相同；46 对 SVG text 中 45 对内容相同、1 对不同，并有一个 tspan 缺失。12 对 div 样式有差异，涉及 padding-top 9 次、margin-left 4 次。这支持**多数**图元存在统一亚像素偏移的观察，但不覆盖所有矩形、文本与布局，且位置配对可因插入发生级联；不能据此直接修改数值或证明输出视觉等价。

本批全部离线探针与传输测试共 50/50 通过。跨平台比较仍无法区分运行环境、view 状态与历史输入版本的影响；已恢复 XML 只是对真实 viewer 捕获模型的受限一致性检查，不能当成原生 editor 保存。正式引擎未修改，真实 MCP 的复杂图完整受限验收仍未通过。

此方案的可用边界仍窄：viewer 建模和 editor 原生 `getFileData` 不相同。`restoreCapturedViewerModel` 仅允许已列明的文件、页面和模型属性以及受限节点结构；以真实捕获 cell 为输入、逐 ID 比较并恢复缺省属性，再检验资源、业务 hash 和渲染签名。现有六个合成模型复验只证明该集合的模型一致，并不保证未知 shape、字体、复杂 HTML、公式、图片、交互或绘图视觉一致。未来可在证明输入能力集和真实输出一致后对支持的样本使用轻量路径；不满足能力集、恢复或资源证明、遇到未知状态时必须有界清理后回退完整 editor，且完整 editor 在当前受限环境仍可能因内存准入/压力失败，不可冒充成功。完成校验前不接产品。
