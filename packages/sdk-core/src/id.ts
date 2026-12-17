export function createId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}-${ts}-${rand}`;
}

export function createTraceId(): string {
  const rand = Math.random().toString(16).slice(2, 10);
  return `tr-${rand}`;
}
