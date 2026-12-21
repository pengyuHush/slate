package expo.modules.shotanalysis

import expo.modules.kotlin.functions.Coroutine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import android.graphics.Bitmap
import android.media.Image
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import kotlin.math.abs

class ShotAnalysisModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ShotAnalysis")

    AsyncFunction("scan") Coroutine { uri: String ->
      withContext(Dispatchers.Default) { scan(localPath(uri)) }
    }

    AsyncFunction("preview") Coroutine { uri: String, ms: Double ->
      withContext(Dispatchers.IO) { preview(localPath(uri), ms) }
    }
  }

  private fun preview(path: String, ms: Double): String {
    val reader = MediaMetadataRetriever()
    try {
      reader.setDataSource(path)
      val time = (ms * 1000).toLong()
      val mode = MediaMetadataRetriever.OPTION_CLOSEST
      val source = requireNotNull(if (Build.VERSION.SDK_INT >= 27) {
        reader.getScaledFrameAtTime(time, mode, 192, 192)
      } else reader.getFrameAtTime(time, mode))
      val size = maxOf(source.width, source.height)
      val frame = if (size <= 192) source else Bitmap.createScaledBitmap(
        source, maxOf(1, source.width * 192 / size), maxOf(1, source.height * 192 / size), true
      )
      if (frame !== source) source.recycle()
      val bytes = ByteArrayOutputStream()
      frame.compress(Bitmap.CompressFormat.JPEG, 75, bytes)
      frame.recycle()
      return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
    } finally {
      reader.release()
    }
  }

  private fun localPath(uri: String): String {
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file")
    return requireNotNull(parsed.path)
  }

  // Sparse YUV samples only. Keep two prior signatures to distinguish a flash from a cut.
  private fun signature(image: Image): IntArray {
    val rect = image.cropRect
    val result = IntArray(32 * 18 * 3)
    for ((c, plane) in image.planes.withIndex()) {
      val buffer = plane.buffer
      val divisor = if (c == 0) 1 else 2
      for (row in 0 until 18) {
        val y = (rect.top + (2 * row + 1) * rect.height() / 36) / divisor
        for (col in 0 until 32) {
          val x = (rect.left + (2 * col + 1) * rect.width() / 64) / divisor
          result[(row * 32 + col) * 3 + c] =
            buffer.get(buffer.position() + y * plane.rowStride + x * plane.pixelStride).toInt() and 255
        }
      }
    }
    return result
  }

  private fun distance(a: IntArray, b: IntArray?): Double {
    if (b == null) return 0.0
    var sum = 0
    for (i in a.indices) sum += abs(a[i] - b[i]) * (if (i % 3 == 0) 2 else 1)
    return sum / (32.0 * 18 * 4)
  }

  private fun scan(path: String): List<Double> {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(path)
      val track = (0 until extractor.trackCount).first {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
      }
      extractor.selectTrack(track)
      val format = extractor.getTrackFormat(track)
      format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
      val decoder = MediaCodec.createDecoderByType(requireNotNull(format.getString(MediaFormat.KEY_MIME)))
      try {
        decoder.configure(format, null, null, 0)
        decoder.start()
        val info = MediaCodec.BufferInfo()
        val samples = ArrayList<Double>()
        var previous: IntArray? = null
        var older: IntArray? = null
        var eof = false
        var idle = 0
        while (true) {
          check(idle++ < 500) { "Decoder stalled" }
          if (!eof) {
            val input = decoder.dequeueInputBuffer(5000)
            if (input >= 0) {
              val buffer = requireNotNull(decoder.getInputBuffer(input))
              buffer.clear()
              val size = extractor.readSampleData(buffer, 0)
              if (size < 0) {
                decoder.queueInputBuffer(input, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                eof = true
              } else {
                decoder.queueInputBuffer(input, 0, size, extractor.sampleTime, 0)
                extractor.advance()
              }
              idle = 0
            }
          }
          val output = decoder.dequeueOutputBuffer(info, 10000)
          if (output < 0) continue
          idle = 0
          try {
            if (info.size > 0 && info.presentationTimeUs >= 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
              val current = requireNotNull(decoder.getOutputImage(output)).use { signature(it) }
              samples.add(info.presentationTimeUs / 1000.0)
              samples.add(distance(current, previous))
              samples.add(distance(current, older))
              older = previous
              previous = current
              check(samples.size <= 540000) { "Video too long" }
            }
          } finally {
            decoder.releaseOutputBuffer(output, false)
          }
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
        }
        return samples
      } finally {
        decoder.release()
      }
    } finally {
      extractor.release()
    }
  }
}
