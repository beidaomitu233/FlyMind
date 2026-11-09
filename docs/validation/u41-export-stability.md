# U41 导出链路稳定性修复与 1.7GiB 资源边界

日期：2026-11-09。范围：导出失败根因修复、创建→导出链路加固、首图加载阶段化提示、服务组内存边界 1.5GiB→1.7GiB（用户明确授权）。

## 根因链（生产取证）

生产 `native_export_jobs` 连续 `failed|RENDER_MEMORY_PRESSURE|attempts=1`，同时主机 `free` 显示 available≈1.7GiB。矛盾点由 `server/heavy-work/resources.ts` 解释：门禁取 `min(主机MemAvailable, 逐层cgroup余量)`，`flymind.slice` 的 `MemoryMax=1536M` 减去组内已用才是真实余量。应用基线 ~500–900MiB + 单次渲染树 ~0.6–1.0GiB 在 1536MiB 硬顶下余量趋近于零，渲染每次都被压力闸按设计杀死——**1.5GiB 边界本身不足以容纳"应用+一次渲染"，是本轮失败的本质**；主机有余量但 cgroup 没有。

次级问题：旧 `compact-1g` 的 384MiB 准入线会把真实峰值 ~600+MiB 的渲染放进来，中途必死且消耗全部已做工作；压力监视单次采样即杀，瞬时回收/GC 抖动会误杀可完成任务；瞬时错误一次即终态 `failed`，无重试。

## 修复清单

| 层 | 改动 | 文件 |
|---|---|---|
| 资源边界 | slice `MemoryHigh=1680M`/`MemoryMax=1744M`，installer 与 live 校验同步 | `deploy/cloud/systemd/flymind.slice`、`deploy/cloud/install-resource-boundary.py` |
| 内存 profile | 新增 `compact-1_7g`：browserAdmission 768MiB（≈有界渲染树峰值640+压力线128，不足的准入直接转可重试 `RENDER_MEMORY_LOW`）、pressure 128MiB、SVG 档沿用已验证默认；`usesCompactFontSupply` 纳入 | `server/heavy-work/memory-profile.ts` |
| 压力滞回 | <floor/2 立即杀；floor/2–floor 需连续 3 次采样才杀（~300ms 抖动过滤）；runner 与 renderer 统一 | `server/rendering/renderer.ts`、`server/heavy-work/runner.ts` |
| Chromium 收敛 | 共享 `RENDER_BROWSER_MEMORY_ARGS`：dev-shm 回退 /tmp、renderer-process-limit=1、磁盘/媒体缓存=1、`--js-flags=--max-old-space-size=512`；Linux launch 补齐与 Windows 一致的收敛参数 | `server/rendering/hidden-browser.ts`、`renderer.ts` |
| 任务自动重试 | `RETRYABLE_EXPORT_CODES`（全部 RENDER/HEAVY_WORK 内存、超时、生命周期中断、SQLITE_BUSY/423）→ `requeueNativeExport` 指数退避（base 1s、cap 30s、max 3 attempts），租约+fencing 内完成；永久性错误仍立即 failed | `server/exports/worker.ts`、`server/store.ts` |
| 首图加载 | 5 段中文阶段「正在打开→图形引擎启动→画板启动→画布装配→图形渲染」，由 host 真实握手（configure/init/load/ready）驱动；>7s 停留阶段1追加「第一次打开会久一些」；热启动直达阶段3 | `src/drawing/engine/drawio-host/controller.ts`、`src/drawing/ui/boot-stages.ts`、`DrawioHost.vue`、`DrawioViewport.vue` |
| 压测工具 | `scripts/probes/export-stress.mjs` 真实导出压测（worker/pool/render 三模式、并发扫档、峰值 RSS/最小可用内存采样、JSON 报告） | `scripts/probes/export-stress.mjs` |

## 并发结论（基于实测）

**渲染并发 = 1（串行），请求并发 = 队列深度 32**。`scripts/probes/export-stress.mjs` 实测（Windows，空闲 2.3–3.3GiB）：单渲染进程树峰值 ~1.0–1.4GiB；C=2 成功但峰值 ~2.0GiB 超 1.7GiB 预算；C=4 全灭于压力闸。生产 `CloudExportPool` 串行 drain + `RENDER_BUDGET.maxJobs=1` 的设计是正确的：在 1.7GiB 边界内**任何≥2 的渲染并发都不可承诺**。面向用户的"并发能力"体现在：32 个排队导出全部最终完成（瞬时压力自动重试、闩锁自愈、清理失败重建 renderer），单图导出 p50 约 6–11s。

## 验证

- `npx vue-tsc --noEmit` + `npx tsc -p tsconfig.server.json`：合并树干净
- 测试（Node v20.19.6，串行）：native-exports 29、heavy-work-profile 7、heavy-work 11、renderer-lifecycle 10、renderer-context-release 45、drawio-host 24（含新增相位序列与文案断言）、cloud-http 14、local-export-admission 3、backup-export-jobs 4、runtime-instance 16、cloud-maintenance 5、native-canvas-storage 6、cloud-systemd-resource-boundary 2、cloud-resource-boundary-installer（py）6
- 压测脚本本地实跑：serial 3/3、worker 2×2 4/4、pool 2×2 4/4、4×2 0/8（如实记录 PRESSURE）、无 Chromium 残留
- 未验证边界：`compact-1_7g` 的 768MiB 准入在生产真实 cgroup 余量下的通过率、640MiB 渲染峰值估计需在发布 smoke 与生产导出中复测；`--js-flags=512` 对病态页面新增"页面 OOM"明确失败模式

## 部署附注

- env 需 `FLYMIND_MEMORY_PROFILE=compact-1_7g`（`/etc/flymind/production/application.env`），候选内 `application.env.example` 已更新
- slice 新值经 `install-resource-boundary.py` 同步 + `systemctl daemon-reload` 生效；`--verify-live` 期望 `memory.high=1761607680`、`memory.max=1828716544`
- 主机 `vm.swappiness=30` 已由用户设置，建议写入 `/etc/sysctl.conf` 持久化
