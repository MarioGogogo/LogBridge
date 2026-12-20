import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  getApiVersion(): number;
  getContextJson(): string;
  setPaused(paused: boolean): void;
  recordStage(stage: string): void;
}

export default TurboModuleRegistry.get<Spec>('LogBridgeNative');
