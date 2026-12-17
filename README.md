# LogBridge — 跨端本地开发日志监控与 App 远程方法调用系统

面向 **UniApp / React Native / Vue 嵌套原生 WebView** 混合开发的本地联调神器：
- **亮色中国企业级后台管理界面**（Ant Design Pro / Element Plus 风格）：左侧导航与设备列表 + 顶部 KPI 指标卡 + 多条件筛选表格 + 详情/cURL + 全链路 `TraceId` 追踪
- **前后端日志统一监控**：支持 App 端 `Console / 网络请求 / JSBridge / 异常堆栈`，并支持通过 **HTTP 接口**或 **CLI 管道**零侵入接入本地后端服务日志
- **App 端远程方法调用（RPC）**：在 App 中注册业务方法或使用内置调试方法，直接在 PC 控制台传参调用、实时查看返回值与耗时、支持历史一键重放

---

## 目录结构

```text
New_logs/
├── packages/
│   ├── protocol/      # 共享通信协议与 TypeScript 类型
│   ├── sdk-core/      # 零依赖核心（WS 客户端、断线重连、离线队列、安全序列化、RPC 引擎、Bridge 代理追踪）
│   ├── sdk-web/       # Vue / 原生 WebView 适配器（fetch/XHR/Vue 插件/内置存储与页面方法）
│   ├── sdk-uniapp/    # UniApp 适配器（uni.connectSocket / uni.addInterceptor / 路由栈与缓存方法）
│   ├── sdk-rn/        # React Native 适配器（ErrorUtils / fetch / AsyncStorage 插件）
│   ├── server/        # 本地 Hub 服务（WS 网关 + REST API + 后端日志接入 + 托管前端控制台）
│   ├── cli/           # 后端日志管道工具（logbridge-pipe）
│   └── web/           # 亮色企业级 PC 监控后台（Vue 3 + Vite + Tailwind CSS）
└── examples/
    └── demo-app/      # 可直接运行的 Vue WebView 模拟客户端 Demo
```

---

## 快速启动与体验

### 方式一：一键全量启动（最推荐）
```bash
# 在项目根目录 /Users/lovewcc/Documents/Me/New_logs 执行：
pnpm dev
```
会自动按顺序拉起：
1. **Hub 服务端**：`http://localhost:9527`（WS: `ws://localhost:9527/ws`）
2. **PC 企业监控后台**：`http://localhost:5173`
3. **模拟移动端 WebView Demo**：`http://localhost:5174`

### 方式二：单服务托管模式（最轻量）
```bash
pnpm start
# 直接访问 http://localhost:9527 即可看到已构建的 PC 监控后台
```

### 方式三：分终端手动按顺序启动
```bash
# 第 1 步（必须先启动）：本地 Hub 服务（9527）
pnpm dev:server

# 第 2 步：PC 监控后台（5173，依赖 9527）
pnpm dev:web

# 第 3 步（可选，用于本地体验）：Vue WebView 模拟客户端 Demo（5174）
pnpm dev:demo
```

---

## 各端接入示例

### 1. Vue + 原生 WebView 接入（`@logbridge/sdk-web`）
```ts
import { createApp } from 'vue'
import { initWebLogBridge, createVueLogBridgePlugin } from '@logbridge/sdk-web'
import App from './App.vue'

const logbridge = initWebLogBridge({
  serverUrl: 'ws://192.168.1.10:9527/ws', // 改为本机局域网 IP
  deviceName: 'iPhone WebView',
  appName: '我的混合App',
  enabled: import.meta.env.DEV // 生产环境自动关闭
})

// 注册供 PC 控制台远程调用的 App 方法
logbridge.registerMethod({
  name: 'user.resetToken',
  group: '业务方法',
  description: '重置登录态 Token',
  sampleParams: { token: 'dev_token_123' },
  handler: ({ token }) => {
    localStorage.setItem('token', token)
    return { ok: true, token }
  }
})

// 代理追踪原生 JSBridge 调用
const tracedBridge = logbridge.traceObject(window.NativeBridge, 'NativeBridge')

const app = createApp(App)
app.use(createVueLogBridgePlugin(logbridge))
app.mount('#app')
```

### 2. UniApp 接入（`@logbridge/sdk-uniapp`）
```ts
import { initUniAppLogBridge } from '@logbridge/sdk-uniapp'

export const logbridge = initUniAppLogBridge({
  serverUrl: 'ws://192.168.1.10:9527/ws',
  appName: 'UniApp商城',
  enabled: process.env.NODE_ENV !== 'production'
})

// 内置已自动注册：uni.getSystemInfo / uni.getStorageAll / uni.setStorage / uni.clearStorage / uni.getPages / uni.navigateTo
```

### 3. React Native 接入（`@logbridge/sdk-rn`）
```ts
import AsyncStorage from '@react-native-async-storage/async-storage'
import { initRNLogBridge } from '@logbridge/sdk-rn'

export const logbridge = initRNLogBridge({
  serverUrl: 'ws://192.168.1.10:9527/ws', // Android USB 调试可用 adb reverse tcp:9527 tcp:9527 + ws://127.0.0.1:9527/ws
  deviceName: 'iOS Simulator RN',
  appName: 'RN客户端',
  enabled: __DEV__,
  asyncStorage: AsyncStorage
})
```

### 4. 本地后端服务日志接入（零代码侵入）

**方式 A：CLI 管道转发（支持 Node / Java / Go / Python 任意终端输出）**
```bash
npm run dev | node packages/cli/dist/pipe.js --service order-api-server
```

**方式 B：HTTP 接口推送**
```bash
curl -X POST http://127.0.0.1:9527/api/logs/ingest \
  -H 'Content-Type: application/json' \
  -d '{"service":"order-api","level":"info","traceId":"tr-8f3a12","message":"订单创建成功"}'
```
