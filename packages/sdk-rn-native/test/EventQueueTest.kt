package com.logbridge.nativekit

import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// Standalone JVM test. Uses the production queue with an injected transport.
fun main() {
  val dir = Files.createTempDirectory("lb-queue").toFile()
  try {
    val attempted = CountDownLatch(1)
    val offline = EventQueue(dir) { _, _ -> attempted.countDown(); false }
    offline.save("fatal-abc", "crash", true)
    check(File(dir, "fatal-abc.json").readText() == "crash")
    offline.save("boot", "start", false)
    check(attempted.await(5, TimeUnit.SECONDS))
    offline.close()
    check(File(dir, "boot.json").readText() == "start")
    check(File(dir, "fatal-abc.json").isFile)

    val acknowledged = mutableListOf<String>()
    val received = CountDownLatch(2)
    val restarted = EventQueue(dir) { id, payload ->
      acknowledged.add("$id:$payload")
      received.countDown()
      true
    }
    check(received.await(5, TimeUnit.SECONDS))
    restarted.close()
    check(acknowledged == listOf("abc:crash", "boot:start"))
    check(dir.listFiles()!!.isEmpty())
    println("OK: fatal write, offline retention, restart, ack and cleanup")
  } finally {
    dir.deleteRecursively()
  }
}
