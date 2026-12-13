# 可选的 compact 内存配置（当前 TASK-014 目标为 1 GiB）

默认配置不变：浏览器与 SVG 工作进程准入要求至少 512 MiB，SVG 子进程 V8 堆上限 256 MiB、RSS 上限 384 MiB，浏览器运行中可用内存低于 128 MiB 且持续约 300 ms 时取消（低于 64 MiB 立即取消）。未知 `FLYMIND_MEMORY_PROFILE` 值使用默认配置。compile 等非 SVG 工作的原有 384 MiB 准入、256 MiB RSS 和 256 MiB 堆上限不变；重活子进程运行中仍保留 128 MiB 保护（低于 64 MiB 立即终止），既有队列、取消、关闭与浏览器 sandbox 不变。

可用内存取 Linux `/proc/meminfo` MemAvailable 与进程所属各层 cgroup 余量的较小值，并只计入已证明可回收的干净 inactive_file 页；Linux 读数缺失回退 `os.freemem()`（保守低估），Windows 始终使用该值，再与 Node `process.availableMemory()` 取小。压力判定不是静态拍脑袋阈值，而是真实采样与固定余量的比较。

三个显式紧凑配置都启用已校验的 WOFF2 字体分片供应（供原编辑器页面与原生 PNG 导出共同使用；字符集取原 XML 及已解码内容的超集，始终包含完整 core，所选文件合计超过 2 MiB 时回退完整 OTF；仅接受已审的基础形状、静态简单 HTML 和固定无文本技术图标；公式、动态占位、复杂文字或样式、未知图形和图片等回退完整 OTF）：

| profile | 适用预算 | 浏览器准入 | SVG 准入 / RSS / 堆 | 浏览器压力线 |
|---|---|---|---|---|
| `compact-1g` | 1024 MiB `flymind.slice`（当前生产目标，全部服务及后代合计） | 384 MiB | 384 / 256 / 160 MiB | 64 MiB |
| `compact-1_7g` | 1744 MiB 历史 slice（仅回滚/对照） | 768 MiB | 512 / 384 / 256 MiB | 128 MiB |
| `compact-1_5g` | 原 1.5 GiB 主机（仅回滚/对照） | 512 MiB（默认） | 512 / 384 / 256 MiB（默认） | 128 MiB（默认） |

`compact-1g` 是当前 `deploy/cloud/application.env.example` 与 1024 MiB slice 配套的生产候选。384 MiB 浏览器准入是**启动前 cgroup/主机余量门槛**，不是浏览器峰值预算；渲染树仍可能在启动后增长到更高值，并由运行中 64 MiB 压力线、串行队列和硬上限共同约束。`compact-1_7g` 的下列历史数值依据仅用于理解回滚配置：

- **浏览器准入 768 MiB** = 受约束 Chromium 树峰值预算约 640 MiB（browser、viz/utility 与单 renderer 进程、draw.io 画布、紧凑字体分片、光栅与 PNG 编码缓冲）+ 128 MiB 压力线余量。低于此准入的任务必然在渲染中跌穿压力线而被杀，提前拒绝把必然失败的渲染转换为可重试的 `RENDER_MEMORY_LOW`，不浪费已完成的工作。
- **压力线 128 MiB**：高于 slice `MemoryMax=1744M` 与 `MemoryHigh=1680M` 的 64 MiB 间距，并为 ~100 ms 采样滞后与取消/关闭路径本身留出余量。
- **SVG 512/384/256 MiB**：沿用已验证的默认值；更大预算下没有必要缩小，也不是假装优化。
- **压力确认**：低于 floor/2 立即取消；floor/2 至 floor 之间须连续 3 次采样（约 300 ms）才取消，瞬时回收/GC 波动不再误杀本可完成的渲染。重活子进程采用同一规则（floor 128 / critical 64 MiB）。采样失败或超时仍立即取消（fail-closed）。
- **Chromium 收敛参数**（两条启动路径一致）：`--disable-dev-shm-usage`（容器小 /dev/shm 硬崩溃改用 /tmp）、`--renderer-process-limit=1`、`--disk-cache-size=1`、`--media-cache-size=1`、`--js-flags=--max-old-space-size=512`（JS 堆失控转化为可定位的页面 OOM 而非内核 SIGKILL；光栅/画布占用在 old-space 之外）。sandbox 与字体/资源校验不变。
- **错误语义**：准入拒绝 `RENDER_MEMORY_LOW`/`HEAVY_WORK_MEMORY_LOW`（未消耗渲染，可重试）；渲染中被杀 `RENDER_MEMORY_PRESSURE`/`HEAVY_WORK_MEMORY_PRESSURE`（已验证清理后可重试）；采样无法确认 `RENDER_MEMORY_CHECK_FAILED`（保守取消）。导出任务按 code 区分瞬时内存失败，提示沿用原任务显式重试；清理不确定仍由 `EXPORT_CLEANUP_UNCERTAIN` 关闭准入。

当前服务环境按 1024 MiB 组预算配套：`FLYMIND_MEMORY_PROFILE=compact-1g`、应用 `NODE_OPTIONS=--max-old-space-size=256`、网关 `--max-old-space-size=128`、`MALLOC_ARENA_MAX=2`；Java 控制面 heap 256 MiB（metaspace 128、code 32、direct 16 MiB、SerialGC）。这些进程预算不是实际占用证明，必须再由共同 cgroup 峰值验证。

运行压力余量与进程预算的调整是预算适配，不会降低实际内存占用，也不是操作系统内存限额；必须由管理员配合已验证覆盖服务及所有后代的 `flymind.slice` 硬边界和不重叠的发布维护流程使用。当前 TASK-014 组使用 `MemoryHigh=960M`/`MemoryMax=1024M`；历史回滚对照为 1.7 GiB 组 `MemoryHigh=1680M`/`MemoryMax=1744M` 与 1.5 GiB 主机 `MemoryHigh=1472M`/`MemoryMax=1536M`。`MemorySwapMax=0` 禁止该组使用 swap。内核和应用的采样及内存口径不同，且突发分配可能越过阈值，因此不保证应用取消先于内核节流或 OOM。安装配置或启动进程本身不能证明该边界有效，也不能保证任意图形在此配置下成功。堆/RSS 较小可能令复杂 SVG 工作失败；余量较低可能增加 cgroup OOM 风险。配置前后应在等价的受限环境验证真实浏览器 sandbox、字体、PNG/SVG 与编辑保存，并记录 cgroup 峰值及 OOM 事件；失败应保持明确错误和原任务重试语义，不改用其他渲染路径冒充成功。Linux 平台候选须通过六类标准样本的原生 PNG 完整 OTF 与选片逐像素对照。
