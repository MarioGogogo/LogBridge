export function readNativeContext(): { sessionId: string; bundleRunId?: string } | null;
export function setNativePaused(paused: boolean): void;
export function recordStage(stage: 'JS_ENTRY_START' | 'JS_FATAL' | 'JS_READY'): void;

export * from './dist/sdk-rn/src/index.js';
export { initRNLogBridge as init } from './dist/sdk-rn/src/index.js';
