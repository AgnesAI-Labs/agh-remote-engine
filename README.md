# agh-remote-engine

远程电脑「客户端协议侧」的 AGH 社区插件。把配对邀请解析、端到端加密配对、线路探测与本地绑定仓库
收成六个工具，供智能体或侧车直接调用；不依赖插件运行时，也不带服务端。

## 安装

```sh
agh plugins install ./agh-remote-engine-0.1.0.tgz
```

隧道探测依赖 `ws@8.23.0`，与上游一致。未安装时配对仍可用，探测与远程控制返回 `REMOTE_DEPENDENCY`。

## 工具

| 工具 | 作用 | 只读 |
| --- | --- | --- |
| `remote_engine_info` | 协议常量、线路通道表、绑定仓库位置、ws 可用性 | 是 |
| `remote_invitation_inspect` | 解析并校验配对邀请，不联网 | 是 |
| `remote_pair_computer` | 完成加密配对并可选写入绑定仓库 | 否 |
| `remote_probe_computer` | 对一条线路做加密握手探测，返回耗时 | 否 |
| `remote_binding_list` | 列出本地绑定（不回显凭据与设备密钥） | 是 |
| `remote_binding_forget` | 删除一条本地绑定（不可撤销） | 否 |

## 绑定仓库

默认位置是 AGH 数据目录下的 `storages/remote-engine/remote-computers.json`，
可用 `AGH_REMOTE_STORE` 或工具的 `file` 入参覆盖。整份读取、临时文件加 `rename` 原子写入，
写操作在进程内串行；文件读坏时报 `REMOTE_STORE`，不会用空库覆盖盘上内容。

## 边界

- 只含客户端协议与本机绑定仓库：不含服务端（宿主、运行时、路由表、桌面壳、隧道助手），
  也不启动本机网关。
- 隧道候选需要由调用方通过 `tunnels` 参数注入，本包不内置隧道助手。
- 协议标识符随本次改名统一为 `agh-` 前缀（邀请方案 `aghcomputer:`、配对与隧道请求头、
  密钥派生标签），对端必须是同一协议代的 AGH 远程宿主。

## 许可

MIT，见 `LICENSE`。
