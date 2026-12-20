import { randomBytes, randomInt } from 'node:crypto';
import { WebSocket } from 'ws';
import type { HubToClientMessage, HubToDashboardMessage } from '@logbridge/protocol';

const TTL = 120;
type Pending = { expires: number; accept: (owner: string) => boolean; cancel: () => void };
type Result = Extract<HubToDashboardMessage, { type: 'pair:result' }>['payload'];

export class Pairing {
  private waiting = new Map<string, Pending & { id: string }>();
  private sessions = new Map<string, { owner: string; token: string }>();
  private grants = new Map<string, { id: string; expires: number; seen: Set<string> }>();
  private nativeTokens = new Map<string, string>();

  issueNative(id: string) {
    let token = this.nativeTokens.get(id);
    if (!token) {
      token = 'np_' + randomBytes(32).toString('hex');
      this.nativeTokens.set(id, token);
      this.grants.set(token, { id, expires: Date.now() + 1800000, seen: new Set() });
      setTimeout(() => this.revokeNative(id), 1800000).unref();
    }
    const grant = this.grants.get(token);
    return grant && { token, ttlMs: grant.expires - Date.now() };
  }

  native(token: string) {
    const grant = this.grants.get(token);
    return grant && Date.now() < grant.expires ? grant : undefined;
  }

  private revokeNative(id: string) {
    const token = this.nativeTokens.get(id);
    if (token) this.grants.delete(token);
    this.nativeTokens.delete(id);
  }

  private failures = new Map<string, number[]>();

  visible(id: string, owner?: string) {
    const session = this.sessions.get(id);
    return !session || session.owner === owner;
  }

  ownedIds(owner: string) {
    return [...this.sessions].filter(([, session]) => session.owner === owner).map(([id]) => id);
  }

  revoke(id: string, allowReplay = false) {
    if (!allowReplay) this.revokeNative(id);
    // Keep ownership of historical data even after the reconnect token is revoked.
    const session = this.sessions.get(id);
    if (session) session.token = '';
  }

  resume(id: string, token?: string) {
    const session = this.sessions.get(id);
    return session && session.token === token ? session.token : undefined;
  }

  offer(ws: WebSocket, id: string, activate: (token: string) => void) {
    if (this.waiting.size >= 1000) return ws.close(4000, 'Busy');
    let code: string;
    do {
      code = String(randomInt(10000)).padStart(4, '0');
    } while (this.waiting.has(code));

    const cancel = () => {
      clearTimeout(timer);
      ws.off('close', cancel);
      this.waiting.delete(code);
    };
    const timer = setTimeout(() => {
      cancel();
      ws.close(4000, 'Expired');
    }, TTL * 1000);
    ws.once('close', cancel);
    this.waiting.set(code, {
      id, cancel, expires: Date.now() + TTL * 1000,
      accept: (owner) => {
        if (ws.readyState !== WebSocket.OPEN || this.sessions.has(id)) return false;
        const token = randomBytes(32).toString('hex');
        this.sessions.set(id, { owner, token });
        activate(token);
        return true;
      }
    });
    ws.send(JSON.stringify({ type: 'pair:code', payload: { code, ttl: TTL } } satisfies HubToClientMessage));
  }

  claim(code: string, owner: string, address: string): Result {
    const now = Date.now();
    const failures = this.failures.get(address) ?? [];
    if (failures.length >= 5) return { error: '尝试次数过多，请稍后再试。' };
    const pending = typeof code === 'string' && this.waiting.get(code);
    if (pending && pending.expires > now) {
      pending.cancel();
      if (pending.accept(owner)) return { clientId: pending.id };
    }
    failures.push(now);
    this.failures.set(address, failures);
    setTimeout(() => {
      failures.shift();
      if (!failures.length) this.failures.delete(address);
    }, 60000).unref();
    return { error: '配对码无效或已过期，请核对后重试。' };
  }
}
