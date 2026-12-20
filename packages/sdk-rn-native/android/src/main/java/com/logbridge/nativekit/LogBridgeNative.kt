package com.logbridge.nativekit

import android.content.Context
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import org.json.JSONObject

class LogBridgeNative private constructor(context: Context, endpoint: URL, token: String, private val until: Long = Long.MAX_VALUE, replay: Boolean = false) {
  companion object {
    @Volatile private var base: LogBridgeNative? = null
    @Volatile private var paired: LogBridgeNative? = null
    private var credential: String? = null
    val current: LogBridgeNative?
      get() = paired?.takeIf { System.currentTimeMillis() < it.until } ?: base

    // Only drain the previous process's queue. Never enable a new session without a pairing.
    @Synchronized fun replayPending(context: Context) {
      val saved = GrantStore.read(context) ?: return
      val until = saved.getLong("until")
      if (until <= System.currentTimeMillis()) {
        GrantStore.clear(context)
        return
      }
      val uploader = LogBridgeNative(context, URL(saved.getString("url")), saved.getString("token"), until, true)
      uploader.expire { uploader.stop() }
    }

    @Synchronized fun pair(context: Context, url: String, token: String, ttlMs: Long) {
      require(token.matches(Regex("np_[a-f0-9]{64}")) && ttlMs in 1..1800000L)
      val endpoint = URL(url)
      require(endpoint.userInfo == null && endpoint.path == "/api/native/paired" &&
        (endpoint.protocol == "https" || (endpoint.protocol == "http" &&
          endpoint.host in listOf("localhost", "127.0.0.1", "10.0.2.2"))))
      if (credential == token && paired != null) return
      val until = System.currentTimeMillis() + ttlMs
      val app = context.applicationContext
      val sdk = LogBridgeNative(app, endpoint, token, until)
      sdk.run = base?.run
      paired?.stop()
      paired = sdk
      credential = token
      runCatching { GrantStore.write(app, JSONObject().put("url", url).put("token", token).put("until", until)) }
      sdk.expire { synchronized(this) { if (paired === sdk) unpair(app) } }
      sdk.event("NATIVE_PAIRED")
    }

    @Synchronized fun unpair(context: Context) {
      if (paired == null) return
      paired?.stop()
      paired = null
      credential = null
      GrantStore.clear(context)
    }

    @Synchronized
    fun start(context: Context, url: String, token: String): LogBridgeNative {
      val endpoint = URL(url)
      require(endpoint.protocol == "https" ||
        (endpoint.protocol == "http" && endpoint.host in listOf("localhost", "127.0.0.1", "10.0.2.2")))
      require(token.matches(Regex("[a-zA-Z0-9_-]{16,128}")))
      return base ?: LogBridgeNative(context.applicationContext, endpoint, token).also {
        it.event("APP_START")
        base = it
      }
    }
  }

  private val session = UUID.randomUUID().toString()
  private val app = context.packageManager.getPackageInfo(context.packageName, 0)
  private val scope = MessageDigest.getInstance("SHA-256").digest("$endpoint|$token".toByteArray())
    .joinToString("") { "%02x".format(it) }
  private val queue = EventQueue(File(context.noBackupFilesDir, "logbridge/$scope")) { id, json ->
    if (System.currentTimeMillis() >= until) return@EventQueue true
    val body = if (replay) JSONObject(json).put("replay", true).toString() else json
    val conn = endpoint.openConnection() as HttpURLConnection
    try {
      conn.instanceFollowRedirects = false
      conn.connectTimeout = 5000
      conn.readTimeout = 5000
      conn.requestMethod = "POST"
      conn.doOutput = true
      conn.setRequestProperty("Authorization", "Bearer $token")
      conn.setRequestProperty("Content-Type", "application/json")
      conn.outputStream.use { it.write(body.toByteArray()) }
      conn.responseCode == 200 && conn.inputStream.bufferedReader().use {
        JSONObject(it.readText()).optString("ack") == id
      }
    } finally {
      conn.disconnect()
    }
  }

  private fun expire(action: () -> Unit) {
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ action() }, (until - System.currentTimeMillis()).coerceAtLeast(1))
  }

  private fun stop() {
    queue.paused = true
    Thread({ queue.close() }, "LogBridge-close").start()
  }

  private data class Run(val id: String, val source: String, val version: String)
  @Volatile private var run: Run? = null

  fun pause(paused: Boolean) {
    queue.paused = paused
  }

  fun contextJson(): String = if (queue.paused) "null" else JSONObject().put("sessionId", session).put("bundleRunId", run?.id).toString()

  fun selected(source: String, version: String) {
    run = Run(UUID.randomUUID().toString(), source, version.take(100))
    event("BUNDLE_SELECTED")
  }

  fun event(name: String, details: JSONObject? = null, fatal: Boolean = false) {
    if (queue.paused) return
    val snapshot = run
    val id = UUID.randomUUID().toString()
    val data = JSONObject()
      .put("schemaVersion", 1).put("platform", "rn").put("os", "android")
      .put("sessionId", session).put("bundleRunId", snapshot?.id)
      .put("eventId", id).put("ts", System.currentTimeMillis()).put("name", name)
      .put("app", JSONObject().put("version", app.versionName).put("build", app.versionCode.toString()))
      .put("details", details)
    if (snapshot != null) data.put("bundle", JSONObject().put("source", snapshot.source).put("version", snapshot.version))
    queue.save(if (fatal) "fatal-$id" else id, data.toString(), fatal)
  }

  fun exception(module: String, method: String, code: String, error: Throwable, thread: Thread? = null, traceId: String? = null) {
    if (queue.paused) return
    val fatal = thread != null
    val details = JSONObject().put("module", module).put("method", method).put("code", code)
      .put("traceId", traceId).put("threadId", (thread ?: Thread.currentThread()).id)
    // No exception messages, arguments, URLs or arbitrary thread names.
    val stack = generateSequence(error) { it.cause }.take(if (fatal) 1 else 4).joinToString("\n") {
      it.javaClass.name + "\n" + it.stackTrace.take(if (fatal) 12 else 30).joinToString("\n")
    }
    event(if (fatal) "JVM_UNCAUGHT" else "NATIVE_EXCEPTION", details.put("stack", stack.take(8000)), fatal)
  }
}
