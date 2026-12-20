package com.logbridge.nativekit

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

// One short-lived, write-only grant. Never put it in JS logs or backed-up preferences.
internal object GrantStore {
  private const val alias = "logbridge-paired-v1"
  private fun file(ctx: Context) = AtomicFile(File(ctx.noBackupFilesDir, alias))
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
    }.generateKey()
  }

  fun clear(ctx: Context) = file(ctx).delete()

  fun write(ctx: Context, grant: JSONObject) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val bytes = cipher.iv + cipher.doFinal(grant.toString().toByteArray())
    val output = file(ctx)
    val stream = output.startWrite()
    try {
      stream.write(bytes)
      output.finishWrite(stream)
    } catch (e: Exception) {
      output.failWrite(stream)
      throw e
    }
  }

  fun read(ctx: Context): JSONObject? {
    val input = file(ctx)
    if (!input.baseFile.exists()) return null
    val data = input.readFully()
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
    return JSONObject(String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8))
  }
}
