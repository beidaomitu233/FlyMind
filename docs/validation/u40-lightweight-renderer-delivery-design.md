# U40 轻量渲染交付方案与阻断条件

状态：2026-11-03，设计与只读审查；未接入产品，未批准发布。目标是在不降低既有绘图能力、输出及安全校验的前提下，降低 MCP 图形导出时的峰值和常驻内存。该方案的能力集合与资源目标均未完成验收，不能据此宣布已满足 800 MiB。

## 现有证据与结论

| 观察 | 可证明的范围 | 不能证明 |
| --- | --- | --- |
| 固定小图 CDP viewer、捕获模型、封装及合成身份 MCP 链曾成功 | 指定样本和隔离拓扑可运行；浏览器树关闭后再封装能正确保持当前进程的字体证明 | 真实 editor、任意图或完整线上拓扑等价 |
| 技术图 viewer 组件在 704 MiB 无交换容器完成 | 固定组件、特定字体与绘制方式可得到 PNG/SVG/模型 | 完整 MCP 复杂图成功；原生 canvas 联调曾触发 560 MiB 监督 |
| editor 风格 SVG 步骤后，小图原 SVG 与历史 Windows editor 摘要一致 | 同一合成小图的一次跨平台字节对照 | PNG、复杂图、历史输入 XML 或其他模型等价 |
| 技术图临时将 view scale 归一化后，位置式差异 456→238 | 定位到部分浮点和视图状态差异；多数图元存在相同亚像素偏移 | 全图可统一平移、文本可忽略或 viewer 可直接取代 editor |
| 截图方式的固定技术 PNG 与 native canvas 有 1,971 个不同像素 | 对该样本的两种绘制方法不完全相同 | 截图可作为等价替代 |

量测、原始日志和跨系统/输入版本限制见 `u40-status.md`、`u40-editor-embed-audit.md`。组件峰值不能与用户监控口径不明的 1.06 GiB 直接比较。严禁以降低 512 MiB 准入、128 MiB 压力保护、560 MiB 测试监督水位、禁用 sandbox 或缩放/删减输出冒充通过。

## 推荐结构

1. 继续使用既有导出任务、快照、租约、deadline 和制品登记。每次导出先创建不可变快照；判别器只读取该快照，结果与具体 XML 摘要、渲染选项和固定 draw.io/Chromium/字体供应绑定。主应用 UI 与内容/渲染分层保持不变。
2. 判别器返回 `supported`、`unsupported` 或 `invalid`。只有对已验证能力闭集能给出完整正向证明时进入轻量路径；未知语法/资源/形状应为 `unsupported`，交给现有 editor；原有非法或危险输入仍报原有错误，不转换成回退成功。不能以“校验成功”“形状数少”或已恢复 XML 推断画面可渲染。
3. 轻量路径使用固定版本、sandbox 的 Chromium 与受限页面；无权访问互联网或任意本机文件。CDP 应限定命令、消息大小、会话、frame、目标与允许 URL，校验真实浏览器版本，不能将目前仅针对固定样本的探针直接当通用客户端。未获允许的请求、意外 frame/target、页面错误和资源加载失败均终止，不作静默替换。必须兼顾 Windows 进程树清理及 Linux 容器验证。
4. PNG 优先复用固定 vendor `exportToCanvas`、原字体及背景/缩放/边距和完整尺寸/字节校验。截图、改变编码/字体载入或压缩结果只有在对应能力集合内经真实 editor 差分证明后才可考虑；当前技术图截图已有像素差异，不满足本期等价标准。
5. SVG 对齐固定 editor 的 `createSvgImageExport`、字体查找、`getSvg` 参数、shadow、字体 CSS 和图片转换顺序，之后仍使用原 SVG 字体 worker、固定 SHA 供应、安全/外联/几何与尺寸校验。临时调整 view 的实验仅定位差异，不是生产修复；不通过改写 SVG 坐标隐藏差异。字体分片必须对当前输出实际文字、样式及字符覆盖给出证明，涉及复杂文字或不可安全提取时使用原完整字体回退，不能把固定样本的分片列表作为通用规则。
6. 可编辑 XML 必须来自实际加载后的 viewer 模型捕获。仅在 `restoreCapturedViewerModel` 限定的结构、属性和同级顺序等检查全部通过后，恢复可证明的外壳/属性并再次执行资源安全、业务 hash、渲染签名及几何样式校验；不得直接把输入 XML 冒充捕获结果。即使模型一致，也不能由此推断 PNG/SVG 像素、公式或外部资源正确。
7. 子进程方案须在进程与浏览器树实际退出并确认清理之后，再在父进程恢复模型和调用原 SVG worker；同进程方案须先有界关闭浏览器树、再运行同样的工作。两者只能根据真实全链路内存和体验证据择一，目前两种原生 canvas 的技术 MCP 探针都未通过监督水位。使用既有 `runHeavyWork` 和同进程真实 proof 转移，禁止序列化、伪造或跨进程恢复 proof。PNG metadata、制品散列和快照一致性继续执行。

## 严格能力识别与回退

能力表应以固定供应版本和测试矩阵为版本化证据，而不是硬编码某些合成图 XML SHA 充当通用产品支持。首批能力范围只能在差分通过后逐项扩张；实际输入不满足某一条，即不进入轻量路径。

| 输入特征 | 首批路径规则 | 必须保留的边界 |
| --- | --- | --- |
| 普通节点、边、分组、手工几何和已验证样式 | 仅放行逐项列入、已与同平台 editor 对照的 shape/stencil、style、label 与几何；手工变更本身不能作为拒绝或自动重排理由 | 不认识的 shape、style key、元数据或模型属性回退 editor；不以 source XML/hash 代替真实捕获 |
| HTML 标签、字体、复杂文字 | 对明确受限的元素、属性、CSS、字体及书写系统逐项验证；默认未知即回退 | 禁止动态 CSS、未知字体、未证实的字体覆盖；保持用户文案和换行，复杂排版未证明时不能声称支持 |
| 公式 | 首片优先回退 editor；在 MathJax 资源和排版、导出等价完成后按特征放行 | 不把 `math=0` 应用于含公式的模型，不丢公式或跳过安全配置 |
| 图标、图片 | 首批仅放行已证实与 editor 等价且经过现有资源安全校验的固定 data URI 类别；图片必须完成原转换与 SVG 离线校验 | 原安全规则本就禁止的外链/危险资源直接拒绝；合法但未知 MIME、背景图或无法证明处理完整的情况回退，仍执行 editor 原安全规则。不能放开网络或剔除图片 |
| 背景、shadow、透明、scale、页面 | 首批只覆盖经对应选项差分验证的组合；探针当前只证明白底/1 倍固定样本观察 | 其他选项回退现有 editor，既有自动预算和文档外观保持 |
| 手工 XML、未知或扩展 shape | 保留当前 editor 路径和输入安全检查 | 模型恢复白名单通过也不等于 viewer 支持；不得静默用通用矩形替代 |

回退必须在轻量浏览器/子进程已退出、相关资源和任务已静止后，使用同一不可变快照、同一绝对 deadline 和原有准入进入 editor；不得创建第二个导出任务或重复写入。轻量路径事先判定 unsupported 或能力检查/模型恢复明确不支持时才允许回退。取消、超时、资源安全问题、数据损坏、内存压力、结果不一致及清理不确定不得转成重试/继续交付；清理不确定须保留队列隔离并停用该路径。若 editor 本身因内存保护无法启动或完成，必须返回真实资源错误，不能声称所有功能已在 800 MiB 可用。实际规则须定义轻量启动前后的资源释放与回退错误优先级，并覆盖并发、调用方取消、排队期间取消、重试及租约失效。

## 最小可实现切片与上线阻断

**切片 A：不接产品的可审核实现。** 在独立模块中构建正向能力判别器、受控 viewer 执行/资源供应、真实模型恢复和现有 worker/制品接口，先支持一组明确的普通图形及技术图示例；增加伪浏览器/受控子进程测试，覆盖非法输入、能力边界、消息越界、资源泄露、并发和取消。该切片不设置生产默认，也不声称节省内存或适用于全部历史图。

**切片 B：同输入的双路径验收。** 在相同操作系统、固定版本、相同 XML 摘要、相同字体/资源和参数下，以真实 editor 与轻量路径分别生成 PNG、原始/封装 SVG 和原生 XML。至少覆盖小流程、复杂技术图、中文及长文字、手工移动/大小/颜色/折线、SVG/data 图片、透明背景与多 scale；公式、外链/未知 shape 各有明确拒绝或回退例。PNG 应逐像素比较含透明通道；SVG 核验可重开渲染、字体覆盖、图片、尺寸和结构差异；XML 核验业务、图层、同级次序、几何样式、文本及可重新打开编辑。任何差异必须解释并重新评审，不能先设视觉容差当作等价。当前真实 editor 小图在 560 MiB 监督下已中断、没有同环境完整基线，因此这是**实际阻断**；不能取消监督或用跨平台小图摘要取代该基线。

**切片 C：真实 MCP 导出与资源验证。** 通过真实 SDK、隔离身份、正式队列、SQLite/工作区、文件散列与读取，按小图→复杂图→unsupported 回退→取消/超时→连续任务顺序串行验收。须检查 PNG 内联预算、SVG 的受限授权下载、原生 XML 内容和幂等/租约一致性；在没有验证 full Java/数据库的情况下明确称为合成控制面而不是完整产品。复杂技术图原生 canvas 的真实 MCP 隔离探针目前被 560 MiB 水位取消，这是第二个**实际阻断**。

切片 B/C 中任何质量、安全、残留进程、proof、deadline、内存或资源门槛失败都不切换默认引擎。unsupported 回退还须在同预算、剩余时限和原有 editor 准入下真实完成，否则只证明了失败可控，并未完成“保留绘图”。如果修复这些阻断需要资源架构改变，先提出具体同源/同拓扑方案并测量，不能将小图试验或截图路径拼装为生产实现。

## 有限内存测量计划

- 每轮仅一个重型浏览器/容器测试，测前确认其他测试/自有子进程退出；无生产地址、用户数据、远程写入或并行压测。隔离 Linux 使用已核验的非 root、固定 sandbox、704 MiB cgroup、零交换、560 MiB watchdog，保持应用 512/128 MiB 准入/压力保护；采样式监督可能越线，应记录实际峰值与处理结果。
- 每轮记录输入 XML SHA/图规模、选项、构建和固定供应 SHA、容器与浏览器版本、冷/热状态、成功或错误、PNG/SVG/XML 摘要及像素对比、cgroup current/peak/anon/file/shmem、OOM 计数、各进程树、关停与 quiescence。记录测量环境及 watchdog 开销，不能将共享 RSS 相加当真实总量。
- 对照按一个小图和一个复杂图先后执行，每个测试设事先明确的成功/失败判定；在有可用同环境基线且资源安全时再做少量重复、连续图及异常清理，报告范围和每次完整日志。没有新假设或可能改变决策的证据时，不继续增加探针。
- 704 MiB 容器不是整机 800 MiB 证明。完整交付门槛还需在隔离环境同时量测应用、MCP 网关、Java 控制面、数据库、容器/宿主及其它必需服务的**总实际可用内存**，包括冷启动、连续渲染、峰值和退出后的驻留，并明确与宿主/WSL 的口径；超过用户可用内存或缺项均为未通过。不得使用生产绘图或远程部署进行此验证。

## 最小同 Linux editor 基线：CDP 运输评估

不加载 Playwright、通过 CDP 启动同一个原厂完整 editor 有望补齐同系统基线，但目前仅是可实施方案，尚未运行或证实与正式 renderer 等价。独立 Linux 模块样本的空 Node RSS 为约 38.0 MiB，导入 `playwright-core` 后约 118.1 MiB；这约 80 MiB 是一次单模块采样，不可直接视为产品节省量。完整 editor、控制器、字体、浏览器及消息拷贝仍会分配内存，也可能触发现有 560 MiB 监督。

最小探针只接受固定合成小图、固定 XML SHA、白底/1 倍；使用原 runtime 供应校验和本地受限资源路由、相同 `drawioHostURL`、原 `DrawioHostController` 的 configure/load 与 XML→SVG→PNG 消息顺序、相同字体 readiness、输入/捕获业务与渲染签名、外联与错误、PNG 预算和原 SVG worker。浏览器树完全退出并确认后再运行封装；固定输出同时记录 PNG/SVG/XML SHA、尺寸与验证结果。不得从会静态导入 Playwright 的正式 `renderer.ts` 直接导入；使用 Node 22 模块守卫禁止传递依赖加载 Playwright，单独镜像 host 页面或 PNG 解码时必须逐项对照正式源码与负向测试，不能因此跳过任何资源/格式检查。

现有 `createFixedViewerSession` 不能直接使用：它将所有子 frame 拒绝、只允许固定 viewer 路由，也没有支持 editor 消息绑定所需的主 frame 身份验证。应新增探针专用受限 session，继续复用 CDP 管道、消息解码、事件/响应限额、请求拦截、取消和 watchdog；仅允许一个受验证同源 editor iframe，记录 `Page.frameAttached/frameNavigated` 与 `Runtime.executionContextCreated` 关联。绑定事件必须来自唯一的主 frame 默认 context，主页面还需验证 iframe 消息的精确 origin 与 source；其他 target/frame/context、意外网络、页面错误、响应失配、超限或清理不明一律失败。真实字体检查应在已验证的 editor frame context 内执行，不用主 frame 的 `document.fonts` 代替。fake CDP 先覆盖这些拒绝、等待、超时和迟到事件，再安排一次小图受限运行。

浏览器 argv 也必须审计：当前 CDP viewer 探针的启动选项与历史 Playwright editor 实际 argv 不完全相同（例如 scrollbars、blink-settings 和部分默认特性），应在固定版本下逐项对照并重放所需的原参数，1800×1200 视口与 font/device scale 保持一致；任何 sandbox 禁用参数禁止。限额继续为 704 MiB、零交换、560 MiB 监督与应用 512/128 MiB 保护，完整记录退出原因、OOM、实际峰值及进程树清理。若不能在安全预算下完成则如实记失败，不调低门槛或重复试错。即使成功，结果首先只是“CDP 驱动的完整 editor”同 Linux 基线；其与现有 Playwright renderer 的运输和输出差异仍需证明，不能据此声称产品或整机已达标。

固定小图的独立探针已准备，未接入产品且**尚未运行浏览器**。其 host HTML 与正式 renderer 源码字节一致；显式启动参数与 `linux-native-render-tracked-cancel.log` 历史主浏览器 46 项参数逐项一致，运行时再检查 `/proc` 实际 argv、版本、父进程、禁止参数、外层 seccomp 与 no-new-privileges。CDP session 限制唯一主页面及同源 iframe、绑定主 context、frame origin/source、来源与消息上限，复现 Playwright 的 service worker 注册阻止；保留原控制器、字体检查和捕获 XML 验证后才导出 SVG/PNG。资源使用原 `checkRuntimeAssets`/`runtimeAssetsRouter`；Node 22 preload 禁止任何 Playwright 加载，若其传递依赖意外导入 Playwright，记录失败而不放开守卫。主进程树确认关闭后才启动原 SVG worker 并校验证明；固定合成输入、真实捕获 XML、原/封装 SVG 与 PNG 只写新建的独立目录，不覆盖现有文件。PNG 在此覆盖正式 renderer 的签名/IHDR 和像素预算检查，尚未运行 artifacts 层的 sharp metadata 校验；后续离线对比仍应完整解码。

fake 协议、来源伪造/外联/错误/格式失配、先验证 XML 与尺寸、PNG 解码差分、host HTML 和受限文件写入等无浏览器测试 12/12 通过，PowerShell 启动器语法检查通过。真实 CDP frame/context 事件顺序、原资源的运行时依赖和完整内存峰值仍需实测。主代理若安排单次串行验证，命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -Run 1`；日志 `output/u40-memory/linux-viewer-cdp-editor-1.log`，成功制品目录 `output/u40-memory/cdp-editor-fixed-small-1/`。现有日志或目录存在即拒绝；失败后保留所有记录，不假定已成功。

该完整 editor Run 1 的实际结果是 `output/u40-memory/linux-viewer-cdp-editor-1.log`：在 `editor-start` 后、`nativeCapture` 仍为 running 时被 560 MiB watchdog 取消，cgroup 峰值 602,845,184 B，0 OOM、浏览器及进程树清理确认；主浏览器实际 argv 与历史 Playwright 记录匹配。监督是采样式，实际峰值可超过水位。没有产生 PNG、SVG、捕获 XML 或 SVG worker 结果，因此没有同 Linux 参考基线，亦不证明产品等价。监督触发附近一次样本中 Node RSS 约 114 MB、Chromium renderer RSS 约 347 MB（其中匿名约 256 MB）、cgroup file 约 210 MB；不同进程 RSS 有共享部分，不能直接相加。既有记录未将 editor 捕获细分成加载、字体或具体导出阶段，无法认定上述分配属于哪项操作或断言生产故障根因。

`chrome=0` 已审计为**仅后台隔离探针**候选：固定 vendor 源码中它会令 `Editor.editable=false`、触发 `graph.isEnabled()=>false`，并改变 minimal 主题和 App lightbox 初始化；可能改变视图与输出，不可视为纯 UI 隐藏或通用 editor 等价。诊断只给同一个 `drawioHostURL` 追加该参数，保留原有模型决定的 MathJax 参数和相同固定小图、字体、资源、内存/沙箱预算及 XML→SVG→PNG 顺序；图像导出之后另外调用原控制器 save + capture 并验证收到的实际 save XML 与捕获 XML，任一步失败即拒绝结果。此额外 save 验证是诊断，不改变初始图像导出，亦不能证明正式交互式画布可编辑或公式均等价。新增细化阶段用于定位 configure、init、load、字体、XML、SVG、PNG 和 save，未输出文档内容；fake/参数/公式策略回归 14/14 通过。单次实测命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -Run 1`，日志 `output/u40-memory/linux-viewer-cdp-editor-chrome-zero-1.log`，固定合成制品目录 `output/u40-memory/cdp-editor-fixed-small-chrome-zero-1/`；失败或不支持须保留原始状态，不能放宽限额或直接接入产品。

上述 `chrome=0` Run 1（`output/u40-memory/linux-viewer-cdp-editor-chrome-zero-1.log`）实际在 560 MiB 监督水位被取消，cgroup 峰值 604,758,016 B、0 OOM、进程树清理确认。新增细化阶段记录了 configure、init、load、ready、固定字体就绪、XML 验证和 SVG 捕获，随后在 PNG 完成前取消；PNG、save 和 SVG worker 均未完成，未形成可交付制品。原模式 Run 1 没有同样细的阶段记录，不能以两次到达的阶段或单次峰值直接判断 `chrome=0` 更快、更慢或节省内存。

现有固定字体分片证据：小图 viewer 在含 DejaVu 的隔离字体环境中，页面保持完整 OTF、仅 canvas 使用 5 个已核验 WOFF2 时，输出的 270,327 像素与完整 OTF **页面截图**一致；空系统字体环境曾出现标题部分缺字，且这不是完整 editor 的同方法 full-OTF canvas 基线。固定技术图截图与 native canvas 有 1,971 个不同像素。故这些证据支持继续验证一种低内存路径，但不允许把截图、固定字符分片或缺字结果接入产品。

已准备一个更窄的固定小图诊断 `-EditorFontSubset`：其余 `chrome=0` 探针的页面字体仍为完整 OTF、原 XML/SVG/PNG 顺序不变，只在 PNG 时包装真实 `Editor.prototype.exportToCanvas`，给当次 editor 实例临时提供相同固定小图的 5 分片 CSS；SVG 内实际字体 CSS、一次 vendor 调用/一次字体加载和方法、页面字体、实例属性恢复均验证，异常或未证明即拒绝，成功后仍须实际 save 与 XML 校验。Node 读取的每片均由现有清单固定字节数/SHA 核验，完整 CSS 为 669,345 B、SHA `c6ff2582e0af5d0e91792324c92177a261b6f9556d59e817021e50e02fdffdc3`。这些是固定样本私有钩子，并不证明任意字符、公式、原 editor 视觉或通用输入安全；注入前是否已有尚未完成的内部字体加载不能完全证明，期间改变最终 CSS 或状态会被检查拒绝，取消时需依靠进程树实际关闭清除页面状态。fake/原分片供应与协议回归 54/54 通过；该钩子尚未进入真实浏览器。如主代理安排单次实测，命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Run 1`，日志 `output/u40-memory/linux-viewer-cdp-editor-chrome-zero-font-subset-1.log`，仅完整成功后输出至 `output/u40-memory/cdp-editor-fixed-small-chrome-zero-font-subset-1/`。704 MiB、零交换、560 MiB 监督及原 512/128 MiB 保护均不变；即使得到 PNG，也需要与同系统、同输入、同方法的完整 OTF editor 基线比较，而该基线尚不存在。


分片 Run 1 日志 `output/u40-memory/linux-viewer-cdp-editor-chrome-zero-font-subset-1.log`：在浏览器启动前因 `EDITOR_SUBSET_CONFIG` 失败，外部 watchdog 的 `cleanupVerified=true`，探针内部报告 `cleanupVerified=false`，cgroup 峰值 167,751,680 B，0 OOM；这不是绘图运行，也没有生成图像。离线使用与探针同一编译产物和实际字体文件复现：固定输入 XML SHA 为 `c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3`，字体列表只有 Noto Sans CJK SC，5 片 CSS 的实际 SHA 如上一段。失败原因是探针硬编码的摘要在 `261b` 后误写 `8f` 而实际为 `6f`，并非观测到字体资源损坏。现已纠正该精确摘要，保留各字体文件的字节数及 SHA 校验；新增实际编译 fixture、字体与负向资源的无浏览器预检回归。原先内部清理标志只有创建 profile 后才会尝试确认，无 profile 的预检失败因而漏记；现只在 cgroup 验证已完成时检查进程树，验证成功才设置为 true，失败日志原样保留。当时探针尚未再次运行，不能由离线回归推断 Linux 容器渲染成功或等价。


固定小图分片 Run 2（`output/u40-memory/linux-viewer-cdp-editor-chrome-zero-font-subset-2.log`）在 704 MiB cgroup、无 swap 和原 560 MiB 采样监督下完成：峰值 512,241,664 B，0 OOM，probe 与外部 watchdog 均确认进程树清理，浏览器退出码 0；configure/load、字体就绪、XML、SVG、PNG、save 和 SVG 字体封装均完成。PNG 阶段的钩子证据为 vendor 调用 1 次、字体加载 1 次、CSS 验证 1 次、恢复成功及页面字体未变。实际制品位于 `output/u40-memory/cdp-editor-fixed-small-chrome-zero-font-subset-2/`：input XML 2,846 B / SHA `c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3`，捕获 XML 3,296 B / SHA `b9b0e52a29c651120a805892e765994b5aff812a6209e771220ccecec55e1f31`，原始 SVG 6,271 B / SHA `799540d5e298075096e52c923cf676bcac5e4bdcff9545ceccf17132f4583ca9`，PNG 24,009 B / SHA `66724684cd8df55e0a4cb3faa229081d8dbd863e38b53e0d9daafb81e832706a`。原始 SVG 与先前固定小图 viewer 使用 editor SVG 步骤的记录 SHA 一致；两个分片 Run 各自结果必须区分，Run 1 并未启动浏览器。

离线比较命令 `node --max-old-space-size=64 scripts/probes/compare-fixed-editor-baseline.mjs` 只读取固定合成文件，并限定文件字节数、SHA 和 753×359 像素，不启动浏览器或容器；64 MiB 是 Node JS 堆上限，并非整个进程 RSS 上限。日志 `output/u40-memory/fixed-editor-viewer-offline-compare-1.log` 和 `fixed-editor-viewer-offline-compare-2.log` 均保留；第二次为增加文件读取前的有界长度检查后的验证，exit 0。实际 editor capture 和输入 XML 的业务 contentHash 均为 `c883a576c78cd485b000b1f61c20e67ed4b1862a043e2e9fc5c1b60e6057c102`，drawioRenderSignature 的 SHA 均为 `185763f79856eaf3603d836c303fff2c8145011d75eeffd9f2d3639812762230`。这说明这些签名在该输入与捕获间一致，并非 XML 字节完全一致或所有可编辑功能已验证。

使用实际 sharp 0.35.5 / libvips 8.18.7 将本轮 PNG 和保存的 `viewer-product-native-subsets-western.png` 完整解码为 RGBA，270,327 个像素差异为 0；两个 PNG 文件 SHA 也相同，并与先前 CDP viewer 日志 PNG SHA 一致。旧 viewer 恢复 XML 未找到，旧日志只提供恢复成功与 XML SHA `3836e4507723224331de91efe4fad7d22f82211e9528e6b4c1a2276802d97129`；当前恢复实现要求恢复结果与输入业务及渲染签名一致，但无法离线直接重算该历史文件的签名，历史日志也未单列输入 XML SHA，故不声称对两个实际捕获 XML 作了直接签名比较。以上结果只覆盖此小图、chromeless editor、固定字符分片和该 Linux 运行；完整 OTF canvas 的同方法基线、复杂图、公式、图片、手工编辑、其它字体及整机 800 MiB 占用仍未证实，不构成产品等价或接入依据。

为判断保留原 editor 配置的可能性，已准备一个只针对固定小图的后续对照：在分片 Run 2 的相同路径上去掉 `chrome=0`，继续使用 5 片 CSS、同一输入与原 XML→SVG→PNG→真实 save/capture 验证、原 SVG 封装、资源、字体、网络、sandbox 与 704 MiB / 零交换 / 560 MiB 监督及 512/128 MiB 防护；两个分片模式都强制 save 验证。增加的模式判断、fixed 字体供应、协议与拒绝 fake 测试 17/17 通过，启动器语法检查通过；没有启动浏览器。后续由主代理确认无并发负载后执行 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorFontSubset -Run 1`，将写入新日志 `output/u40-memory/linux-viewer-cdp-editor-font-subset-1.log`，仅成功后输出新目录 `output/u40-memory/cdp-editor-fixed-small-font-subset-1/`；执行前两路径均不存在，启动器拒绝覆盖。Docker 访问需要可用的 Docker 守护进程，普通沙箱曾被拒绝，权限问题不应通过改变资源限制解决。此对照仍是单个固定合成小图的分片诊断，不是原完整 OTF 的基线。


原 editor 配置加 5 字体分片 Run 1（`output/u40-memory/linux-viewer-cdp-editor-font-subset-1.log`）经 `editor-configure`、在 `editor-init` 前被原 560 MiB 监督取消，峰值 608,624,640 B、0 OOM、内外进程树清理均确认、browser exit 0；XML/SVG/PNG/save 均未完成。分片仅在 SVG 之后的 PNG 阶段安装，此轮未进入该阶段，不能称为字体分片导出失败。尽管上一轮 `chrome=0` 分片小图成功，两次是独立单次采样，不能由此断言 editor 配置导致内存差异或建立性能因果，亦不能认定小图外的功能和产品满足预算。

### 后台 `chrome=0` 的交付验证门槛（尚未完成）

前台必须继续使用现有可编辑 editor 配置和交互，后台候选只消费不可变快照；对真实创建、拖动节点、连线、撤销/重做、保存、重开、并发远程更新与导出交错，在同一文档/隔离身份上核对快照版本、租约、写入顺序、UI 状态和端到端延迟。验证后台切换、失败、取消及资源压力均不修改正在编辑的画布、当前工作区或用户文件，也不阻塞已有前台交互；需要真实产品链路而非仅 probe。

同一 Linux、相同供应和字体、输入 XML、选项及输出契约下，与原 editor 同方法的 PNG、raw/封装 SVG、捕获和 save XML 对照；核对完整像素、视觉与节点/边/父层顺序、标签、样式、手动几何、路径点和业务摘要，必要时记录明确且事先批准的像素容差及差异原因。样本至少覆盖小图、固定复杂技术图、各种图形和未知形状、分组/泳道/折叠/层、自由文本、旋转缩放、跨页与透明背景等已有合法能力，覆盖中英文、变音组合、符号、替代字体与字重；公式含 MathJax 开关、上下标、分式和错误表达式；图片含项目安全规则允许的嵌入位图、固定图标、大小边界与嵌入导出。对外部地址、活动 HTML/CSS、损坏图片、未知资源和字体必须维持原安全校验与错误语义，不能以屏蔽资源通过测试。覆盖 scale/border/background/transparent/embed 等现有选项及最小/最大尺寸、像素、输出、超时、取消和错误；任何当前实现不支持的参数以实际接口契约为准，不扩大支持声称。

一般输入的分片仅作为未来设计：对经现有安全校验的不可变 XML/模型，谨慎解析可见文本、HTML 实体、换行、字体/字重及变换，综合 vendor 生成的标签、回退字体和 MathJax/图标所需 glyph；只对已证明可完整确定的能力闭集，根据经过 SHA/大小和 `unicode-range` 核验的清单选片，确认实际字体 cmap 覆盖与浏览器渲染能力，而不能只依赖 Unicode range 或 `document.fonts.check` 推断字形正确。组合字符、合字、复杂脚本、文字变换、动态内容、未知字族、公式/图片里文本和系统回退等不确定时使用原全字体、原 editor 路径；不得静默缺字或缩小原输入能力。验证选片总字节、内存和 PNG/SVG 输出预算与副作用隔离，文件损坏、字体覆盖无法证明、资源异常、取消/超时则及时中止候选、释放完整进程树，在剩余期限及原 512/128 MiB 准入允许时回退原路径并保留既有结果/错误语义；若原路径本身无法在预算完成须如实失败，不能声称绘图保留。不能凭固定样本哈希或此计划直接允许任意用户输入。

真实验收还需按同一预算串行记录冷/热、重复与连续请求、失败后清理和并发取消，检查浏览器/Node/worker、共享字体、队列及 MCP/控制面/数据库总可用内存；704 MiB 容器峰值不能代替整机 800 MiB 验收。固定小图缺少同系统完整 OTF 原 editor 基线，复杂图以及上述矩阵均未验证；此阶段不接产品。


已准备 `chrome=0` 复杂技术图的单样本隔离 editor 探针，未运行浏览器、未接产品：复用现有固定技术业务内容、编译 XML 85,521 B / SHA `7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980`，182 个固定字符覆盖的 14 片资源经清单字节数与 SHA 校验后形成 1,828,545 B CSS / SHA `339ac7f4f578c5d2f28275dd421d4c923f37b794342d618cebde58c4e18d6e02`；只在 PNG 阶段临时使用，页面保持原字体，仍通过真实 editor、捕获 XML 的业务/渲染签名、原 SVG/PNG、save、封装和安全检查。单次 CDP 消息限额仍为 2 MiB，无浏览器测试实际构造含完整 CSS 的 JSON 命令并确认其未超限；输入/capture、输出及 PNG/SVG 上限均不放宽。真实编译 fixture、资源核验和负例、fake 协议/恢复共 18/18 通过，PowerShell 和 Node 语法检查通过。此前 viewer 技术图峰值与小图不同，editor 加载和更大的 canvas 仍可能达到水位；此测试的成功/失败只说明该固定样本。

若主代理确认无其它重负载，单次串行命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Technical -Run 1`，日志 `output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-1.log`，仅完整成功后将制品写入新目录 `output/u40-memory/cdp-editor-fixed-technical-chrome-zero-font-subset-1/`；执行前二者不存在且禁止覆盖。仍为 704 MiB cgroup、无 swap、560 MiB watermark、512 MiB 准入、128 MiB 压力保护、非 root、sandbox，固定供应只读挂载；普通沙箱曾无法访问 Docker。不能凭测试放宽任何限制或引申为复杂图普遍支持。


复杂 editor Run 1（`output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-1.log`）未启动浏览器或 worker：watchdog 命令入口仅接受 `small|complex`，启动器误传 `technical`，在安全预检前返回 `fatal` usage，日志中 `cleanupVerified=false`，没有正常的进程树清理证明或绘图结果。该原始日志和可能创建的空输出目录保留。已将启动器传值和 editor probe 的样本识别统一为 watchdog 既有的 `complex`，复杂内容仍须同时满足 `chrome=0`、固定字体分片与专用环境标志；没有修改 watchdog、内存水位或任何安全条件。新增无浏览器测试直接执行 watchdog 的真实 CLI：`small` / `complex` 到达安全预检，错误值 `technical` 在参数检查被拒绝；测试故意不设置专用容器确认，确保不会启动子进程；再静态核对启动器和 probe 使用同一 token。包含真实资源及协议的回归 19/19 通过。该入口测试不代替实际容器中的完整隔离预检。

修复后若由主代理安排一次串行复测，使用新编号 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Technical -Run 2`；新日志 `output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-2.log` 与目标目录 `output/u40-memory/cdp-editor-fixed-technical-chrome-zero-font-subset-2/` 均预先确认不存在，并继续拒绝覆盖。


复杂技术图 editor Run 2（`output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-2.log`）结果为 `worker-failed` / `CDP_PROTOCOL_FAILED`，并非 watermark 触发：峰值 566,353,920 B（约 540.1 MiB）、0 OOM，已到固定分片安装，PNG 捕获、save 和 SVG 字体封装均未完成。probe 内 `cleanupVerified=false` / `PROBE_TREE_UNCERTAIN`，外层 watchdog `cleanupVerified=true`、剩余进程为空、无强制清理。进程采样在 probe 完成前确有 Chromium 存活；源码显示 client 在协议错误时关闭，再发送 `Browser.close` 会立即失败并被清理代码吞掉，probe 等待后不能确认子进程树退出；外层观察的是 worker 退出及其管道关闭之后，因而两条结果不矛盾。不能把内部清理未证明写成已在 probe 内正常关停，也不能反过来否认外层最终清理结果。

协议错误由 CDP 客户端将帧解码错误、无效响应、事件处理异常统一折叠，现有日志不足以确定实际原因。固定 vendor `exportToCanvas` 会将包含 1,828,545 B 固定分片 CSS 的 SVG 编码为 base64 data URI；仅 CSS 内容转 base64 即约 2,438,060 B，超过本探针入站 2 MiB 限额，如果 Chromium 的 Network/Fetch 事件携带完整 URI，就可能触发该上限，但现有日志并未证明是该事件或该原因。不能用发送 CSS 的命令在 2 MiB 以内推断后续生成 URI 的入站事件也在限额内。

已为探针准备受控诊断：仅在协议错误时记录固定原因分类以及失败前缓冲字节数、当前 chunk 大小和原限额，不记录 URL、内容、数据、消息、错误文本或文档；覆盖帧预算、无效 JSON、无效事件、处理异常的 fake 测试及既有回归 20/20 通过。此诊断不更改帧或资源限额；是否重试由主代理根据决策价值和预算安排。未经再次受控运行不能将假设写成根因，不接产品。


当前 editor 探针继续使用 `Fetch.enable` 的全部请求模式及 `Network.enable`，并对本地 origin、data、blob 做既有检查；没有引入新的 CSP，也没有改为仅 HTTP(S) 过滤，因为静态证据尚不足以证明所有 frame、redirect、失败、file/blob 及外部协议的等价覆盖，且 Network 事件可能仍先携带大 data URI。后续只在实际观察到入站帧超限后评估诊断；当前 2 MiB 帧预算不变。

协议故障清理已在探针中补足：将每次启动的 Chromium 放入独立 session/进程组，核对主浏览器的父 PID、二进制、启动参数、进程组及启动时间，之后若 CDP 关闭未能结束浏览器，依次对经过归属核验的组发送 TERM、必要时 KILL，并等待 child close 及 cgroup/进程命名空间为空；发现额外组成员、主进程身份不符或未完成身份核验时拒绝发送，不将未证明清理记为成功。启动器的 `detached=true` 是本轮相较 Run 2 新增的进程组隔离，浏览器 argv、资源和沙箱参数未变，不能将后续峰值与 Run 2 当作纯诊断打印的单变量对照。fake 验证了优雅退出、TERM、KILL、身份不匹配与 PID 复用拒绝，加上匿名协议分类及原回归共 22/22 通过；真实 Linux 中进程组退出仍须验证，身份未建立或未知成员时仍可能需要外层 watchdog 收尾。

若主代理决定进行一次受控诊断，命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Technical -Run 3`；日志 `output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-3.log` 和目标目录 `output/u40-memory/cdp-editor-fixed-technical-chrome-zero-font-subset-3/` 事先不存在并禁止覆盖。704 MiB、零 swap、560 MiB watchdog 与 512/128 MiB 保护、无网络、非 root、sandbox 不变；本轮输出的匿名 `protocolDiagnostic` 仅含固定分类及字节数，失败仍不记录业务数据。


复杂 editor Run 3（`output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-3.log`）确认协议解码器入站超限：已有 2,068,160 B、接收 chunk 65,536 B，超过当时 2,097,152 B 上限；此前仅基于字体 data URI 的推测仍未证实，因为匿名诊断没有记录消息类型、URL 或内容。运行到分片安装但未完成 PNG/save；峰值 562,135,040 B、0 OOM，probe 的自有组 TERM 完成后内部与外层 cleanupVerified 均为 true（浏览器退出码 143），无须外层强制终止。记录的是该运行、该隔离 session 的观察，不证明所有失败路径清理均已实测。

后续对照仅固定 `complex` 技术图、chrome=0、固定 14 片的独立 editor probe 将 CDP **入站**帧上限设为 4 MiB；小图和其它模式仍为 2 MiB，**出站**仍为 2 MiB，既有 1 MiB URL/binding 检查、安全策略和所有进程/内存防护不变；2 MiB 入站失败不是对该图的功能结论。实际解码器 fake 测试验证恰好 4 MiB 接收、超一字节拒绝、出站超 2 MiB 拒绝、诊断不输出 payload，另验证大 data URL 即便在 4 MiB 帧内仍按原 1 MiB 资源规则拒绝；含固定真实资源、模型和清理/协议回归 24/24 通过。若超限事件是长 data URL，增加帧预算后仍可能受原 URL 限额拒绝；目前不知道帧类型，不承诺 PNG 成功。

单次受控对照若由主代理安排，命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Technical -Run 4`，新日志 `output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-4.log` 和输出目录 `output/u40-memory/cdp-editor-fixed-technical-chrome-zero-font-subset-4/` 执行前不存在，拒绝覆盖。704 MiB、无 swap、560 MiB、512/128 MiB、sandbox/网络策略均不变；此帧改动只用于固定诊断，未接产品。


固定技术图 editor Run 4（`output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-4.log`）到达字体分片安装，之后以 `EDITOR_EXTERNAL_RESOURCE` 失败；峰值 586,317,824 B、0 OOM，内部和外层进程树清理均确认、browser exit 0，PNG/save/封装未完成。此运行越过了 Run 3 的 2 MiB 入站帧阻断，但原始错误代码将 Network URL、Fetch URL/非 GET 和 WebSocket 等拒绝折叠为同一类别，现有日志没有来源或 URL 信息，不能断言是超长 data URL，也不能放宽任何资源规则。

已为固定探针拒绝分支增加匿名诊断：只输出固定来源和原因、有限 scheme 分类、UTF-16 字符数、UTF-8 字节数和 URL SHA-256；不输出 URL、消息、文件内容或请求数据。fake 覆盖长 data URL、外部 HTTPS、WebSocket、非 GET、file 以及长度/哈希准确性和隐私，共同既有清理/协议/边界回归 25/25 通过；原资源判断、4 MiB 复杂图入站、2 MiB 出站、1 MiB URL、网络隔离及其它安全和内存限额均保持。诊断只用于固定合成样本，尚未运行浏览器。

如主代理认为一次串行诊断有决策价值，命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Technical -Run 5`；日志 `output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-5.log`、目标目录 `output/u40-memory/cdp-editor-fixed-technical-chrome-zero-font-subset-5/` 均预先确认不存在且拒绝覆盖；即使得到分类仍须另行评估，不能直接放行资源。


固定技术图 editor Run 5（`output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-5.log`）的匿名证据为 `network` / `data` / `url-too-long`，UTF-16 和 UTF-8 长度均 2,555,194，SHA `af8f1fd81e3d4deca8e2f962a8d18a8da57b16d8ecd54c049ba315dfd28e6078`；此记录没有前缀、frame 或方法，不能仅由它证明该 URI 是 vendor 所生成的预期 SVG。运行到字体分片安装后失败，峰值 580,046,848 B（约 553.2 MiB）、0 OOM，probe 与 watchdog 均确认清理，browser exit 0；PNG/save/封装未完成。

仅对该固定技术合成样本准备了下一步 probe 例外：启动前再次校验 XML 长度及 SHA、chrome=0、真实 save 模式和 14 片 CSS 长度及 SHA；仅在 PNG 请求尚未结束的作用域中，Network/Fetch 的同一已验证 editor frame、GET、`data:image/svg+xml;base64,` 前缀、长度 2,555,194 与完整 SHA 都匹配时，才允许这一条固定 data URL；其余 URL 原 1 MiB 限制、外联与非 GET 拦截、frame/source 校验、4 MiB 入站与 2 MiB 出站帧限制都不变。例外不修改图片内容、不接产品，固定 SHA 绝不用于一般用户输入；作用域在成功、失败或取消时均关闭，并只记录匿名通过计数及 active 状态，不记录 URL。Run 5 未记录 MIME、frame 或方法，故若实际条件不同仍会安全拒绝。

无浏览器的假资源/状态机测试覆盖原有 SVG 等阶段拒绝、PNG 期间正确值、错误 frame/方法/长度/前缀/SHA、取消后关闭、输入不匹配在 CDP 命令前拒绝，以及原有 URL、帧、协议与清理回归，28/28 通过。固定合成 SHA 的真实 URL 内容没有保存，以上测试不能替代真实 positive 路径。一次受控诊断命令 `powershell -NoProfile -File scripts/probes/run-viewer-export-tracked.ps1 -CdpEditor -EditorChromeZero -EditorFontSubset -Technical -Run 6`；日志 `output/u40-memory/linux-viewer-cdp-editor-technical-chrome-zero-font-subset-6.log` 和目标目录 `output/u40-memory/cdp-editor-fixed-technical-chrome-zero-font-subset-6/` 事先不存在并拒绝覆盖。Run 5 离 560 MiB 监督水位只有约 6.8 MiB，继续 PNG/export 可能超过水位；即便 URL 长度低于 4 MiB，含其他消息的帧/批次也可能触发既有上限，结果不能保证。所有容器、准入、压力和 sandbox 限制保持原样。
