# 远程电脑客户端协议

本插件把远程电脑客户端协议引擎的动作暴露成工具：解析配对邀请、完成端到端加密配对、
对线路做一次加密握手探测，以及维护本地绑定仓库。它只负责「客户端协议侧」，不带服务端，
也不启动本机网关或桌面窗口。

## 什么时候用

- 用户贴来一段配对邀请，想确认它是不是有效、有没有过期、有几条线路：`remote_invitation_inspect`。
- 用户要把这台机器绑定到对方的远程电脑：`remote_pair_computer`（默认写入绑定仓库）。
- 绑定后要判断哪条线路能用、链路大概多快：`remote_probe_computer`。
- 想先看看本机已经绑了哪些电脑：`remote_binding_list`。
- 要撤销本机对某台远程电脑的绑定：`remote_binding_forget`（不可撤销，只删本机记录）。

## 操作顺序

1. `remote_engine_info`：确认协议常量、绑定仓库位置，以及 `wsAvailable` 是否为 true。
   配对只走普通 HTTP，`wsAvailable: false` 时仍可配对，但探测会返回 `REMOTE_DEPENDENCY`。
2. `remote_invitation_inspect`：只看不联网。`expired: true` 就不要继续配对，让对方重新生成。
3. `remote_pair_computer`：`save` 缺省为 true。返回里的 `id` 就是后续探测与删除用的标识。
4. `remote_probe_computer`：按 `routeIndex` 从 1 开始选线路；返回 `handshakeMs` 越小越好。

## 错误码怎么读

| 错误码 | 含义 | 下一步 |
| --- | --- | --- |
| `REMOTE_INVITATION` | 邀请串不合法、被截断或结构不对 | 让对方重新生成后整串粘贴 |
| `REMOTE_VERSION` | 对方协议代与本插件不一致 | 升级对方远程插件 |
| `REMOTE_NO_ROUTE` | 邀请有效但对方没有可用线路 | 让对方开启局域网直连或配好隧道 |
| `REMOTE_AUTH` | 邀请已使用、已失效或身份对不上 | 重新生成邀请再配对 |
| `REMOTE_TIMEOUT` | 握手在超时时间内没有进展 | 确认对方在线与本机网络 |
| `REMOTE_PROXY` / `REMOTE_PROXY_CONFIGURED` | 代理要求认证，或本机代理与直连不一致 | 完成代理认证或更换网络 |
| `REMOTE_INTERCEPTED` | 线路返回网页而非远程协议 | 检查网络登录页与线路地址 |
| `REMOTE_DEPENDENCY` | 本机缺少 ws 依赖，无法建隧道 | 在插件目录 `npm install ws@8.23.0` |
| `REMOTE_NOT_FOUND` | 绑定仓库里没有这台电脑 | 用 `remote_binding_list` 核对标识 |

## 边界

- 绑定仓库是整份原子写的本地 JSON，只存绑定，不存任何 API Key。
  `AGH_REMOTE_STORE` 可覆盖文件位置，否则落在 AGH 数据目录的 `storages/remote-engine/` 下。
- 工具输出只显示标识、名称与线路，不回显 `credential` 与 `deviceKey`。
- 本机网关、桌面壳窗口、浏览器提示脚本与加载页不在本插件范围内，请由侧车自行装配。
- 协议标识符（邀请方案、配对与隧道请求头、密钥派生标签）随本次改名统一为 `agh-` 前缀，
  对端必须是同一协议代的 AGH 远程宿主。
