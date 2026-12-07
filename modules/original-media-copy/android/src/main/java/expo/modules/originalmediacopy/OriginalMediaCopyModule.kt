package expo.modules.originalmediacopy

import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream

class OriginalMediaCopyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OriginalMediaCopy")

    AsyncFunction("copyOriginal") { source: String, destination: String ->
      val destinationFile = File(filePath(destination))
      val partial = File(destinationFile.parentFile, "${destinationFile.name}.partial")
      try {
        destinationFile.parentFile?.mkdirs()
        if (partial.exists()) partial.delete()
        copyFromOriginal(source, partial)
        if (destinationFile.exists()) destinationFile.delete()
        if (!partial.renameTo(destinationFile)) {
          partial.copyTo(destinationFile, overwrite = true)
          partial.delete()
        }
        destinationFile.absolutePath
      } catch (error: Exception) {
        if (partial.exists()) partial.delete()
        if (destinationFile.exists()) destinationFile.delete()
        throw error
      }
    }
  }

  private fun copyFromOriginal(source: String, partial: File) {
    val context = appContext.reactContext ?: throw IllegalStateException("Android context 不可用")
    val parsed = Uri.parse(source)
    val openUri = originalUri(parsed)
    val options = Bundle().apply {
      putBoolean(MediaStore.EXTRA_ACCEPT_ORIGINAL_MEDIA_FORMAT, true)
    }
    val descriptor = context.contentResolver.openTypedAssetFileDescriptor(openUri, "*/*", options)
      ?: throw IllegalStateException("系统没有返回原始视频")
    descriptor.use { opened ->
      val input = opened.createInputStream() ?: throw IllegalStateException("系统没有返回原始视频")
      input.use { stream ->
        FileOutputStream(partial).use { output ->
          stream.copyTo(output)
        }
      }
    }
  }

  private fun originalUri(parsed: Uri): Uri {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || parsed.scheme != "content") return parsed
    return try {
      MediaStore.setRequireOriginal(parsed)
    } catch (_: IllegalArgumentException) {
      parsed
    }
  }

  private fun filePath(destination: String): String {
    if (destination.startsWith("file:")) {
      return Uri.parse(destination).path ?: throw IllegalArgumentException("目标路径无效")
    }
    return destination
  }
}
