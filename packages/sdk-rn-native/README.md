# @logbridge/sdk-rn-native

一个 npm 包同时提供 JS 远程诊断和可选的原生监控。JS 配对及 WebSocket 和原生 HTTP 补报各自配置，导入模块不会自动连接 Hub。

```ts
import { init, createTraceId, readNativeContext } from '@logbridge/sdk-rn-native';

const client = init({
  serverUrl: 'ws://127.0.0.1:9527/ws',
  registerBuiltins: false,
  hookNetwork: false
});
client.log('info', '诊断已开启', { traceId: createTraceId(), payload: readNativeContext() });
```

init 与 initRNLogBridge 使用同一实现。fullNetworkPayload 默认为 false。只有在可信环境中才应启用完整报文。仅使用 JS 的项目仍可单独使用 dist-sdks/logbridge-rn.js。
打包前先在仓库根目录安装 pnpm 工作区依赖。prepack 自动从 sdk-rn、sdk-core 和 protocol 源码生成 CommonJS 和声明文件。
在 LogBridge 根目录用 npm pack ./packages/sdk-rn-native 打包，宿主安装 tgz 后重新编译。
iOS 的 Package.swift 针对 RN 0.89 SPM 自动链接布局。

- Android 在 Application.onCreate 调用 LogBridgeNative.start(context, endpoint, token)，保留返回实例，在宿主既有的异常处理器中调用 exception。传入 thread 表示未捕获的 JVM 异常。SDK 不安装额外的全局处理器。
- iOS 在 AppDelegate 调用 LBMonitor.start(endpoint:token:)，在 RN 加载时调用 selectBundle。支持 captureError 上报 NSError，不含信号采集器。
- JS 导出 readNativeContext、recordStage 和 setNativePaused。暂停只影响本次进程，保留已排队的文件，已发出的请求可能完成。
- Hub 配置 LOGBRIDGE_NATIVE_DIR 和 LOGBRIDGE_NATIVE_TOKEN 后接收 POST /api/native/events。每个实例使用独立目录与写入令牌，响应 ack 等于 eventId 才删除文件。写入令牌为 16–128 位字母、数字、下划线或短横线。客户端仅允许 HTTPS 和本机调试 HTTP。服务端目录须位于静态站点之外，自行配置容量、保留周期和访问控制。
- JVM 队列测试可用 kotlinc android/src/main/java/com/logbridge/nativekit/EventQueue.kt test/EventQueueTest.kt -include-runtime -d /tmp/logbridge-queue.jar 后执行 java -jar /tmp/logbridge-queue.jar。
