# U30 制品下载续传修复

## 实际失败与范围

U30业务候选为main `33f026e`，Actions `40071395983`。用户已批准两项SQL清单，并完成精确Azure存储主机及`flymind-deploy`目录穿过权限修复。attempt3的两次下载分别在2026-10-24 09:04:38Z、09:14:53Z被受限helper拒绝；都在约10分钟后结束，未产生上传成功回执，也未进入Java或应用晋级。内部异常原文受到保护，具体吞吐仍需新增脱敏进度观察，不能将推测写成已证明的网络根因。

旧下载器把ZIP置于临时目录，失败即删除，重试必须重新下载约389MB。修复只针对受限下载器，不替换业务候选、SQL、账号或服务配置，不从本机SSH。

## 新的下载行为

- 保持固定官方主机、公开DNS/TLS/SNI、无重定向、元数据有效窗、每次600秒和2GB上限。
- 只保留一个私有ZIP缓存槽。缓存身份绑定官方ZIP摘要、artifactId、ZIP/TAR长度、releaseId及tar摘要；签名URL、查询参数、headers不落盘。
- 目录0700、文件0600、owner/nlink/O_NOFOLLOW检查及固定flock保护；不同制品不能误续传，未知项或不安全链接拒绝。
- 单流64KiB读取；中断或预算耗尽保留已接收部分，下一次用新的官方授权从对应偏移读取。严格要求206、Content-Range、长度和identity编码；范围被忽略时拒绝追加。
- 缓存长度不代表完整：必须重新核对整个ZIP SHA，再核ZIP成员、sidecar和tar SHA；损坏缓存拒绝并丢弃。只有全部通过才发布incoming及上传回执，原root晋级校验继续生效。
- 日志只包含阶段、已收字节、总字节和固定错误码，每30秒一条进度；禁止输出签名URL、令牌或网络异常原文。

Azure的[Get Blob官方协议](https://learn.microsoft.com/en-us/rest/api/storageservices/get-blob)支持Range请求和206响应；实际使用仍必须经过上述范围与摘要校验。

## 验证状态

PM独立运行`python tests/cloud-artifact-fetch.test.py`：Windows实际本地HTTP假源8通过，2项POSIX权限/锁检查明确跳过。首次受限执行的两个loopback用例被系统拦截，获准以相同命令重测通过，未删除用例或放宽断言。语法与diff检查通过。

新增专门的只读Actions workflow `artifact-helper.yml`，在Ubuntu22.04/Python3.11运行同一测试集，无生产环境密钥、无部署步骤。真实Linux结果待后续记录，不能用Windows跳过项代表Linux通过。

服务器更新须由用户选择的root终端一次执行：固定已审commit及新旧SHA，仅原子替换`/usr/local/libexec/artifact-fetch.py`；保留root0600备份、正式helper为root0644。下载的代码核摘要并仅做语法检查，不以root执行候选ops；实际导入校验降为部署账号。应用发布仍仅由Actions执行。当前尚未安装服务器，不据此声称U30上线。
