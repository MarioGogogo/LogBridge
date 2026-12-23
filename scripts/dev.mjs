import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const children = [];
// 传入 --tunnel 时顺带拉起 Cloudflare Tunnel，把本地 Hub 暴露到固定域名
const tunnelName = process.argv.includes('--tunnel') ? 'logbridge' : null;

function spawnPnpm(args, stdio) {
  // Windows cannot spawn npm's pnpm.cmd shim directly.
  const cli = process.env.npm_execpath;
  if (cli && /[\\/]pnpm\.c?js$/i.test(cli)) {
    return spawn(process.execPath, [cli, ...args], { cwd: rootDir, stdio });
  }
  return spawn('pnpm', args, {
    cwd: rootDir,
    stdio,
    shell: process.platform === 'win32'
  });
}

function start(name, proc) {
  children.push(proc);

  const prefix = `[${name}] `;
  proc.stdout.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim()) process.stdout.write(`${prefix}${line}\n`);
    }
  });
  proc.stderr.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim()) process.stderr.write(`${prefix}${line}\n`);
    }
  });
  proc.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`${prefix}进程异常退出，退出码: ${code}`);
    }
  });
  return proc;
}

function run(name, args) {
  return start(name, spawnPnpm(args, ['ignore', 'pipe', 'pipe']));
}

function runTunnel(name) {
  const proc = spawn('cloudflared', ['tunnel', 'run', name], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.on('error', (err) => {
    if (err.code === 'ENOENT') {
      console.error('未找到 cloudflared 命令，公网隧道未启动，请先安装 cloudflared。');
      return;
    }
    console.error(`[Tunnel] 启动失败: ${err.message}`);
  });
  return start('Tunnel', proc);
}

async function waitForServer(url, retries = 40) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function shutdown() {
  for (const proc of children) {
    if (!proc.killed) proc.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function main() {
  // Ensure workspace packages are built so SDK & server resolve dist/
  if (!fs.existsSync(path.join(rootDir, 'packages/sdk-web/dist/index.js'))) {
    console.log('检测到首次运行，正在编译基础 SDK 包...');
    const build = spawnPnpm(['-r', 'build'], 'inherit');
    const exitCode = await new Promise((resolve) => build.on('exit', resolve));
    if (exitCode !== 0) {
      console.error('编译失败，请先执行 pnpm install && pnpm build');
      process.exit(1);
    }
  }

  const total = tunnelName ? 4 : 3;

  console.log(`1/${total} 正在启动本地 Hub 服务 (端口 9527)...`);
  run('Hub:9527', ['--filter', '@logbridge/server', 'dev']);

  const ok = await waitForServer('http://127.0.0.1:9527/api/health');
  if (!ok) {
    console.error('Hub 服务启动超时，请检查 9527 端口是否被占用。');
    shutdown();
    return;
  }

  console.log(`2/${total} 正在启动 PC 企业监控后台 (端口 5173)...`);
  run('Web:5173', ['--filter', '@logbridge/web', 'dev']);

  console.log(`3/${total} 正在启动移动端 WebView 模拟 Demo (端口 5174)...`);
  run('Demo:5174', ['--filter', '@logbridge/demo-app', 'dev']);

  if (tunnelName) {
    console.log(`4/${total} 正在启动 Cloudflare Tunnel (${tunnelName})...`);
    runTunnel(tunnelName);
  }

  console.log('\n======================================================');
  console.log('  LogBridge 开发环境已全部启动！');
  console.log('  PC 监控后台   : http://localhost:5173');
  console.log('  模拟手机 Demo : http://localhost:5174');
  console.log('  Hub API / WS  : http://localhost:9527  |  ws://localhost:9527/ws');
  if (tunnelName) {
    console.log(`  公网隧道      : cloudflared tunnel run ${tunnelName}`);
  }
  console.log('  按 Ctrl + C 停止全部服务');
  console.log('======================================================\n');
}

void main();
