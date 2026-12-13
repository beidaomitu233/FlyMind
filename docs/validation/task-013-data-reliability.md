# TASK-013 数据可靠性验证

日期：2026-12-12。分支：`feature/TASK-007-studio`，基线 `73b599c`。**状态：开发自测完成，待项目经理验收；本文不声明任务已验收。**

## 范围与边界

本批只修改存储、保存会话、草稿/恢复相关代码及测试文档：

- `server/store.ts`
- `src/drawing/state/native-session.ts`
- `tests/native-session.test.ts`
- `tests/task-013-data-reliability.test.ts`（新增）
- `scripts/probes/task-013-crash-writer.mjs`（新增）
- `docs/validation/task-013-data-reliability.md`（本文）

未触碰 UI、导出、迁移、云端控制面、其他并行代理文件或工作区既有脏文件；未提交、推送、改版本号、访问生产或读取真实用户图。所有 20 轮写入均使用系统临时目录中的隔离 SQLite 工作区，测试结束删除临时目录。机器可读证据在 `output/playwright/task-013/reliability-report.json`（`output/` 已被 git 忽略）。

故障注入样本使用 canvas-only 原生文档。这样每轮仍真实经过 `DiagramStore` / `NativeDiagramService` 的 XML 校验、CAS、`diagram_versions`、`native_mutation_requests`、删除/恢复/墓碑和 SQLite 事务路径，但不需要为 20 轮高强度测试启动浏览器渲染或业务映射；这不替代 PM 对业务图端到端链路的独立验收。

## 实现的最小修复

### 1. 删除请求的旧生命周期重试不再被误报为当前成功

位置：`server/store.ts:135`。

原逻辑只要行已经删除就直接返回成功，不比较调用者携带的修订。若“删除 rev2 → 恢复到 rev3 → 再删除 rev3”之后，一个迟到的旧删除请求仍以 rev2 重试，调用方会收到貌似当前成功的结果。现逻辑为：

- 行已删除且 `row.revision === revision`：保持原有幂等 no-op 成功，不追加重复删除活动；
- 行已删除但修订不符：返回 409 `REVISION_CONFLICT`，携带当前删除修订；
- 行仍存在：仍按原 CAS 规则删除；
- 永久删除/不存在仍走原有 410/404 和墓碑防护。

### 2. 过期幂等回执不能回退客户端基准或错误清除恢复草稿

位置：`src/drawing/state/native-session.ts:124-184`、`233-255`。

已确认场景：请求 A 实际提交为 rev2 但响应丢失；另一写者先推进到 rev3；客户端之后用相同 `requestId`/XML/expectedRevision 精确重试。服务端正确返回 A 的历史幂等回执 rev2，但它已不是当前头修订。

现在重试预检读取到的远端快照会传入保存泵：

- 若回执修订低于重试前已经观察到的远端修订，严格本地会话进入可诊断 409 `REVISION_CONFLICT`，基准停留在已确认的 rev2，不回退/伪造为 rev3，并保留恢复草稿；即使本地 XML 恰好等于已确认请求，草稿也不会被 silently 清除；
- 带 `reconcileRecord` 的云端/协同会话使用较新的远端记录做 rebase，而不是用历史回执覆盖协同状态；
- 重试仍精确复用原 `requestId`、XML 和 expectedRevision，不生成第二次写入；
- 预检之后才真正重叠发生的新写者可按线性化语义视为晚于本次重试，后续仍由 CAS/协同合并和远端刷新保护。

回归测试：`tests/native-session.test.ts:90-122`，以及真实 SQLite 场景 `tests/task-013-data-reliability.test.ts:376-401`。

## 20 轮故障注入和并发证据

新增 `tests/task-013-data-reliability.test.ts`（447 行）和隔离崩溃写入探针 `scripts/probes/task-013-crash-writer.mjs`。测试不开浏览器、不访问真实工作区；每个用例使用独立临时根，直接打开真实 SQLite 数据库核对 `diagrams.revision`、`diagram_versions` 数量/连续性/重复项、`native_mutation_requests` 数量和 `PRAGMA integrity_check`。

| 场景 | 轮次/分布 | 本次结果和关键核对 |
|---|---:|---|
| 网络断开或 5xx 后精确重试 | 20：drop-before/drop-after/server-before/server-after 各 5 | 最终 rev21；21 个连续历史版本、21 个不同请求收据、无重复版本、`integrity_check=ok`；每次重试 XML/expectedRevision/requestId 字节级一致；20/20 次同 requestId 改负载均 409 `IDEMPOTENCY_KEY_REUSED` 且不写入 |
| 客户端超时并中断会话后恢复 | 20：服务写入前挂起 10、写入后挂起 10 | 每轮中断前先确认 inflight 已持久化；恢复 fork 精确重放原请求；最终 rev21、版本/收据各 21，历史逐版本保留“超时N”标签；完成的 fork 草稿清除 |
| 真实子进程强退 | 20：提交事务前 kill 10、提交后响应前 kill 10 | 子进程使用真实服务+SQLite；重开 `DiagramStore` 后 WAL 恢复无半写入；原 requestId 重试只产生一个版本/收据；最终 rev21、版本/收据各 21，历史逐版本保留“强退N”标签 |
| 双客户端同图并发 | 严格 CAS 20 轮；协同独立单元格 20 轮；同域冲突 1 次 | 严格同基准竞争每轮恰一成功、另一 409 `REVISION_CONFLICT`；协同每轮产生两个有序修订且最终同时保留甲乙修改；同单元格并发为显式 `COLLABORATION_CONFLICT`；最终 rev62、版本/收据各 62、历史连续 |
| 过期幂等回执 | 定向真实 SQLite 场景 | rev2 回执未被当作 rev3；严格会话状态 `conflict`、基准 rev2、保留 1 份草稿；当前 rev3 同时保留原请求和另一窗口修改 |
| 删除/迟到写/重启/恢复/永久删除 | 删除后迟到写 20 次，另有收据重放、两次恢复、一次 purge | 20 次迟到写和已存在收据重放均 410，不新增版本/收据；服务重启不复活；显式恢复递增到 rev3/rev4 后旧 CAS 为 409；旧生命周期删除重试为 409；purge 后墓碑阻止同 ID/旧收据复活 |

证据文件摘录：

```text
output/playwright/task-013/reliability-report.json
```

该 JSON 含每轮 `round`、故障位置、`requestId`、故障时/最终修订、各场景 `roundCounts`、SQLite 行数、重复版本数、完整性结果、错误码/currentRevision 和未验证维度。最近一次写入时间：2026-12-12T08:20:56Z–08:21:14Z。

## 已执行验证命令

默认 Node v22.21.1 不能加载当前 `better-sqlite3` 原生二进制；以下运行均使用本机 Node v20.19.6。

```bash
"$LOCALAPPDATA/nvm/v20.19.6/node.exe" --import tsx --test --test-concurrency=1 tests/task-013-data-reliability.test.ts
# 6/6 pass，约 18.63s

"$LOCALAPPDATA/nvm/v20.19.6/node.exe" --import tsx --test --test-concurrency=1 tests/native-session.test.ts
# 35/35 pass，约 0.36s

"$LOCALAPPDATA/nvm/v20.19.6/node.exe" --import tsx --test --test-concurrency=1 \
  tests/drawio-native-storage.test.ts tests/native-canvas-storage.test.ts tests/sqlite.test.ts tests/native-activity.test.ts
# 27/27 pass，约 48.08s

"$LOCALAPPDATA/nvm/v20.19.6/node.exe" --import tsx --test --test-concurrency=1 \
  tests/native-text-drafts.test.ts tests/cloud-merge.test.ts
# 14/14 pass（native-text-drafts 2 + cloud-merge 12），约 3.54s

./node_modules/.bin/tsc --noEmit -p tsconfig.server.json --pretty false
# pass

./node_modules/.bin/tsc --noEmit --pretty false --target ES2022 --module ESNext \
  --moduleResolution bundler --lib ES2022,DOM,DOM.Iterable --strict --skipLibCheck \
  src/drawing/state/native-session.ts
# pass

./node_modules/.bin/tsc --noEmit --pretty false --target ES2022 --module ESNext \
  --moduleResolution bundler --lib ES2022,DOM,DOM.Iterable --strict --skipLibCheck \
  --types node tests/task-013-data-reliability.test.ts
# pass

git diff --check -- server/store.ts src/drawing/state/native-session.ts \
  tests/native-session.test.ts tests/task-013-data-reliability.test.ts \
  scripts/probes/task-013-crash-writer.mjs docs/validation/task-013-data-reliability.md
# pass，无空白错误
```

未运行完整 `npm test` 或完整构建，遵守低内存并行代理环境和本任务“定向测试”约束。

## 草稿恢复口径

中断会话恢复时，现有设计会为恢复会话 fork 独立 journal，同时保留源草稿作为显式恢复证据。本次 20 轮超时/中断测试中，完成的 fork journal 均清除，20 份源 inflight journal 仍按该既有契约保留；因此最终 `repo.list()` 为 20 是刻意记录并断言的行为，不是泄漏判定。UI 当前也提示源草稿仍保留，用户可显式移除。是否在产品层自动清理源草稿涉及多窗口并发恢复语义，超出本批最小修复范围。

## 未验证/剩余风险

1. 未在低内存并行环境中启动真实浏览器重开 IndexedDB；浏览器草案库的 guard/失败顺序由 `tests/native-session.test.ts` 覆盖，本 20 轮服务层测试使用另一个实现同一 `DraftRepository` 原子契约的 SQLite 测试库。
2. 未访问生产云端实时订阅或真实用户图；云端同域/删改冲突由本地合并单测和服务层 SQLite 并发测试覆盖。
3. 预检之后发生的新并发写按线性化语义视为晚于重试，不要求客户端在 ACK 瞬间拥有事后全局最新头；后续保存仍由 CAS/协同合并防止覆盖。
4. 本次不是完整构建/全量测试，也未做五类业务图或浏览器端到端最终集成；请 PM 按任务风险独立验收。
5. 工作区仍有大量本任务前存在的脏/未跟踪文件，本批未清理、未回滚、未混入。

## 请求 PM 验收的具体范围

请重点审查：

1. `server/store.ts:135` 删除幂等与旧生命周期冲突语义是否符合产品/API 预期；
2. `src/drawing/state/native-session.ts:124-180` 对过期幂等回执的严格/协同两条路径；
3. `tests/task-013-data-reliability.test.ts` 的故障注入是否真实覆盖服务/SQLite 而非仅内存 mock；
4. `output/playwright/task-013/reliability-report.json` 中逐轮修订、行数、错误码和未验证维度；
5. 是否接受 canvas-only 样本作为本轮低资源 20 轮存储故障注入证据，以及是否需要 PM 追加小规模业务图/浏览器端到端复核。

## PM 复核决议（2026-12-12 PM-A）

1. **删除语义**（store.ts）：已删除且 revision 相同幂等返回、不同 revision 409/`REVISION_CONFLICT`——审查通过，符合线性化 CAS 预期，避免过期删除请求被误认为成功。
2. **过期幂等回执竞态**（native-session.ts）：严格模式不得用旧回执回退 baseRevision 或清除恢复草稿（进入 conflict 并保留草稿）；reconcile/cloud 模式 rebase 到重试前观测到的更新远端。审查新增 strict conflict 与 cloud rebase 两测试，构造严谨（重放票据落后于远端的窗口真实存在），决议通过。
3. **故障注入真实性**：`task-013-crash-writer.mjs` 为真实子进程崩溃写入（非 mock），SQLite 存储层并发/中断覆盖真实。决议通过。
4. **消费端兼容性**：`NativeStudio.vue` `onAcknowledged` 仅在 ack 属于当前图时刷新，与新回调时序兼容，无串图风险。
5. **canvas-only 样本接受度**：接受本轮低资源 20 轮服务层证据；最终集成复测已另行补跑 `tests/native-session.test.ts` 等 41/41 及存储回归 55/55（含 sqlite/canvas-storage/workspace/backups），全部通过，视为覆盖该风险。
6. 源 inflight journal 保留为既有契约且有 UI 提示，接受为范围内行为，不视为泄漏。

**最终集成复测记录**：2026-12-12 集成树（含 TASK-014/015/016/018/020 并行改动）存储定向回归 55/55 通过；server-tsc/vue-tsc/vite 构建均通过。未提交、未推送、未发布。
