# TASK-035 本地安装与同图连接交付验收记录

2026-12-13 Devin-PM-B 复核。验收对象唯一指定为：

`output/delivery/TASK-033/FlyMind-MCP-1.0.0-Windows.zip`

`output/delivery/TASK-035` 是 00:33 生成的中间制品；TASK-035 台账明确指向 00:45 重新生成且含 TASK-033 修复的上述 ZIP。中间目录只作为历史证据保留，不参与本次验收，不与最终哈希混用。

## 静态制品核验

证据：`output/pmb-task035-artifact-verification.log`，结果 `ok:true`。

- Windows ZIP：41,279,181 bytes，SHA256 `5ad55762540e96adb647f51674d4624be589e833d81aafbd296e92c77141427c`。
- 随包独立 tgz：41,265,442 bytes，SHA256 `1956548390fceb93e50967d68242961e9fb6b0a559ca0b171c6770378af30d8f`。
- ZIP 内嵌 tgz 哈希与独立 tgz 完全一致。
- 安装说明：4,882 bytes，SHA256 `40c233379e7766132a9ccc14dd7c836e28530880f73e09ca5286f0d41fd1d7f0`。
- 三项哈希与 `SHA256SUMS.txt` 完全一致。
- 内嵌 tgz 共 369 个包文件；与 `output/playwright/task-033/inspect/package` 逐项比对：缺失 0、额外 0、内容不同 0。
- 安装说明包含授权地址/授权本地工作区、六类图形示例、同图接力入口与哈希核对步骤。

## 解包运行与同图接力

证据：`output/playwright/task-033/mcp-roundtrip.json`，结果 `ok:true`，12 项检查通过，浏览器错误为空。

覆盖链路：

1. 从解包后的 package root 通过 STDIO 连接 MCP。
2. 未登录调用被拒绝并返回 `LOCAL_LOGIN_REQUIRED`。
3. 隔离 loopback 授权夹具中登录并授权本地工作区。
4. MCP 按分组创建流程图并取得 PNG。
5. 浏览器打开同一 diagram id。
6. 浏览器人工改名并保存。
7. MCP 读取到浏览器保存后的最新修订。
8. MCP 使用该修订修改另一个节点。
9. 浏览器与 MCP 两处修改同时保留，节点和边 ID 稳定。
10. PNG 制品实际存在且尺寸、字节数匹配。
11. 日志未发现授权 token。
12. 隔离运行实例正常关闭。

CLI 授权烟测证据：`output/playwright/task-035/cli-auth.json`，`toolCount:18`、登录前 `LOCAL_LOGIN_REQUIRED`、授权后 `listAfterLogin:true`、关闭状态 202。

## 验收边界

- 本次验收的是 2026-12-13 00:45 的交付快照，不代表当前工作区后续改动，尤其不代表 TASK-022 最终验收后的助手行为。
- 台账已明确干净环境安装和真实账号验收属于 TASK-012；TASK-035 只验收随包制品、解包后的隔离授权和实际浏览器/MCP 同图接力。`output/playwright/task-033/install-report.json` 末尾的 `LOCAL_AUTH_STORE_UNSAFE` 属于 TASK-012 干净安装探针与本机 ACL/探针放置问题，不作为 TASK-035 阻断。
- 真实 Java 控制面、真实账号、生产 MCP 与多用户协作不在本任务范围内。
- 未提交、未推送、未发布、未改版本号、未打标签、未触碰生产数据。

## 结论

TASK-035 的制品唯一性、哈希一致性、369 文件一致性、安装说明完整性和同图接力运行证据已补齐；本 PM 结论为 **通过本地验收**。
