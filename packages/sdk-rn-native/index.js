const { TurboModuleRegistry } = require('react-native');

function lookup() {
  try {
    const native = TurboModuleRegistry.get('LogBridgeNative');
    return native?.getApiVersion() === 1 ? native : null;
  } catch {
    return null;
  }
}

exports.readNativeContext = () => {
  try {
    const context = JSON.parse(lookup()?.getContextJson() || 'null');
    return typeof context?.sessionId === 'string' ? context : null;
  } catch {
    return null;
  }
};

exports.setNativePaused = paused => {
  try {
    lookup()?.setPaused(paused);
  } catch {
    // Optional on old binaries.
  }
};

exports.recordStage = stage => {
  try {
    lookup()?.recordStage(stage);
  } catch {
    // Native monitoring is optional, including on older OTA hosts.
  }
};

// Keep a single JS client and hook registry for all imports.
Object.assign(exports, require('./dist/sdk-rn/src/index.js'));
exports.init = exports.initRNLogBridge;
