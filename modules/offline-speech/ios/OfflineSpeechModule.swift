import AVFoundation
import ExpoModulesCore

private final class Recording {
  let id: String
  let audio = AVAudioEngine()
  var stopped = false
  var promise: Promise?
  var tapped = false
  var previous: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  var interruption: NSObjectProtocol?
  var rate: Int32 = 16000
  var decoder: SlateDecoder?
  var last = ""
  init(_ id: String) { self.id = id }
}

public final class OfflineSpeechModule: Module {
  private let capture = DispatchQueue(label: "slate.speech.capture")
  private let decode = DispatchQueue(label: "slate.speech.decode", qos: .userInitiated)
  private var current: Recording?

  public func definition() -> ModuleDefinition {
    Name("OfflineSpeech")
    Events("onSpeech")
    AsyncFunction("requestPermission") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { allowed in promise.resolve(allowed) }
    }
    Function("reserve") { (id: String) -> Bool in
      self.capture.sync {
        guard self.current == nil else { return false }
        self.current = Recording(id)
        return true
      }
    }
    AsyncFunction("listen") { (id: String, promise: Promise) in
      self.capture.async {
        guard let session = self.current, session.id == id else {
          promise.resolve("")
          return
        }
        session.promise = promise
        do { try self.start(session) }
        catch { self.finish(session, discard: true, error: error) }
      }
    }
    Function("stop") { (id: String, discard: Bool) in
      self.capture.async {
        if let session = self.current, session.id == id { self.finish(session, discard: discard) }
      }
    }
    OnAppEntersBackground { self.cancel() }
    OnDestroy { self.cancel() }
  }

  private func cancel() {
    capture.async {
      if let session = self.current { self.finish(session, discard: true) }
    }
  }

  private func start(_ session: Recording) throws {
    guard let url = Bundle.main.url(forResource: "SlateSpeech", withExtension: "bundle"),
          FileManager.default.fileExists(atPath: url.appendingPathComponent("encoder.onnx").path) else {
      throw CocoaError(.fileNoSuchFile)
    }
    let system = AVAudioSession.sharedInstance()
    session.previous = (system.category, system.mode, system.categoryOptions)
    try system.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker])
    try system.setActive(true)
    let input = session.audio.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0, format.commonFormat == .pcmFormatFloat32,
          !format.isInterleaved else { throw CocoaError(.fileReadUnknown) }
    session.rate = Int32(format.sampleRate)
    session.interruption = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: system, queue: nil
    ) { [weak self] _ in self?.cancel() }
    decode.async {
      session.decoder = SlateDecoder(directory: url.path)
    }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self, weak session] buffer, _ in
      guard let self, let session, let samples = buffer.floatChannelData?[0] else { return }
      let data = Data(bytes: samples, count: Int(buffer.frameLength) * MemoryLayout<Float>.size)
      self.capture.async {
        guard self.current === session, !session.stopped else { return }
        self.decode.async {
          guard let decoder = session.decoder else { return }
          let text = decoder.feed(data, rate: session.rate, final: false)
          if text != session.last {
            session.last = text
            self.sendEvent("onSpeech", ["id": session.id, "text": text])
          }
        }
      }
    }
    session.tapped = true
    try session.audio.start()
    sendEvent("onSpeech", ["id": session.id, "text": ""])
    capture.asyncAfter(deadline: .now() + 60) { [weak self, weak session] in
      if let self, let session { self.finish(session, discard: false) }
    }
  }

  private func finish(_ session: Recording, discard: Bool, error: Error? = nil) {
    guard current === session, !session.stopped else { return }
    session.stopped = true
    if let observer = session.interruption { NotificationCenter.default.removeObserver(observer) }
    if session.tapped { session.audio.inputNode.removeTap(onBus: 0) }
    session.audio.stop()
    if let (category, mode, options) = session.previous {
      let system = AVAudioSession.sharedInstance()
      try? system.setActive(false, options: .notifyOthersOnDeactivation)
      try? system.setCategory(category, mode: mode, options: options)
    }
    current = nil
    decode.async {
      defer { session.decoder = nil }
      if let error { session.promise?.reject(error) }
      else if discard { session.promise?.resolve("") }
      else if let decoder = session.decoder {
        session.promise?.resolve(decoder.feed(Data(), rate: session.rate, final: true))
      } else { session.promise?.reject("E_MODEL", "无法打开离线模型") }
    }
  }
}
