// vendored from dist-sdks/logbridge-web.js（零依赖交付物），类型沿用 workspace 包声明。
export function initWebLogBridge(options: import('@logbridge/sdk-web').WebLogBridgeOptions): import('@logbridge/sdk-web').LogBridgeClient;
export function createVueLogBridgePlugin(client: import('@logbridge/sdk-web').LogBridgeClient): {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  install(app: any): void;
};
export function createTraceId(): string;
