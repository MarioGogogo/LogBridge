package com.logbridge.nativekit

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class LogBridgePackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == NativeLogBridgeSpec.NAME) LogBridgeModule(reactContext) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    val name = NativeLogBridgeSpec.NAME
    mapOf(name to ReactModuleInfo(name, LogBridgeModule::class.java.name, false, false, false, true))
  }
}

private class LogBridgeModule(context: ReactApplicationContext) : NativeLogBridgeSpec(context) {
  override fun getApiVersion() = 1.0
  override fun getContextJson() = LogBridgeNative.current?.contextJson() ?: "null"
  override fun setPaused(paused: Boolean) {
    LogBridgeNative.current?.pause(paused)
  }

  override fun recordStage(stage: String) {
    if (stage in setOf("JS_ENTRY_START", "JS_FATAL", "JS_READY")) {
      runCatching { LogBridgeNative.current?.event(stage) }
    }
  }
}
