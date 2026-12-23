# LogBridge 开发指南

项目使用 Node.js 20+、pnpm workspace 和 TypeScript。命令从仓库根目录执行。

- 用 `pnpm install --frozen-lockfile` 安装锁定版本。主动调整依赖时同步更新 `pnpm-lock.yaml`。
- `pnpm dev` 启动 Hub、Web 控制台和 `examples/demo-app` 示例。单独调试可用 `pnpm dev:server`、`pnpm dev:web` 或 `pnpm dev:demo`。需要公网访问时用 `pnpm dev:tunnel`，它会额外启动名为 `logbridge` 的 Cloudflare Tunnel，依赖本机已安装 `cloudflared` 并创建同名隧道。
- `packages/protocol` 定义共享消息类型。修改协议时同步检查 `server`、`web` 和各 SDK 的收发逻辑。
- 通用 SDK 逻辑放在 `packages/sdk-core`，平台适配放在 `sdk-rn`、`sdk-uniapp` 和 `sdk-web`。命令行入口在 `packages/cli`。
- 遵循 `tsconfig.base.json` 的严格类型检查。沿用相邻代码的两空格缩进、单引号和分号，类型导入使用 `import type`，服务端相对导入保留 `.js` 后缀。
- 首次安装后，先运行 `pnpm --filter '@logbridge/protocol' --filter '@logbridge/sdk-*' build` 生成内部包的类型声明，再做类型检查。
- 修改后运行 `pnpm typecheck`。需要验证构建和 SDK 打包时运行 `pnpm build`，由脚本生成 `dist-sdks`，避免手改产物。
