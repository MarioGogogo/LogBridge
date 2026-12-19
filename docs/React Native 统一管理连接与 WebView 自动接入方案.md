# LogBridge React Native 统一管理连接与 WebView 自动接入方案

> 设计草案 · 2026-12-18 · 面向 RN 宿主、H5、SDK 和监控台开发者

**一次配对，查看整个 App 的日志。** React Native（下文简称 RN）负责连接 Hub。用户进入已接入的可信 WebView 时，网页日志随 RN 连接上报。切换页面无需再次输入配对码，在 RN 结束诊断即可停止所有页面的采集。

## 1. 用户如何操作

1. 在 RN 的调试入口点击「远程诊断」，App 显示四位配对码。
2. 在监控台点击「添加设备」，输入配对码。监控台显示一台 RN 设备。
3. 在 App 内从商城首页进入订单详情。监控台在同一设备下显示两个页面的日志来源，H5 全程无需操作。
4. 选择设备查看完整时间线，或选择某个页面排查它的请求、异常和 JSBridge 调用。
5. 在 RN 点击「断开连接」。所有已打开页面停止采集，之后打开的页面也保持关闭，直到用户再次开启诊断。

| 运行环境 | 谁连接 Hub | 如何开启诊断 |
| --- | --- | --- |
| 独立浏览器中的 Vue H5 | Web SDK | 保留[现有四位码配对和手动连接](../README.md#四位码配对) |
| RN 主应用 | RN SDK | 宿主显示配对码，监控台确认一次 |
| RN 内一个或多个可信 WebView | 复用 RN 连接 | 宿主完成配对后自动启用 |
| 第三方、支付或其他未授权页面 | 不接入 | 默认禁止注入和转发 |

## 2. 当前能力与改造范围

[RN SDK](../packages/sdk-rn/src/index.ts) 已继承 [sdk-core](../packages/sdk-core/src/client.ts) 的 `onPairingCode(code, ttl)`、连接状态回调和重连逻辑。[Vue 模拟客户端](../examples/demo-app/src/diagnostics.ts) 已有独立配对界面。RN 与 WebView 仍运行在各自的 JavaScript 环境中，RN 的 Console 钩子无法直接捕获网页日志。

本文提出的 **RN 配对界面、WebView 适配器、页面采集器和监控台设备树尚未实现**。首版建议通过现有 `react-native-webview` 公共接口接入，保留独立 JS 文件的交付方式，无需修改或维护该依赖的原生源码。

## 3. 一条连接如何承载多个页面

```mermaid
flowchart LR
  subgraph App["React Native 宿主"]
    A["RN 日志"] --> SDK["RN SDK"]
    B["WebView · 商城首页"] -->|postMessage| Adapter["公共 WebView 适配器"]
    C["WebView · 订单详情"] -->|postMessage| Adapter
    Adapter -->|校验、脱敏、标注来源| SDK
    SDK -.->|诊断状态| Adapter
  end
  SDK <-->|一条 WebSocket| Hub["LogBridge Hub"]
  Hub <--> Dashboard["监控台"]
```

RN 在应用级维护一个 SDK 实例。页面只向宿主发送采集事件，无需知道 Hub 地址、配对码或会话凭证。所有页面沿用 RN 的 `clientId` 和已有配对权限，Hub 仍按一台设备统计在线数。

| 时机 | 宿主与页面的行为 |
| --- | --- |
| 配对完成时已有页面打开 | 宿主遍历已挂载的可信 WebView，通过 `injectJavaScript()` 安装或启用采集器，无需用户刷新 |
| 配对后打开新页面 | 在可信文档中尽早安装采集器，加载完成后检查是否就绪，重复注入只保留一份钩子 |
| 刷新、重定向或跨文档跳转 | 先停用旧页面通道，重新检查目标地址，给新文档分配新的页面 ID，丢弃迟到的旧消息 |
| Vue 单页应用切换路由 | 保留文档 ID，更新路由信息，历史日志保留事件发生时的路由 |
| 关闭一个 WebView | 注销对应引用和监听器，保留该页面历史日志，不影响其他页面 |
| RN 短暂断网 | 由 RN SDK 统一重连。首版建议断网期间暂停网页转发，恢复后重新同步诊断状态 |
| 主动结束诊断 | RN 立即停止接收采集消息，通知各页面移除钩子、清空待发队列，销毁 SDK 实例 |

## 4. 业务项目如何接入

优先在公共 `BaseWebView` 中适配一次。直接使用原始 `WebView` 且未经过适配器的页面不会自动接入。若项目有多个 WebView 封装入口，需要分别接入。

下面是**拟议接口示意**。`withLogBridge` 尚未导出，`bridge` 表示由 RN 应用层持有的 SDK 实例。

```tsx
<WebView
  {...withLogBridge(bridge, {
    source: { uri: url },
    onMessage: handleBusinessMessage,
    injectedJavaScript: businessScript,
  }, {
    allowedOrigins: ['https://mall.example.com'],
  })}
/>
```

适配器应合并已有脚本、事件回调和组件引用，保留业务侧的导航判断与返回值。按 [react-native-webview API](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md) 分工如下。

| 接口 | 用途 |
| --- | --- |
| `injectedJavaScriptBeforeContentLoaded` | 在允许的页面尽早安装采集器，捕获初始化阶段的事件 |
| `injectedJavaScript`、`injectJavaScript()` | 加载后检查并补装采集器，动态开启和停止诊断 |
| `window.ReactNativeWebView.postMessage()`、`onMessage` | 网页发送序列化事件，RN 识别诊断消息，其余消息原样交给业务回调 |
| `onNavigationStateChange` | 更新网页标题和地址，辅助识别文档切换 |
| `onError`、`onHttpError` | 记录 WebView 报告的加载错误和 HTTP 错误 |

**已有 Web SDK 的页面**应通过宿主与页面的显式握手确定转发模式，避免同时开启独立 WebSocket 和两套采集钩子。宿主关闭诊断时，内嵌页面保持静默。仅凭存在 `window.ReactNativeWebView` 无法判断宿主是否接入了 LogBridge。

## 5. 日志来源与监控台展示

建议在 [共享协议](../packages/protocol/src/index.ts) 的 `LogEntry` 上新增可选的 `webview` 字段。保留 `platform: 'rn'` 和宿主 `clientId`，以便已有监控台继续按 RN 设备展示。下面只列出与来源追踪相关的字段。

```json
{
  "clientId": "rn-device-01",
  "platform": "rn",
  "category": "network",
  "message": "GET /api/orders 200",
  "traceId": "tr-order-42",
  "webview": {
    "viewId": "view-2",
    "pageId": "page-7",
    "title": "订单详情",
    "path": "/orders/detail"
  }
}
```

宿主为组件实例分配 `viewId`，为每次文档加载分配 `pageId`。即使两个页面标题和地址相同，也能单独筛选。通过独立的页面生命周期事件同步打开、更新和关闭状态，让没有产生日志的页面也能出现在设备树中。

```text
App 客户端 (1)
└─ iPhone 16 Pro · 电商 App
   ├─ RN 主应用
   ├─ WebView · 商城首页
   └─ WebView · 订单详情
```

选择父设备显示 RN 与所有子页面的日志，选择「RN 主应用」仅显示宿主日志。选择页面按 `clientId + viewId + pageId` 过滤。跨端追踪时，切回「全部设备与后端」并搜索同一 `TraceId`。

## 6. 采集边界与安全

- **首版采集**包括 Console、运行时异常、未处理的 Promise 拒绝、Fetch、XHR 和已适配的业务 JSBridge 调用。Vue 组件级错误可由页面主动接入 Vue 插件补充。
- **限制注入范围**。只允许明确授权的 HTTPS 来源和业务路径。跳转到未知来源、登录或支付页面时停止采集。无法在注入前确认页面可信时，跳过早期注入。
- **区分业务消息**。使用独立的消息类型和版本号。宿主校验来源、当前文档、字段、大小和频率。网页不得指定设备身份、配对凭证或 RPC 目标。普通业务消息继续原样传递。
- **保护数据**。默认不采集 Cookie、授权头、请求正文、响应正文和 URL 查询参数。对日志内容脱敏、限制长度并按批次上报，避免采集器记录自己的转发消息。
- **限制远程调用**。首版只保留 RN 已注册的方法。若后续支持网页 RPC，应按页面和方法授权，页面切换后取消未完成调用，默认禁止执行任意脚本。

Android 上的早期脚本注入存在[官方说明的时序限制](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md#injectedjavascriptbeforecontentloaded)。加载后补装可以恢复后续采集，无法追回已发生的异常。若需要更早的启动日志、底层资源请求或渲染进程诊断，再评估可选原生模块，参见[原生层监控与闪退分析扩展方案](原生层监控与闪退分析扩展方案.md)。

## 7. 实施顺序与验收

1. **验证单连接**。在 `sdk-rn` 实现适配器和采集器，在 `sdk-core` 与 `protocol` 增加可选来源字段。先验证 RN 和两个 WebView 共用一条客户端连接。
2. **完善展示**。Hub 按已有配对权限转发页面状态和日志，监控台增加设备树、来源标识和筛选。确认旧版直连客户端仍能工作。
3. **双端回归**。在 Android、iOS 上分别执行以下场景，并记录早期脚本注入的实际覆盖范围。

| 验收场景 | 通过条件 |
| --- | --- |
| 先打开 H5 再配对，或先配对再打开 H5 | 两种顺序均只输入一次配对码，已有页面无需刷新 |
| 同时打开两个同名页面，刷新其中一个 | 仍只统计一台设备，来源可区分，每条日志只出现一次 |
| 已有业务脚本和 `onMessage` | 原脚本执行一次，业务消息无丢失、无重复 |
| 跳转到未授权地址或关闭诊断 | 不再转发该页面的新日志，旧页面迟到的消息被丢弃 |
| 断网后恢复，另开未配对的监控台 | 原会话恢复采集，未配对会话看不到该设备的页面和日志 |
| 在独立浏览器打开同一 H5 | 仍可单独配对，不依赖 RN 宿主 |
