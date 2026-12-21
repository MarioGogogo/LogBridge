# Web 端日志监控接入指南（logbridge-web.js）

本文介绍如何把 [dist-sdks/logbridge-web.js](../dist-sdks/logbridge-web.js) 接入任意 Web / H5 / WebView 项目（Vue、React、原生 JS 均可），实现与 [移动端 Demo App](../examples/demo-app/) 相同的日志采集能力：Console 输出、运行时异常、资源加载失败、网络请求、业务链路日志和远程方法调用（RPC）。

SDK 为**零依赖单文件 ES Module**（约 35 KB），复制进项目即可使用，无需安装 npm 包。

---

## 目录

1. [工作原理](#1-工作原理)
2. [前置条件](#2-前置条件)
3. [引入 SDK](#3-引入-sdk)
4. [五分钟接入模板](#4-五分钟接入模板)
5. [Vue 3 项目接入](#5-vue-3-项目接入)
6. [初始化参数速查](#6-初始化参数速查)
7. [自动采集范围](#7-自动采集范围)
8. [手动埋点 API](#8-手动埋点-api)
9. [业务链路 TraceId 串联](#9-业务链路-traceid-串联)
10. [远程方法调用（RPC）](#10-远程方法调用rpc)
11. [配对模式（可选）](#11-配对模式可选)
12. [运行时行为](#12-运行时行为)
13. [生产环境建议](#13-生产环境建议)
14. [常见问题](#14-常见问题)

---

## 1. 工作原理

```
你的页面 (H5 / WebView)                     监控台 (Web)
   │  initWebLogBridge()                        │
   ├─ 自动 hook：console / 异常 / fetch / XHR    │
   │        │ WebSocket                          │
   │        ▼                                    │
   │   LogBridge Hub (TCP 9527) ◄────────────────┘
   │   开发：ws://192.168.x.x:9527/ws
   │   线上：wss://logs.byteyou.top/ws
   ▼
日志实时上报 → 监控台按设备展示、筛选、查看详情、远程调用 RPC
```

- 页面（客户端）与监控台是**两条独立的 WebSocket 连接**，必须连到**同一个 Hub** 才能在设备列表中看到对方。
- 断线自动重连，离线日志最多缓冲 500 条，恢复后补报。
- 页面用 HTTPS 时必须使用 `wss://`，HTTP 内网调试用 `ws://`。

## 2. 前置条件

| 项目 | 要求 |
| --- | --- |
| Hub 服务 | 已启动 LogBridge Hub（开发机默认 `0.0.0.0:9527`，健康检查 `http://<hub>/api/health`） |
| 网络可达 | 目标页面所在设备能访问 Hub 的 TCP 9527 端口（真机与电脑需同一局域网） |
| 监控台 | 开发时 `pnpm dev` 后访问 `http://localhost:5173`；线上 [https://logs.byteyou.top/](https://logs.byteyou.top/) |
| 模块环境 | 项目使用 ES Module（`<script type="module">` 或打包器）；不支持 CommonJS `require` |

> [!WARNING]
> Hub 默认监听 `0.0.0.0:9527`，请在可信网络中使用，不要把调试端口直接暴露到公网。日志可能包含请求头、令牌和业务数据，分享前请脱敏。

## 3. 引入 SDK

从仓库复制独立产物到你的项目中（Demo App 的做法是放进 `src/vendor/`）：

```bash
cp dist-sdks/logbridge-web.js path/to/your-project/src/vendor/logbridge-web.js
```

然后在代码中按需导入：

```js
import { initWebLogBridge, createTraceId, createVueLogBridgePlugin } from './vendor/logbridge-web.js';
```

该文件导出的完整清单：

| 导出名 | 用途 |
| --- | --- |
| `initWebLogBridge(options)` | 初始化客户端，自动安装 console / 异常 / 网络采集，返回 `LogBridgeClient` |
| `createVueLogBridgePlugin(client)` | Vue 3 插件：捕获组件错误、注入 `$logbridge` |
| `createTraceId()` | 生成链路 TraceId（`tr-xxxxxxxx` 格式） |
| `LogBridgeClient` | 客户端类（一般不直接 new，用 `initWebLogBridge`） |
| `createId(prefix)` / `safeSerialize` / `formatArgsPreview` / `createStandardSocketFactory` | 内部工具，通常不需要 |

**TypeScript 项目（可选）**：JS 文件不带类型声明，可放一个同名的 `logbridge-web.d.ts`：

```ts
export interface RpcMethodRegistration {
  name: string;
  group?: string;
  description?: string;
  sampleParams?: Record<string, unknown>;
  handler: (params?: any) => unknown | Promise<unknown>;
}

export interface LogBridgeClient {
  readonly clientId: string;
  readonly connected: boolean;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, extra?: {
    category?: 'console' | 'network' | 'bridge' | 'error' | 'backend' | 'rpc' | 'native';
    args?: unknown[];
    payload?: unknown;
    stack?: string;
    traceId?: string;
  }): void;
  logError(err: unknown, contextMessage?: string): void;
  logNetwork(network: Record<string, unknown>, traceId?: string): void;
  traceObject<T extends Record<string, any>>(target: T, namespace?: string): T;
  registerMethod(reg: RpcMethodRegistration): () => void;
  unregisterMethod(name: string): void;
  installConsoleHook(): void;
  uninstallConsoleHook(): void;
  flush(): void;
  destroy(): void;
}

export interface WebLogBridgeOptions {
  serverUrl: string;
  clientId?: string;
  deviceName?: string;
  appName?: string;
  os?: string;
  appVersion?: string;
  enabled?: boolean;
  hookConsole?: boolean;
  hookErrors?: boolean;
  hookNetwork?: boolean;
  registerBuiltins?: boolean;
  allowEval?: boolean;
  fullNetworkPayload?: boolean;
  maxQueueSize?: number;
  flushIntervalMs?: number;
  waitForWelcome?: boolean;
  onPairingCode?: (code: string, ttl: number) => void;
  onConnectionChange?: (state: 'connected' | 'connecting' | 'stopped') => void;
}

export function initWebLogBridge(options: WebLogBridgeOptions): LogBridgeClient;
export function createVueLogBridgePlugin(client: LogBridgeClient): { install(app: any): void };
export function createTraceId(): string;
```

## 4. 五分钟接入模板

以下是最常用的标准接入，适用于任何前端项目（Demo App 的 `diagnostics.ts` 就是这个模式的完整版）：

```js
import { initWebLogBridge } from './vendor/logbridge-web.js';

let client = null;

function connectLogBridge() {
  client = initWebLogBridge({
    // Hub WebSocket 地址。https 页面必须用 wss://
    serverUrl: 'ws://192.168.1.10:9527/ws',

    // 设备与应用标识，显示在监控台设备列表中
    deviceName: 'iPhone 15 Pro (业务 H5)',
    appName: '你的应用名',
    appVersion: '1.0.0',
    os: 'iOS 18.1',           // 可选；不传则监控台不显示系统版本

    // 安全开关：生产构建务必保持 false
    allowEval: false,          // 是否允许监控台远程执行 JS 表达式
    registerBuiltins: false,   // 是否注册 storage/page 内置 RPC（见第 10 节）

    waitForWelcome: true,      // 等待 Hub 确认后再上报，更稳妥

    onConnectionChange(status) {
      // 'connected' | 'connecting' | 'stopped'
      if (status === 'connected') {
        console.info('LogBridge 已接入，日志开始上报');
      }
    }
  });

  // 重要：关闭外层 console 采集后，手动安装内层 hook。
  // 见下方「关于 console 重复上报」说明。
  client.installConsoleHook();
}

connectLogBridge();

// 页面卸载时释放（SPA 路由销毁、调试面板关闭等场景）
// client.destroy();
```

### 关于 console 重复上报（重要）

经实测验证：**默认配置下，每条 `console.log/info/warn/error` 会被上报两次**。原因是 SDK 内部有两层 console hook——`sdk-core` 构造器装一层（带完整参数和 Error 堆栈），`sdk-web` 的初始化又装一层（只有格式化文本）。两层检查的是同一个 `hookConsole` 选项，无法只关掉其中一层。

推荐做法（即上面模板的写法）：

```js
const client = initWebLogBridge({
  // ...
  hookConsole: false,      // 1. 跳过外层重复 hook
});
client.installConsoleHook(); // 2. 手动安装内层 hook（保留 args 与 Error 堆栈，能力更全）
```

这样每条 console 输出只上报一条，且附带完整参数（`args`）和 Error 堆栈（`stack`）。不接 console 自动采集时传 `hookConsole: false` 且不要调用 `installConsoleHook()` 即可。

## 5. Vue 3 项目接入

Vue 项目在上述基础上使用官方插件，可获得**组件错误捕获**（生产版 Vue 会静默吞掉组件错误，必须装 errorHandler 才能上报）：

```js
import { initWebLogBridge, createVueLogBridgePlugin } from './vendor/logbridge-web.js';
import { createApp } from 'vue';
import App from './App.vue';

const client = initWebLogBridge({ /* 同第 4 节 */ });
client.installConsoleHook();

const app = createApp(App);
app.use(createVueLogBridgePlugin(client));
app.mount('#app');
```

插件做两件事：

1. 包装 `app.config.errorHandler`——组件错误通过 `logError` 上报（含堆栈），**并且保留你原有的 errorHandler**（链式调用，不会覆盖业务处理逻辑）。
2. 注入 `app.config.globalProperties.$logbridge`，Options API 里可用 `this.$logbridge` 访问客户端。

如需在组合式 API 中埋点，直接把 `client` 提供出去即可（provide / 单例导出均可），不必依赖 `$logbridge`。

**动态接入 / 断开**（如 Demo App 的「远程诊断」弹窗模式）：保存安装前的 `errorHandler` 与 `globalProperties`，销毁时恢复：

```js
const { errorHandler, globalProperties } = app.config;
createVueLogBridgePlugin(client).install(app);

// 之后断开时：
app.config.errorHandler = errorHandler;
delete globalProperties.$logbridge;
client.destroy();
```

> [!TIP]
> 若你的 Vue 页面运行在已接入 LogBridge 的 **React Native 宿主 App 的 WebView** 中，宿主侧已注入采集器，页面不应再自连 Hub（否则双重上报）。Demo App 用 `Boolean(window.ReactNativeWebView)` 判断并跳过自连，组件错误转为 `console.error` 交给宿主上报。

## 6. 初始化参数速查

`initWebLogBridge(options)` 全部参数：

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `serverUrl` | `string` | 必填 | Hub WebSocket 地址，如 `ws://192.168.1.10:9527/ws`。只写 `IP:端口` 需自行补全协议与 `/ws` 路径 |
| `deviceName` | `string` | 按 UA 检测 | 设备名，如 `iPhone WebView`、`Android WebView`。建议填业务有意义的名字 |
| `appName` | `string` | `'App'` | 应用名 |
| `appVersion` | `string` | — | 应用版本号 |
| `os` | `string` | — | 系统版本描述，如 `iOS 18.1` |
| `clientId` | `string` | 自动生成 | 自定义客户端 ID；同一 ID 重复连接会被新会话顶替 |
| `enabled` | `boolean` | `true` | 总开关。`false` 时不上报、不 hook、不连接（用于生产构建） |
| `hookConsole` | `boolean` | `true` | 自动采集 console 输出。**注意重复上报问题**，见第 4 节 |
| `hookErrors` | `boolean` | `true` | 自动采集 window error、Promise rejection、资源加载失败 |
| `hookNetwork` | `boolean` | `true` | 自动采集 fetch 与 XHR 请求 |
| `registerBuiltins` | `boolean` | `true` | 注册内置 RPC（storage 读写、page 信息等），**生产建议关闭** |
| `allowEval` | `boolean` | `false` | 开放 `debug.eval` 远程执行 JS，**仅限开发环境** |
| `waitForWelcome` | `boolean` | `false` | 等到 Hub 回 `welcome` 才标记连接成功并上报（Demo App 开启） |
| `fullNetworkPayload` | `boolean` | `false` | 网络日志快照完整 JSON（否则走安全序列化，深度/长度受限） |
| `maxQueueSize` | `number` | `500` | 离线时最大缓冲条数 |
| `flushIntervalMs` | `number` | `120` | 批量上报间隔（毫秒） |
| `onConnectionChange` | `(state) => void` | — | 连接状态回调：`connected` / `connecting` / `stopped` |
| `onPairingCode` | `(code, ttl) => void` | — | 传入后启用配对模式，见第 11 节 |

地址写法速记：

- 开发（电脑本机）：`ws://localhost:9527/ws`
- 开发（真机 → 电脑）：`ws://<电脑局域网IP>:9527/ws`，如 `ws://192.168.1.10:9527/ws`
- 线上 / HTTPS 页面：`wss://logs.byteyou.top/ws`

## 7. 自动采集范围

接入后（默认参数 + 第 4 节的 console hook 修正）无需写任何埋点，以下内容自动上报：

### 7.1 Console 输出

| console 方法 | 上报级别 |
| --- | --- |
| `console.debug` | debug |
| `console.log` / `console.info` | info |
| `console.warn` | warn |
| `console.error` | error |

- 最多取前 8 个参数；对象序列化进 `args`，Message 拼接文本上限 2048 字符。
- 参数中含 `Error` 对象时，同时上报 `stack` 堆栈。
- 采集失败不影响业务 console 正常输出。

### 7.2 运行时异常（category: `error`）

| 异常类型 | 上报内容 |
| --- | --- |
| `window.onerror`（JS 运行时错误） | 错误消息 + 堆栈 + 出错文件名/行号/列号 |
| `unhandledrejection`（Promise 未处理拒绝） | reject 原因 + 堆栈 |
| 资源加载失败（`<script>` / `<link>` / `<img>` 不冒泡，用捕获阶段监听） | `资源加载失败 [TAG] URL`（URL 去掉签名参数，`data:`/`blob:` 内容省略） |

> 排查启动白屏时，应先初始化 LogBridge 再加载关键脚本——SDK 无法回溯初始化之前的错误。堆栈行列号对应浏览器执行的代码，映射回源码需匹配的 source map。

### 7.3 网络请求（category: `network`）

自动包装 `window.fetch` 和 `XMLHttpRequest`：

- 记录：method、URL、状态码、耗时、请求/响应头、请求/响应体（字符串 body 尝试按 JSON 解析）。
- 自动为请求注入 `x-trace-id` 请求头（业务已自带则不覆盖）——后端服务按同一 TraceId 记日志即可在监控台串联全链路。
- 上报级别：状态码 ≥ 400 或网络错误 → **error**；耗时 ≥ 1 秒 → **warn**；其余 → info。
- 发往 `/api/logs/ingest` 的内部请求自动跳过，不会形成日志套娃。
- 大响应保护：超过 200 KB 不做 JSON 解析，文本超过 8000 字符截断并标注。

### 7.4 监控台看到的日志类别

| category | 来源 |
| --- | --- |
| `console` | console 输出与业务埋点 |
| `error` | 运行时异常、资源加载失败、`logError` |
| `network` | fetch / XHR / `logNetwork` |
| `bridge` | `traceObject` 追踪的 JSBridge / 原生方法调用 |
| `rpc` / `backend` / `native` | 其他端（CLI 管道、后端、原生 SDK）上报 |

## 8. 手动埋点 API

自动采集覆盖不到的业务语义日志，用客户端方法手动上报：

### client.log —— 通用日志

```js
client.log('info', '购物流程开始，进入商品列表', {
  category: 'console',                       // 归类，见 7.4
  traceId: flowTraceId,                      // 链路 TraceId，见第 9 节
  payload: { route: '/pages/home/index', skuCount: 12 }  // 附加数据，对象会被安全序列化
});
client.log('warn', '商品库存低于预警阈值', { payload: { skuId: 'SKU-1', remain: 3 } });
```

### client.logError —— 异常上报

```js
try {
  riskyOperation();
} catch (err) {
  client.logError(err, '下单流程异常');   // 上报消息、堆栈、序列化后的错误对象
}
```

### client.traceObject —— JSBridge / 服务对象追踪

把一个对象的方法整体包一层，每次调用的**入参、返回值、耗时、错误**自动上报为 `bridge` 类别日志：

```js
const rawNativeBridge = {
  async getDeviceInfo() { /* ... */ return { model: 'iPhone 15 Pro' }; },
  async getLocation(opts) { /* ... */ return { lat: 31.2, lng: 121.4 }; }
};

// 返回代理对象，用法与原对象完全一致；未连接时也可先用本地 console 版本降级
const nativeBridge = client
  ? client.traceObject(rawNativeBridge, 'NativeBridge')
  : rawNativeBridge;

await nativeBridge.getLocation({ highAccuracy: true });
// 监控台出现：NativeBridge.getLocation() 耗时 28ms OK，含入参与返回值
```

### 其他客户端方法

| 方法 | 说明 |
| --- | --- |
| `client.connected` | 只读布尔值，当前是否已连接 Hub |
| `client.clientId` | 本端 ID |
| `client.flush()` | 立即把缓冲中的日志发出去 |
| `client.destroy()` | 停止连接、卸载全部 hook（console / fetch / XHR / 事件监听） |
| `client.installConsoleHook()` / `uninstallConsoleHook()` | 手动安装 / 卸载内层 console 采集 |

## 9. 业务链路 TraceId 串联

Demo App 的购物流程（浏览 → 加购 → 下单 → 支付）演示了完整的链路串联，做法三步：

```js
import { createTraceId } from './vendor/logbridge-web.js';

// 1. 流程开始时生成 TraceId
const flowTraceId = createTraceId();          // 如 'tr-9f3a2b1c'

// 2. 业务日志都带上它
client.log('info', '提交订单 POST /orders/create', {
  traceId: flowTraceId,
  payload: { amount: 199 }
});

// 3. 调后端接口时放进请求头（fetch hook 注入的是随机 ID，业务链路要显式带上）
await fetch('/api/orders/create', {
  headers: { 'x-trace-id': flowTraceId }
});
```

后端按 `x-trace-id` 记录日志（或接入 CLI 管道采集），在监控台搜索该 TraceId，即可同时看到**前端操作、网络请求、后端服务日志**的完整时间线。

## 10. 远程方法调用（RPC）

在客户端注册方法后，可在监控台选择设备、填参数、远程执行并看到返回值和耗时——这是「电脑调试真机」的核心能力：

```js
client.registerMethod({
  name: 'app.showToast',                       // 方法名，监控台按此调用
  group: '业务方法',                            // 监控台中的分组名
  description: '从 PC 后台在手机页面上弹出 Toast 提示',
  sampleParams: { message: '你好，LogBridge' }, // 参数示例，方便调试者填参
  handler: (params) => {
    showToast(params?.message || 'Hello!');
    return { displayed: true, message: params?.message };  // 返回值回传监控台
  }
});
// registerMethod 返回反注册函数：const off = client.registerMethod(...); off();
```

要点：

- `handler` 支持 async，返回值自动安全序列化后回传；抛错会把错误信息回传给监控台。
- 连接期间注册/反注册会实时同步到 Hub，无需重连。

### 内置 RPC 方法（`registerBuiltins: true` 时自动注册）

| 方法 | 功能 |
| --- | --- |
| `storage.getAll` | 读取 localStorage / sessionStorage / Cookie |
| `storage.set` | 写入 localStorage 键值 |
| `storage.clear` | 清空当前域名 localStorage |
| `page.getInfo` | 当前 URL、标题、视口尺寸、UserAgent |
| `page.reload` | 远程刷新页面 |
| `debug.eval` | 远程执行 JS 表达式（**仅** `allowEval: true` 时注册） |

> [!WARNING]
> `registerBuiltins` 和 `allowEval` 都属远程控制能力：storage 方法可读用户本地数据（含可能的令牌），`debug.eval` 可执行任意表达式。生产构建务必关闭（`registerBuiltins: false`、`allowEval: false`），只注册你明确需要的业务方法。打包版 Demo 仅保留 `app.showToast`、`bridge.callNative`、`router.getPages` 三个示例方法。

## 11. 配对模式（可选）

默认直连：连上 Hub 即上报，日志对所有监控台会话可见。若要求「只有完成配对的那个监控台能看到本设备」，传入 `onPairingCode`：

```js
initWebLogBridge({
  // ...
  onPairingCode(code, ttl) {
    // 弹窗展示四位配对码 code 与剩余秒数 ttl，
    // 收到 onConnectionChange('connected') 后关闭弹窗
  }
});
```

流程：监控台发起配对 → Hub 下发四位码到客户端弹窗 → 调试者在监控台输入 → 配对成功后该设备的日志与 RPC 仅对配对会话开放。完整交互实现见 [Demo App 的连接逻辑](../examples/demo-app/src/diagnostics.ts)。

## 12. 运行时行为

了解这些行为有助于排查「日志为什么没上来」：

| 行为 | 说明 |
| --- | --- |
| 断线重连 | 自动重连，指数退避（1s 起，上限 10s）；重连成功后缓冲日志补报 |
| 离线缓冲 | 未连接时日志进内存队列，上限 `maxQueueSize`（500 条），超出丢最旧的 |
| 批量上报 | 队列满 20 条立即发送；否则按 `flushIntervalMs`（120ms）定时发送；每批最多 50 条 |
| 心跳 | 连接后每 15 秒 ping 一次保活 |
| 会话顶替 | 同一 `clientId` 被新连接顶替或收到 `hub:replaced` 时自动 `destroy()`，不再重连（code 4000） |
| 初始化时机 | hooks 在 `initWebLogBridge` 调用时安装；初始化前的错误、请求无法回溯 |

## 13. 生产环境建议

1. **按环境开关**。用构建变量控制接入，避免线上常驻调试通道：

   ```js
   // Vite 示例；webpack 用 process.env.NODE_ENV 同理
   if (import.meta.env.DEV) {
     connectLogBridge();
   }
   ```

   或初始化时传 `enabled: import.meta.env.DEV`，由 SDK 内部跳过一切行为。

2. **生产至少关闭**：`registerBuiltins: false`（防 storage 读取/清空）、`allowEval: false`（防远程执行）。`hookNetwork` 采集的请求头可能带 `Authorization`，公网环境评估是否需要 `hookNetwork: false` 或后端脱敏。

3. **HTTPS 页面必须 `wss://`**，否则浏览器拦截混合内容，连接静默失败。

4. **公网部署 Hub 前必须做访问控制**：监控台与 API 加身份验证；配对模式可限制日志可见范围，但不能替代鉴权。

5. **deviceName 带业务语义**，如 `用户端 H5 (v2.3.1)`，方便在监控台设备列表中定位。

## 14. 常见问题

**监控台设备列表里没有我的页面？**
依次确认：① Hub 健康：浏览器打开 `http://<hub>:9527/api/health`；② 页面与监控台连的是**同一个 Hub**（两条独立连接）；③ `onConnectionChange` 是否收到过 `connected`；④ 真机与电脑是否同网段、9527 端口是否可达（可先用手机浏览器访问 `http://<电脑IP>:9527/api/health` 验证连通性）。

**连接一段时间后不再重连了？**
可能收到 code 4000（被同 `clientId` 的新会话顶替）或 `hub:replaced`，此时 SDK 会停止重连。避免多处同时用相同 `clientId` 连接。

**每条 console 日志出现两条相同记录？**
默认双层 hook 重复采集，按第 4 节改为 `hookConsole: false` + `client.installConsoleHook()`。

**HTTPS 页面连不上 Hub？**
必须用 `wss://` 地址（如线上 `wss://logs.byteyou.top/ws`）。`ws://` 会被浏览器混合内容策略拦截，表现为一直 connecting。

**网络请求没有记录请求体？**
仅字符串 body 会被记录并尝试 JSON 解析；`FormData`、`Blob`、文件上传不上报。响应体过大（>200 KB）不做解析，长文本截断到 8000 字符。

**日志里能看到敏感信息吗？**
能。Console 参数、请求头（含 Cookie / Authorization）、业务 payload 都按原样（安全序列化）上报。这是调试能力，也是泄露风险：公网部署务必鉴权，分享日志前脱敏。

**页面跑在已接入监控的 RN App 的 WebView 里，需要再接吗？**
不需要自连。宿主 RN 采集器已接管本页 console / 异常 / 网络；参照 Demo App 用 `window.ReactNativeWebView` 判断并跳过初始化，把组件错误转成 `console.error` 交给宿主即可。

**怎么彻底移除 SDK 的影响？**
调用 `client.destroy()`：恢复被包装的 console / fetch / XHR / 事件监听、停止心跳与重连。SPA 中在组件卸载时调用（见第 5 节的 Vue 恢复示例）。

---

## 附：与 Demo App 的对照

本文各节对应的实现出处，需要更完整的参考实现时看这几处：

| 主题 | 代码位置 |
| --- | --- |
| 连接管理、地址解析、超时与状态机 | [examples/demo-app/src/diagnostics.ts](../examples/demo-app/src/diagnostics.ts) |
| 业务埋点、TraceId 串联、RPC 注册、JSBridge 追踪 | [examples/demo-app/src/App.vue](../examples/demo-app/src/App.vue) |
| SDK 全部采集逻辑源码 | [packages/sdk-web/src/index.ts](../packages/sdk-web/src/index.ts)、[packages/sdk-core/src/client.ts](../packages/sdk-core/src/client.ts) |
| 独立产物再生成 | 仓库根目录执行 `pnpm build`（脚本自动产出 `dist-sdks/`） |
