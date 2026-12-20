package com.logbridge.nativekit

import java.io.File
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.random.Random

internal class EventQueue(
  private val dir: File,
  private val upload: (String, String) -> Boolean,
) {
  private val writer = ThreadPoolExecutor(
    1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(128), ThreadPoolExecutor.DiscardPolicy(),
  )
  private val worker = ScheduledThreadPoolExecutor(1).apply {
    setExecuteExistingDelayedTasksAfterShutdownPolicy(false)
  }
  @Volatile var paused = false
    set(value) {
      field = value
      if (!value) worker.execute { schedule() }
    }
  private var scheduled = false
  private var delay = 1L

  init {
    check(dir.isDirectory || dir.mkdirs())
    worker.execute { schedule() }
  }

  // Fatal writes must not wait for the uploader. A rename publishes only complete files.
  fun save(id: String, json: String, fatal: Boolean) {
    fun persist() {
      val temp = File(dir, "$id.tmp")
      temp.writeText(json)
      check(temp.renameTo(File(dir, "$id.json")))
    }
    if (fatal) persist()
    else writer.execute {
      runCatching { persist() }
      worker.execute { schedule() }
    }
  }

  private fun schedule() {
    if (scheduled || paused || worker.isShutdown) return
    scheduled = true
    worker.schedule({
      scheduled = false
      val ok = runCatching { drain() }.getOrDefault(false)
      delay = if (ok) 1 else (delay * 2).coerceAtMost(300)
      if (!ok) schedule()
    }, delay * 1000 + Random.nextLong(500), TimeUnit.MILLISECONDS)
  }

  internal fun close() {
    writer.shutdown()
    writer.awaitTermination(5, TimeUnit.SECONDS)
    worker.shutdown()
    worker.awaitTermination(5, TimeUnit.SECONDS)
  }

  private fun drain(): Boolean {
    val files = dir.listFiles()?.filter { it.extension == "json" } ?: return false
    val ordered = files.sortedWith(compareBy<File> { it.name.startsWith("fatal-") }.thenBy { it.lastModified() })
    // Evict oldest ordinary events before fatal reports under sustained offline use.
    ordered.dropLast(500).forEach { it.delete() }
    for (file in ordered.takeLast(500).asReversed()) {
      if (paused) return true
      if (!upload(file.nameWithoutExtension.removePrefix("fatal-"), file.readText())) return false
      if (!file.delete()) return false
    }
    return true
  }
}
