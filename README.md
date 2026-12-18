<div align="center">

# LogBridge

**在电脑上追踪一次 App 请求，从手指点击到后端响应。**

React Native · UniApp · Vue / WebView · Node.js 20+

[快速开始](#快速开始)　·　[控制台预览](#控制台预览)　·　[接入应用](#接入应用)　·　[接入后端](#接入后端)　·　[开发指南](#开发指南)

</div>

[![LogBridge 架构图，展示移动端 SDK、后端日志、Hub 与调试控制台之间的数据流](docs/logbridge-architecture.png)](docs/logbridge-architecture.png)

LogBridge 把手机上的 Console、网络请求、JSBridge 调用和后端日志汇集到本地控制台。用同一个 `TraceId` 查找一次请求的相关记录，也可以从电脑调用 App 注册的方法，直接查看返回值和耗时。

## 快速开始

准备好 **Node.js 20+** 和 **pnpm**。第一次体验只需要浏览器，仓库自带一个模拟移动端的 WebView 示例。

```bash
git clone https://github.com/MarioGogogo/LogBridge.git
cd LogBridge
pnpm install
pnpm dev
```

打开 [调试控制台](http://localhost:5173) 和 [示例应用](http://localhost:5174)，把两个窗口并排放置。保持示例应用打开，让它与本地 Hub 保持连接。

| 想验证什么 | 在哪里操作 | 预期结果 |
| --- | --- | --- |
| 一次下单经过哪些服务 | 在示例应用点击 **3. 发起业务请求** | 复制返回的 `TraceId`，在控制台搜索，查看网络请求、库存校验和订单生成记录 |
| 为什么请求失败 | 点击 **4. 模拟 401 鉴权报错** | 在同一条链路上对照客户端响应和服务端鉴权日志 |
| 电脑能否调用 App | 在控制台选择示例设备和 `app.showToast`，传入 `{"message":"你好，LogBridge"}` | 示例应用弹出提示，控制台显示返回值和耗时 |

### 打包版 Demo 的远程诊断

`pnpm dev` 下，Demo 自动连接当前主机的 9527 端口。运行 `pnpm --filter @logbridge/demo-app... build` 后，可把 `examples/demo-app/dist/` 中的文件部署到静态站点。打包版每次打开页面都默认关闭诊断，不保存 Hub 地址。

1. 点击右上角「远程诊断」，输入手机能访问的可信 Hub 地址，例如 `192.168.1.10:9527` 或 `ws://192.168.1.10:9527/ws`。只填主机时默认端口为 9527。
2. 点击「连接 LogBridge」。收到与本机客户端 ID 一致的 `hub:welcome` 后，页面才提示「LogBridge 已接入」。10 秒内未确认可检查地址和网络后重试。
3. 点击接入状态，选择「断开连接」结束本次诊断。打包版断线后需要重新手动连接。

HTTPS 页面需要可用的 `wss://` 地址，例如 `wss://hub.example.com/ws`。内置 Hub 默认只提供 HTTP 和 WS。使用反向代理时，将 WebSocket 路径 `/ws` 和示例接口 `/demo-backend/` 转发到同一 Hub。握手仅确认协议连接，不验证服务端身份。诊断期间会发送日志和示例请求详情，请仅在受控环境使用。打包版仅开放 `app.showToast`、`bridge.callNative` 和 `router.getPages` 三个示例方法。

### 验证前端异常

在控制台选择日志级别 `ERROR`，逐个点击示例应用「前端异常模拟」中的按钮。点击日志查看详情，运行时错误可从堆栈中第一个业务函数开始排查。

| 场景 | 日志线索 |
| --- | --- |
| CDN 失败 | 本地故意请求缺失的 `checkout-widget.min.js`。查看 `资源加载失败 [SCRIPT]` 和资源地址，点击「收起白屏」关闭预览。 |
| 依赖缺少方法 | `pricePlugin.formatDiscount is not a function`，检查依赖版本和实际导出。 |
| 漏导入自定义方法 / 变量未声明 | `formatOrderNumber` 或 `currentCustomer` 后跟 `is not defined`，检查导入、拼写和作用域。 |
| 空值读取长度 | `renderItemCount` 报错，消息区分 `null` 和 `undefined`，检查 `getOrderItems` 的返回值。 |
| 全局脚本异常 / Promise 未处理 | 分别查找 `Window Error` 和 `Unhandled Promise Rejection`。 |

排查启动白屏时，应先初始化 Web SDK，再加载关键脚本。SDK 无法回溯初始化前的错误。资源错误事件能标出失败的 URL，具体 HTTP 状态或网络原因需结合浏览器网络面板确认。堆栈行列号对应浏览器执行的代码，映射回原始源码需使用匹配的 source map。

> [!TIP]
> 设备列表为空时，先打开 [Hub 健康检查](http://127.0.0.1:9527/api/health)，再确认示例应用仍在运行。控制台连上 Hub 和手机连上 Hub 是两条独立的连接。

## 控制台预览

[![LogBridge 控制台，左侧选择设备，中间筛选日志，右侧调用 App 方法](docs/SnowShot_2026-12-17_01-17-14.png)](docs/SnowShot_2026-12-17_01-17-14.png)

- **选择设备**　按客户端、日志级别和关键词筛选。跨端追踪时，清除单设备筛选以便同时看到后端记录。
- **检查请求**　展开网络详情查看请求与响应，复制 cURL 复现问题。切换到 JSBridge 追踪可查看原生方法的参数和耗时。
- **调用方法**　选择在线设备，编辑 JSON 参数并执行。可在调用历史中查看结果或重放请求。

## 接入应用

从 [dist-sdks](dist-sdks/) 复制对应的独立 JS 文件到应用中。下方示例假设 SDK 与初始化代码位于同一目录。真机请把 `192.168.1.10` 换成开发电脑的局域网地址，并确保设备能访问 TCP 端口 `9527`。

> [!WARNING]
> Hub 默认监听 `0.0.0.0:9527`。请在可信网络中使用，避免将调试接口直接暴露到公网。日志可能包含请求头、令牌和业务数据，分享前请脱敏。以下示例关闭内置 RPC，只注册需要调试的方法。

### React Native

`logbridge-rn.js` 运行在 React Native 的 JS 层，无法直接采集原生层的日志、异常或网络请求。

| 功能 | 支持情况 |
| --- | --- |
| JS 层 `console.log`、`console.warn`、`console.error` | ✅ |
| JS 层异常捕获（`ErrorUtils`） | ✅ |
| JS 层网络请求（Fetch、XHR） | ✅ |
| AsyncStorage 读写 | ✅ 需启用内置 RPC 并传入 `asyncStorage` 实例 |
| Hermes 运行环境信息 | ✅ 需启用内置 RPC |
| Android 原生 Logcat 日志 | ❌ |
| iOS 原生 NSLog 日志 | ❌ |
| Java / Kotlin / Swift 原生异常 | ❌ |
| Native Crash（原生崩溃） | ❌ |
| 原生层独立发起的网络请求 | ❌ |

以下示例通过 `registerBuiltins: false` 关闭了内置 RPC。如需使用表中的内置方法，请将其设为 `true`。

```js
import { initRNLogBridge } from './logbridge-rn.js';

const bridge = initRNLogBridge({
  serverUrl: 'ws://192.168.1.10:9527/ws',
  deviceName: 'Android 测试机',
  enabled: __DEV__,
  registerBuiltins: false,
  onConnectionChange(state) {
    console.info('LogBridge', state);
  }
});
```

首次连接期间可读取 `bridge.connected`。连接建立后回调收到 `connected`，断线等待重连时收到 `connecting`，销毁后收到 `stopped`。结束调试时调用 `bridge.destroy()`。

Android USB 调试也可运行 `adb reverse tcp:9527 tcp:9527`，再把地址设为 `ws://127.0.0.1:9527/ws`。

<details>
<summary><strong>UniApp 接入示例</strong></summary>

```js
import { initUniAppLogBridge } from './logbridge-uniapp.js';

const bridge = initUniAppLogBridge({
  uniInstance: uni,
  serverUrl: 'ws://192.168.1.10:9527/ws',
  enabled: process.env.NODE_ENV === 'development',
  registerBuiltins: false
});
```

</details>

<details>
<summary><strong>Vue 3 / WebView 接入示例</strong></summary>

```js
import { createApp } from 'vue';
import { initWebLogBridge, createVueLogBridgePlugin } from './logbridge-web.js';
import App from './App.vue';

const bridge = initWebLogBridge({
  serverUrl: 'ws://192.168.1.10:9527/ws',
  enabled: import.meta.env.DEV,
  registerBuiltins: false
});

const app = createApp(App);
app.use(createVueLogBridgePlugin(bridge));
app.mount('#app');
```

如果宿主注入了 `window.NativeBridge`，通过 `bridge.traceObject(window.NativeBridge, 'NativeBridge')` 返回的代理调用原生方法，即可记录调用过程。

</details>

### 注册一个只读方法

把下面的代码放在任一端的初始化代码之后。控制台选择 `diagnostics.ping` 并执行，即可确认设备能否收到指令。

```js
const unregister = bridge.registerMethod({
  name: 'diagnostics.ping',
  group: '连接诊断',
  description: '返回设备时间和连接状态',
  sampleParams: {},
  handler: () => ({ now: Date.now(), connected: bridge.connected })
});

// 页面卸载时可调用 unregister() 移除此方法。
```

## 接入后端

**通过 HTTP 写入结构化日志**。让后端读取请求头中的 `x-trace-id`，把它作为日志的 `traceId` 上报。下面的命令可单独验证接入，在控制台搜索 `tr-8f3a12` 即可找到这条日志。

```bash
curl -X POST http://127.0.0.1:9527/api/logs/ingest \
  -H 'Content-Type: application/json' \
  -d '{"service":"order-api","level":"info","traceId":"tr-8f3a12","message":"订单创建成功"}'
```

**转发现有终端输出**。在仓库根目录执行以下示例。将管道左侧换成实际服务的启动命令即可持续采集日志。

```bash
printf 'INFO traceId=tr-8f3a12 库存校验通过\n' | node packages/cli/dist/pipe.js --service order-api
```

## 开发指南

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动 Hub、控制台和示例应用，默认端口分别为 9527、5173、5174 |
| `pnpm dev:server` / `pnpm dev:web` / `pnpm dev:demo` | 分别启动单个开发服务 |
| `pnpm build` | 编译工作区，并重新生成三个独立 SDK |
| `pnpm start` | 构建后由 Hub 托管控制台，访问 [localhost:9527](http://localhost:9527) |
| `pnpm typecheck` | 检查工作区 TypeScript 类型 |
| `node --test scripts/logbridge-rn.test.mjs` | 验证旧版 JSC 兼容处理与 WebSocket 状态切换 |

**源码导航**　[协议](packages/protocol/) · [核心客户端](packages/sdk-core/) · [React Native](packages/sdk-rn/) · [UniApp](packages/sdk-uniapp/) · [Web](packages/sdk-web/) · [Hub](packages/server/) · [控制台](packages/web/) · [CLI](packages/cli/) · [示例应用](examples/demo-app/)

<div align="center">

[返回顶部 ↑](#logbridge)

</div>
