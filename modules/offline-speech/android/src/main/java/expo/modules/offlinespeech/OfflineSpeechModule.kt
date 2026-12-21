package expo.modules.offlinespeech

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import com.k2fsa.sherpa.onnx.*
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel

private const val RATE = 16000

private class Session(val id: String) {
  @Volatile var stopped = false
  @Volatile var cancelled = false
  fun cancel() {
    cancelled = true
    stopped = true
  }
}

class OfflineSpeechModule : Module() {
  private val current = AtomicReference<Session?>()

  override fun definition() = ModuleDefinition {
    Name("OfflineSpeech")
    Events("onSpeech")

    // Reserve synchronously so a fast release cannot miss the async worker.
    Function("reserve") { id: String -> current.compareAndSet(null, Session(id)) }

    AsyncFunction("listen") Coroutine { id: String ->
      val session = requireNotNull(current.get()?.takeIf { it.id == id })
      try {
        withContext(Dispatchers.IO) { recognize(requireNotNull(appContext.reactContext), session) }
      } finally {
        current.compareAndSet(session, null)
      }
    }

    Function("stop") { id: String, discard: Boolean ->
      current.get()?.takeIf { it.id == id }?.let {
        if (discard) it.cancel() else it.stopped = true
      }
    }

    OnActivityEntersBackground { current.get()?.cancel() }
    OnDestroy { current.get()?.cancel() }
  }

  private suspend fun recognize(context: Context, session: Session): String = coroutineScope {
    check(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
    if (session.stopped) return@coroutineScope ""
    val minimum = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    check(minimum > 0)
    val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
      AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, RATE * 6))
    // Keep recording independent of model loading and decoding. Bound the backlog to 2.4 seconds.
    val frames = Channel<FloatArray>(60)
    val reader = launch(Dispatchers.IO) {
      try {
        check(audio.state == AudioRecord.STATE_INITIALIZED)
        if (session.stopped) return@launch
        audio.startRecording()
        check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        val deadline = SystemClock.elapsedRealtime() + 60000
        sendEvent("onSpeech", mapOf("id" to session.id, "text" to ""))
        val buffer = ShortArray(640)
        while (isActive && !session.stopped && SystemClock.elapsedRealtime() < deadline) {
          val count = audio.read(buffer, 0, buffer.size)
          check(count > 0)
          if (session.stopped) break
          check(frames.trySend(FloatArray(count) { buffer[it] / 32768f }).isSuccess)
        }
      } finally {
        audio.release()
        frames.close()
      }
    }
    var recognizer: OnlineRecognizer? = null
    var stream: OnlineStream? = null
    try {
      val engine = OnlineRecognizer(context.assets, OnlineRecognizerConfig(
        modelConfig = OnlineModelConfig(
          transducer = OnlineTransducerModelConfig("int8/encoder.onnx", "int8/decoder.onnx", "int8/joiner.onnx"),
          tokens = "int8/tokens.txt", numThreads = 2),
        decodingMethod = "modified_beam_search", maxActivePaths = 4, blankPenalty = 0.6f, enableEndpoint = false))
      recognizer = engine
      val channel = engine.createStream()
      stream = channel
      var last = ""
      var samples = 0
      for (frame in frames) {
        if (session.cancelled) return@coroutineScope ""
        samples += frame.size
        channel.acceptWaveform(frame, RATE)
        while (engine.isReady(channel)) engine.decode(channel)
        val display = engine.getResult(channel).text.trim()
        if (display != last && !session.stopped) {
          last = display
          sendEvent("onSpeech", mapOf("id" to session.id, "text" to display))
        }
      }
      if (session.cancelled || samples == 0) return@coroutineScope ""
      channel.acceptWaveform(FloatArray(24000), RATE)
      channel.inputFinished()
      while (!session.cancelled && engine.isReady(channel)) engine.decode(channel)
      if (session.cancelled) "" else engine.getResult(channel).text.trim()
    } finally {
      reader.cancel()
      stream?.release()
      recognizer?.release()
    }
  }
}
