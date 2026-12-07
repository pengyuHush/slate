package expo.modules.capturekit

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Android 端不内嵌相机：用系统相机的默认参数录制，再把成片交给 App。
 * 为了让文件落在 App 可读的位置，这里用 FileProvider 给相机一个 content URI 作为 EXTRA_OUTPUT。
 */
class CaptureKitModule : Module() {
  private var pendingPromise: Promise? = null
  private var pendingFile: File? = null

  override fun definition() = ModuleDefinition {
    Name("CaptureKit")

    AsyncFunction("recordWithSystemCamera") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("session-failed", "当前没有可用的 Activity", null)
        return@AsyncFunction
      }
      if (pendingPromise != null) {
        promise.reject("session-failed", "相机正在录制，请稍候", null)
        return@AsyncFunction
      }

      val context = appContext.reactContext
      if (context == null) {
        promise.reject("session-failed", "Android Context 不可用", null)
        return@AsyncFunction
      }

      val captureDir = File(context.cacheDir, "capture").apply { mkdirs() }
      val output = File(captureDir, "capture-${System.currentTimeMillis()}.mp4")
      val authority = "${context.packageName}.capturekit.fileprovider"
      val outputUri = FileProvider.getUriForFile(context, authority, output)

      val intent = Intent(MediaStore.ACTION_VIDEO_CAPTURE).apply {
        putExtra(MediaStore.EXTRA_OUTPUT, outputUri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        clipData = ClipData.newRawUri("capture", outputUri)
      }

      pendingPromise = promise
      pendingFile = output
      try {
        activity.startActivityForResult(intent, REQUEST_CODE)
      } catch (error: Exception) {
        pendingPromise = null
        pendingFile = null
        promise.reject("no-camera-app", "没有可用的系统相机", error)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQUEST_CODE) return@OnActivityResult
      val promise = pendingPromise ?: return@OnActivityResult
      val output = pendingFile
      pendingPromise = null
      pendingFile = null

      if (payload.resultCode != Activity.RESULT_OK) {
        output?.delete()
        promise.resolve(null)
        return@OnActivityResult
      }

      val file = output
      if (file == null || !file.exists() || file.length() <= 0L) {
        // 部分 ROM 忽略 EXTRA_OUTPUT，但会把成片 URI 放在 data 里。
        val dataUri = payload.data?.data
        if (dataUri != null && file != null) {
          try {
            copyUriToFile(dataUri, file)
          } catch (error: Exception) {
            file.delete()
            promise.reject("empty-output", "相机没有返回可用的视频", error)
            return@OnActivityResult
          }
        } else {
          file?.delete()
          promise.reject("empty-output", "相机没有返回可用的视频", null)
          return@OnActivityResult
        }
      }

      if (file == null || !file.exists() || file.length() <= 0L) {
        file?.delete()
        promise.reject("empty-output", "相机没有返回可用的视频", null)
        return@OnActivityResult
      }

      try {
        promise.resolve(readVideo(file))
      } catch (error: Exception) {
        file.delete()
        promise.reject("session-failed", "读取视频信息失败", error)
      }
    }
  }

  private fun copyUriToFile(uri: Uri, target: File) {
    val context = appContext.reactContext ?: throw IllegalStateException("Android Context 不可用")
    val input = context.contentResolver.openInputStream(uri)
      ?: throw IllegalStateException("无法读取相机返回的视频")
    input.use { stream ->
      target.outputStream().use { output -> stream.copyTo(output) }
    }
  }

  private fun readVideo(file: File): Map<String, Any?> {
    val retriever = MediaMetadataRetriever()
    var durationMs = 0L
    var width = 0
    var height = 0
    try {
      retriever.setDataSource(file.absolutePath)
      durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
      width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
    } finally {
      retriever.release()
    }

    return mapOf(
      "uri" to Uri.fromFile(file).toString(),
      "durationMs" to durationMs,
      "width" to width,
      "height" to height,
      "fileName" to file.name,
      "fileSize" to file.length(),
      "codec" to readCodec(file),
    )
  }

  private fun readCodec(file: File): String {
    val extractor = MediaExtractor()
    return try {
      extractor.setDataSource(file.absolutePath)
      for (index in 0 until extractor.trackCount) {
        val format = extractor.getTrackFormat(index)
        val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
        if (mime.startsWith("video/")) {
          return if (mime.contains("hevc")) "hevc" else "h264"
        }
      }
      "h264"
    } catch (_: Exception) {
      "h264"
    } finally {
      extractor.release()
    }
  }

  companion object {
    private const val REQUEST_CODE = 43071
  }
}
