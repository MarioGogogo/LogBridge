import { randomUUID } from 'node:crypto';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxBytes = 65536;
const names = new Set([
  'NATIVE_PAIRED', 'APP_START', 'HOST_START', 'BUNDLE_SELECTED', 'JS_ENTRY_START', 'JS_FATAL', 'JS_READY',
  'NATIVE_TEST', 'REACT_CONTENT_APPEARED', 'BUNDLE_READY', 'BUNDLE_ROLLBACK', 'NATIVE_EXCEPTION', 'JVM_UNCAUGHT'
]);

export function isNativeEvent(value: unknown): value is Omit<import('@logbridge/protocol').NativeReport, 'receivedAt'> {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  if (event.schemaVersion !== 1 || event.platform !== 'rn' ||
      (event.os !== 'android' && event.os !== 'ios') || !Number.isSafeInteger(event.ts) ||
      typeof event.name !== 'string' || !names.has(event.name) ||
      typeof event.eventId !== 'string' || !uuid.test(event.eventId) ||
      typeof event.sessionId !== 'string' || !uuid.test(event.sessionId)) return false;
  for (const part of [event.details, event.bundle, event.app]) {
    if (part != null && (typeof part !== 'object' || Array.isArray(part) ||
        Object.values(part).some(v => v != null && typeof v === 'object'))) return false;
  }
  return true;
}

// Dedicated write-only endpoint. Never forward unpaired reports to dashboard clients.
export async function receiveNative(req: IncomingMessage, directory: string | undefined, token: string | undefined): Promise<{ status: number; ack?: string }> {
  if (!directory || !token || !/^[a-zA-Z0-9_-]{16,128}$/.test(token)) return { status: 503 };
  if (req.headers.authorization !== 'Bearer ' + token) return { status: 401 };
  const parsed = await readNative(req);
  if (!parsed.event) return { status: parsed.status };
  const event = parsed.event;
  return saveNative(directory, event);
}

export async function readNative(req: IncomingMessage) {
  if (Number(req.headers['content-length']) > maxBytes) return { status: 413 };
  const chunks: Buffer[] = [];
  let size = 0;
  let event;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) return { status: 413 };
      chunks.push(chunk);
    }
    event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { status: 400 };
  }
  if (!isNativeEvent(event)) return { status: 400 };

  return { status: 200, event };
}

async function saveNative(directory: string, event: Omit<import('@logbridge/protocol').NativeReport, 'receivedAt'>) {
  const target = path.join(directory, event.eventId + '.json');
  const temp = path.join(directory, randomUUID() + '.tmp');
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(temp, JSON.stringify(event), { flag: 'wx', mode: 0o600, flush: true });
    // Publish complete files atomically. Retried requests cannot overwrite a prior report.
    try {
      await link(temp, target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    return { status: 200, ack: event.eventId };
  } catch {
    return { status: 503 };
  } finally {
    await unlink(temp).catch(() => {});
  }
}
