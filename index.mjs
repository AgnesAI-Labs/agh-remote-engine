// Agnes 社区插件：远程电脑客户端协议引擎。
//
// 上游是一个 CommonJS 的客户端协议引擎（配对、加密传输、选路、本机入口与绑定仓库），
// 由启动器侧车消费，本身没有宿主入口。这里保留它的协议实现（engine/ 下的 .cjs 原样复用），
// 并把智能体真正需要的动作包成工具：
//   - remote_engine_info       ：协议常量、绑定仓库位置与 ws 依赖可用性；
//   - remote_invitation_inspect：解析并校验配对邀请，不联网、不回显票据；
//   - remote_pair_computer     ：按邀请完成加密配对，可选写入本地绑定仓库；
//   - remote_probe_computer    ：对某条线路做一次加密握手探测，返回耗时；
//   - remote_binding_list      ：列出本地绑定仓库里的远程电脑；
//   - remote_binding_forget    ：删除一条本地绑定。
// 本机网关、桌面窗口与浏览器提示属于桌面壳能力，不在此插件范围内。
// 所有失败都返回可读中文错误文本，不抛出未捕获异常。

import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const baseDir = dirname(fileURLToPath(import.meta.url))

const Kind = Symbol.for('TypeBox.Kind')
const TypeBoxOptional = Symbol.for('TypeBox.Optional')

const cryptoModule = require('./engine/crypto.cjs')
const transport = require('./engine/transport.cjs')
const routeChannels = require('./engine/shared/route-channels.cjs')
const storeModule = require('./engine/store.cjs')

const ok = (text) => ({ content: [{ type: 'text', text }] })
const failed = (code, message, hint) => ({
  content: [{ type: 'text', text: `调用失败（${code}）：${message}\n下一步：${hint}` }],
  isError: true,
})

function handle(error) {
  const code = typeof error?.code === 'string' && error.code.startsWith('REMOTE_') ? error.code : 'REMOTE_ENGINE'
  const message = error instanceof Error ? error.message : String(error)
  const hints = {
    REMOTE_INVITATION: '重新从对方电脑生成绑定信息后整串粘贴，不要只贴其中一段。',
    REMOTE_VERSION: '把对方电脑上的远程插件升级到与本插件同一协议代。',
    REMOTE_NO_ROUTE: '让对方先开启局域网直连或配好隧道，再重新生成绑定信息。',
    REMOTE_AUTH: '绑定信息已失效或已被使用，请重新生成。',
    REMOTE_TIMEOUT: '确认对方在线并检查本机网络；受限网络可能需要先完成网络登录。',
    REMOTE_PROXY: '完成代理认证或更换网络后重试。',
    REMOTE_PROXY_CONFIGURED: '当前远程连接走直连，请确认网络允许直连。',
    REMOTE_INTERCEPTED: '线路返回了网页而非远程协议，检查网络登录页与线路地址。',
    REMOTE_DEPENDENCY: '在插件目录安装 ws@8.23.0（npm install ws@8.23.0）后重试。',
    REMOTE_STORE: '检查绑定仓库文件权限，或换一个可写的 file 路径。',
  }
  return failed(code, message, hints[code] || '确认配对邀请、网络和绑定仓库路径后重试。')
}

function describeRoute(route, index) {
  const url = typeof route?.url === 'string' ? route.url : '(无 url)'
  const channel = typeof route?.channel === 'string' ? route.channel : '(无通道)'
  return `  ${index + 1}. ${channel} ${url}`
}

function pickRoute(binding, index) {
  const routes = Array.isArray(binding?.routes) ? binding.routes : []
  if (routes.length === 0) throw Object.assign(new Error('绑定里没有可用线路'), { code: 'REMOTE_NO_ROUTE' })
  const position = Number.isInteger(index) && index >= 1 ? index - 1 : 0
  if (position >= routes.length) {
    throw Object.assign(new Error(`线路序号超出范围（共 ${routes.length} 条）`), { code: 'REMOTE_NO_ROUTE' })
  }
  return routes[position]
}

function redactBinding(binding) {
  return {
    id: binding.id || binding.instanceId,
    instanceId: binding.instanceId,
    name: binding.name,
    deviceId: binding.deviceId,
    keyId: binding.keyId,
    createdAt: binding.createdAt,
    routes: Array.isArray(binding.routes) ? binding.routes.map((r) => ({ url: r?.url, channel: r?.channel })) : [],
    hasCredential: typeof binding.credential === 'string' && binding.credential.length > 0,
    hasDeviceKey: typeof binding.deviceKey === 'string' && binding.deviceKey.length > 0,
  }
}

const metaReadOnly = {
  isReadOnly: true,
  isDestructive: false,
  isConcurrencySafe: true,
  isOpenWorld: false,
}

const metaNetwork = {
  isReadOnly: false,
  isDestructive: false,
  isConcurrencySafe: false,
  isOpenWorld: true,
}

const metaDestructive = {
  isReadOnly: false,
  isDestructive: true,
  isConcurrencySafe: false,
  isOpenWorld: false,
}

const emptyParameters = {
  [Kind]: 'Object',
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
}

const invitationParameters = {
  [Kind]: 'Object',
  type: 'object',
  properties: {
    invitation: {
      [Kind]: 'String',
      type: 'string',
      minLength: 1,
      description: '配对邀请串：对方生成的 computer: 链接，或邀请对象本身。',
    },
  },
  required: ['invitation'],
  additionalProperties: false,
}

const pairParameters = {
  [Kind]: 'Object',
  type: 'object',
  properties: {
    invitation: {
      [Kind]: 'String',
      type: 'string',
      minLength: 1,
      description: '配对邀请串：对方生成的 computer: 链接，或邀请对象本身。',
    },
    deviceName: {
      [Kind]: 'String',
      [TypeBoxOptional]: 'Optional',
      type: 'string',
      description: '本机在对方列表里显示的名字，缺省用主机名。',
    },
    save: {
      [Kind]: 'Boolean',
      [TypeBoxOptional]: 'Optional',
      type: 'boolean',
      default: true,
      description: '配对成功后是否写入本地绑定仓库。',
    },
    file: {
      [Kind]: 'String',
      [TypeBoxOptional]: 'Optional',
      type: 'string',
      description: '绑定仓库文件路径，缺省为 AGH_REMOTE_STORE 或 AGH 数据目录下的默认位置。',
    },
    timeoutMs: {
      [Kind]: 'Integer',
      [TypeBoxOptional]: 'Optional',
      type: 'integer',
      minimum: 1000,
      maximum: 120000,
      default: 10000,
      description: '单条线路的配对超时（毫秒）。',
    },
  },
  required: ['invitation'],
  additionalProperties: false,
}

const probeParameters = {
  [Kind]: 'Object',
  type: 'object',
  properties: {
    binding: {
      [Kind]: 'Object',
      [TypeBoxOptional]: 'Optional',
      type: 'object',
      properties: {},
      description: '绑定对象本身；与 id 二选一，提供时优先。',
    },
    id: {
      [Kind]: 'String',
      [TypeBoxOptional]: 'Optional',
      type: 'string',
      description: '绑定仓库里的远程电脑标识。',
    },
    file: {
      [Kind]: 'String',
      [TypeBoxOptional]: 'Optional',
      type: 'string',
      description: '绑定仓库文件路径。',
    },
    routeIndex: {
      [Kind]: 'Integer',
      [TypeBoxOptional]: 'Optional',
      type: 'integer',
      minimum: 1,
      maximum: 32,
      default: 1,
      description: '要探测的线路序号（从 1 开始），缺省第一条。',
    },
    timeoutMs: {
      [Kind]: 'Integer',
      [TypeBoxOptional]: 'Optional',
      type: 'integer',
      minimum: 1000,
      maximum: 120000,
      default: 10000,
      description: '握手超时（毫秒）。',
    },
  },
  required: [],
  additionalProperties: false,
}

const listParameters = {
  [Kind]: 'Object',
  type: 'object',
  properties: {
    file: {
      [Kind]: 'String',
      [TypeBoxOptional]: 'Optional',
      type: 'string',
      description: '绑定仓库文件路径。',
    },
  },
  required: [],
  additionalProperties: false,
}

const forgetParameters = {
  [Kind]: 'Object',
  type: 'object',
  properties: {
    id: {
      [Kind]: 'String',
      type: 'string',
      minLength: 1,
      description: '要删除的远程电脑标识。',
    },
    file: {
      [Kind]: 'String',
      [TypeBoxOptional]: 'Optional',
      type: 'string',
      description: '绑定仓库文件路径。',
    },
  },
  required: ['id'],
  additionalProperties: false,
}

function openStore(file) {
  try {
    return storeModule.createRemoteStore(file ? { file } : {})
  } catch (error) {
    throw Object.assign(new Error(error?.message || '绑定仓库不可用'), { code: 'REMOTE_STORE' })
  }
}

function wsAvailable() {
  try {
    require('ws')
    return true
  } catch {
    return false
  }
}

const tools = [
  {
    name: 'remote_engine_info',
    description: '报告远程电脑客户端协议的帧上限、配对与隧道路径、线路通道表、绑定仓库位置，以及本机 ws 依赖是否可用。',
    parameters: emptyParameters,
    meta: metaReadOnly,
    async execute() {
      try {
      const store = openStore()
      const channels = routeChannels.ROUTE_CHANNELS.map((row) => `${row.channel}（优先级 ${row.priority ?? '-'}）`)
      return ok([
        `protocolVersion: ${cryptoModule.VERSION}`,
        `maxFrameBytes: ${cryptoModule.MAX_FRAME}`,
        `maxMessageBytes: ${cryptoModule.MAX_MESSAGE}`,
        `handshakeLimitBytes: ${cryptoModule.MAX_HANDSHAKE}`,
        `pairPath: ${transport.PAIR_PATH}`,
        `tunnelPath: ${transport.TUNNEL_PATH}`,
        `routeChannels: ${channels.length}`,
        ...channels.map((row) => `  - ${row}`),
        `bindingStore: ${store.file}`,
        `bindingStoreSource: ${process.env.AGH_REMOTE_STORE ? 'AGH_REMOTE_STORE' : 'default'}`,
        `wsAvailable: ${wsAvailable()}`,
        wsAvailable()
          ? 'tunnel: 可建立加密隧道，探测与远程控制可用。'
          : 'tunnel: 未安装 ws，配对仍可用，探测与远程控制会返回 REMOTE_DEPENDENCY。',
      ].join('\n'))
      } catch (error) {
        return handle(error)
      }
    },
  },
  {
    name: 'remote_invitation_inspect',
    description: '解析并校验配对邀请串：确认协议版本、实例、票据有效期与线路列表，不联网、不回显票据内容。',
    parameters: invitationParameters,
    meta: metaReadOnly,
    async execute(args) {
      try {
        const invite = transport.parseInvitation(args?.invitation)
        const expired = Number.isFinite(invite.expiresAt) ? invite.expiresAt <= Date.now() : false
        return ok([
          `valid: true`,
          `version: ${invite.version}`,
          `instanceId: ${invite.instanceId}`,
          `name: ${invite.name}`,
          `expiresAt: ${new Date(invite.expiresAt).toISOString()}`,
          `expired: ${expired}`,
          `routes: ${invite.routes.length}`,
          ...invite.routes.map(describeRoute),
          expired ? '提示：这份邀请已过期，请让对方重新生成。' : '提示：邀请未过期，可直接用 remote_pair_computer 配对。',
        ].join('\n'))
      } catch (error) {
        return handle(error)
      }
    },
  },
  {
    name: 'remote_pair_computer',
    description: '按配对邀请与本机身份完成端到端加密配对，返回绑定摘要，并把绑定写入本地仓库（可用 save=false 跳过）。',
    parameters: pairParameters,
    meta: metaNetwork,
    async execute(args) {
      try {
        const options = { name: args?.deviceName || undefined, timeoutMs: args?.timeoutMs || 10000 }
        const binding = await transport.pairComputer(args?.invitation, options)
        const summary = redactBinding(binding)
        const lines = [
          `paired: true`,
          `id: ${summary.id}`,
          `name: ${summary.name}`,
          `deviceId: ${summary.deviceId}`,
          `routes: ${summary.routes.length}`,
          ...summary.routes.map(describeRoute),
        ]
        if (args?.save === false) {
          lines.push('saved: false（按入参要求未写入绑定仓库）')
          return ok(lines.join('\n'))
        }
        const store = openStore(args?.file)
        const stored = await store.put({ ...binding, id: summary.id })
        lines.push(`saved: true`, `bindingStore: ${store.file}`, `storedId: ${stored.id}`)
        return ok(lines.join('\n'))
      } catch (error) {
        return handle(error)
      }
    },
  },
  {
    name: 'remote_probe_computer',
    description: '对某个已绑定远程电脑的一条线路做一次加密握手探测，返回是否连通与实际耗时（毫秒）。',
    parameters: probeParameters,
    meta: metaNetwork,
    async execute(args) {
      try {
        let binding = args?.binding
        if (!binding) {
          if (typeof args?.id !== 'string' || !args.id) {
            return failed('REMOTE_NOT_FOUND', '缺少 binding 或 id', '传入绑定对象，或传入绑定仓库里的远程电脑标识。')
          }
          const store = openStore(args?.file)
          binding = await store.get(args.id)
          if (!binding) return failed('REMOTE_NOT_FOUND', '绑定仓库里没有这台远程电脑', '先用 remote_binding_list 核对标识。')
        }
        const position = Number(args?.routeIndex) || 1
        const route = pickRoute(binding, position)
        const ms = await transport.probeRemote(binding, route, { timeoutMs: args?.timeoutMs || 10000 })
        return ok([
          'reachable: true',
          `route: ${route.channel} ${route.url}`,
          `handshakeMs: ${ms}`,
        ].join('\n'))
      } catch (error) {
        return handle(error)
      }
    },
  },
  {
    name: 'remote_binding_list',
    description: '列出本地绑定仓库里的远程电脑，只显示标识、名称与线路，不显示凭据与设备密钥。',
    parameters: listParameters,
    meta: metaReadOnly,
    async execute(args) {
      try {
        const store = openStore(args?.file)
        const bindings = await store.list()
        if (bindings.length === 0) {
          return ok(`bindingStore: ${store.file}\nbindings: 0\n提示：用 remote_pair_computer 配对后这里才会有记录。`)
        }
        const blocks = bindings.map((binding, index) => {
          const summary = redactBinding(binding)
          const routes = summary.routes.length === 0 ? ['  (无线路)'] : summary.routes.map(describeRoute)
          return [
            `${index + 1}. ${summary.id}`,
            `   name: ${summary.name ?? '(未命名)'}`,
            `   routes: ${summary.routes.length}`,
            ...routes,
          ].join('\n')
        })
        return ok([`bindingStore: ${store.file}`, `bindings: ${bindings.length}`, ...blocks].join('\n'))
      } catch (error) {
        return handle(error)
      }
    },
  },
  {
    name: 'remote_binding_forget',
    description: '从本地绑定仓库删除一台远程电脑的绑定；只影响本机记录，不通知对方，也不可撤销。',
    parameters: forgetParameters,
    meta: metaDestructive,
    async execute(args) {
      try {
        const store = openStore(args?.file)
        const existing = await store.get(args?.id)
        if (!existing) return failed('REMOTE_NOT_FOUND', '绑定仓库里没有这台远程电脑', '先用 remote_binding_list 核对标识。')
        await store.delete(args.id)
        return ok([`removed: true`, `id: ${args.id}`, `bindingStore: ${store.file}`].join('\n'))
      } catch (error) {
        return handle(error)
      }
    },
  },
]

export const main = {
  name: 'agh-remote-engine',
  apply(ctx) {
    for (const tool of tools) ctx.tools.register(tool)
    const body = readFileSync(join(baseDir, 'SKILL.md'), 'utf8')
    ctx.skills.register({
      name: 'remote-engine-protocol',
      description: '使用远程电脑客户端协议引擎：解析配对邀请、完成加密配对、探测线路并管理本地绑定仓库。',
      body,
    })
  },
}

export default main
