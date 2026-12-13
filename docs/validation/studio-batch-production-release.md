# 工作室批次生产发布记录

2026-12-13，用户明确"完成复验之后推送并部署"。沿用既有 Actions 发布授权模式：不改版本号、不打标签、不从本机 SSH。

## 来源与推送

- 业务源：`d4ec2635f2dc6c2690c03b302173db07fd9de2b8`（main 快进自 feature/TASK-007-studio）。
- 内容：TASK-007..019 工作室全批次 + TASK-037 better-sqlite3 12.9.0 精确锁定 + TASK-038 fflate 0.8.3 供应链修复，共 272 文件。
- 复验证据：TASK-037 Node 20.19.6/22.21.1 全新 prefix/cache 干净安装均成功、零 node-gyp 回退、audit 0（docs/validation/task-037-node-install-matrix.md）；pin 防再犯测试 2/2。
- 推送前本地门：三项构建通过、变更区域定向 102/102（Node 22）、密钥扫描零命中。

## 候选门槛

- 第一次候选 [49128216077](https://github.com/beidaomitu233/FlyMind/actions/runs/49128216077)：source 门槛在 cloud-ui-probe 失败——探针等待导入对话框内"已导入 1 张"状态文本，但自 5c4c1fd（2026-11-07）起单项导入成功即自动打开图形并关闭对话框，该等待永不可能满足。核查确认探针与对话框自 11-07 起即不一致（11-07 两次候选同源失败），属部署前既有破损而非本批回归；TASK-018 导入链路验收证据与 studio-journey 探针（hidden+编辑器打开断言）均与自动打开行为一致。修复探针适配实际行为并以本地完整探针运行实证，其他协作用例（双浏览器/MCP 收敛/断线重连/排干重启）在失败前已全部通过。
- （待填：第二次候选结果）

## 生产晋级

（待填：promote run、传输方式、回执）

## 公网验收

（待填：readyz release/pendingWrites、production-check Actions 结果）

## 边界声明

- 开图性能 small:cold/complex:cold 未达 1s/2s 目标，经用户明确决策接受现状上线；测量环境（4 核 cgroup 共享+瞬时点击）严于生产拓扑，上线后应以真实拓扑复测定论。
- 内存编辑期 +1.52MiB/分未平台化为观察项；40.5 分钟正式测量 stack 峰值 702MiB < 1GiB 整栈预算。
- 不重启稳定 MCP 网关（deploy_gateway=false），除非确认网关供应有变更。
- 首次全量部署后，服务器重新由 Actions 候选制品管理，后续可恢复 compact 增量通道。
