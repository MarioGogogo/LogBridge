#!/usr/bin/env node
import readline from 'node:readline';

function parseArgs(argv: string[]) {
  let service = 'backend-api';
  let serverUrl = process.env.LOGBRIDGE_URL || 'http://127.0.0.1:9527';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--service' || arg === '-s') && argv[i + 1]) {
      service = argv[++i];
    } else if ((arg === '--url' || arg === '-u') && argv[i + 1]) {
      serverUrl = argv[++i];
    }
  }
  return { service, serverUrl: serverUrl.replace(/\/$/, '') };
}

function detectLevel(line: string): 'debug' | 'info' | 'warn' | 'error' {
  if (/\b(ERROR|FATAL|EXCEPTION|ERR)\b/i.test(line)) return 'error';
  if (/\b(WARN|WARNING)\b/i.test(line)) return 'warn';
  if (/\b(DEBUG|TRACE)\b/i.test(line)) return 'debug';
  return 'info';
}

function extractTraceId(line: string): string | undefined {
  const m = line.match(/\b(tr-[a-f0-9]{6,16})\b/i) || line.match(/traceId[=:]\s*([a-zA-Z0-9_-]+)/i);
  return m ? m[1] : undefined;
}

const { service, serverUrl } = parseArgs(process.argv.slice(2));
const buffer: Array<Record<string, unknown>> = [];

async function flush() {
  if (buffer.length === 0) return;
  const entries = buffer.splice(0, 50);
  try {
    await fetch(`${serverUrl}/api/logs/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries })
    });
  } catch {
    // silently ignore if Hub server is temporarily offline
  }
}

const timer = setInterval(() => {
  void flush();
}, 200);

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

rl.on('line', (line) => {
  // Always echo original backend output to terminal transparently
  process.stdout.write(`${line}\n`);
  const trimmed = line.trim();
  if (!trimmed) return;

  let entry: Record<string, unknown> = {
    service,
    ts: Date.now(),
    level: detectLevel(trimmed),
    message: trimmed,
    traceId: extractTraceId(trimmed)
  };

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      entry = {
        service: parsed.service || service,
        ts: parsed.ts || parsed.time || Date.now(),
        level: parsed.level || detectLevel(trimmed),
        message: parsed.msg || parsed.message || trimmed,
        traceId: parsed.traceId || parsed.trace_id || extractTraceId(trimmed),
        payload: parsed
      };
    } catch {
      // treat as plain line
    }
  }

  buffer.push(entry);
  if (buffer.length >= 20) {
    void flush();
  }
});

rl.on('close', async () => {
  clearInterval(timer);
  await flush();
});
