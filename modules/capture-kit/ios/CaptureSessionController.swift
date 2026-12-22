import AVFoundation
import Foundation

struct RecordedVideoPayload {
  let uri: String
  let durationMs: Int
  let width: Int
  let height: Int
  let fileName: String
  let fileSize: Int
  let codec: String
  let warning: String?

  var dictionary: [String: Any] {
    var data: [String: Any] = [
      "uri": uri,
      "durationMs": durationMs,
      "width": width,
      "height": height,
      "fileName": fileName,
      "fileSize": fileSize,
      "codec": codec
    ]
    if let warning { data["warning"] = warning }
    return data
  }
}

enum CaptureKitError: LocalizedError {
  case noCamera
  case formatUnavailable
  case notRecording
  case sessionFailed(String)

  var errorDescription: String? {
    switch self {
    case .noCamera:
      return "没有可用的摄像头"
    case .formatUnavailable:
      return "当前设备不支持这个拍摄格式"
    case .notRecording:
      return "当前没有在录制"
    case .sessionFailed(let message):
      return message
    }
  }
}

final class CaptureSessionController: NSObject, AVCaptureFileOutputRecordingDelegate {
  let session = AVCaptureSession()
  private let movieOutput = AVCaptureMovieFileOutput()
  private let sessionQueue = DispatchQueue(label: "app.slate.capture.session")

  private var videoInput: AVCaptureDeviceInput?
  // 录制文件和标识在主线程配对。stopRecording 返回时文件可能尚未写完。
  private var recording: (id: String, file: URL, stopping: Bool)?
  private var tickTimer: Timer?

  private(set) var position: AVCaptureDevice.Position = .back
  private(set) var formats: [CaptureFormatDescriptor] = []
  private(set) var activeFormatId: String?

  var onStarted: ((String) -> Void)?
  var onFinished: ((String, RecordedVideoPayload) -> Void)?
  var onFailed: ((String, String) -> Void)?
  var onTick: ((String, Int) -> Void)?

  func isRecording(recordingId: String) -> Bool {
    guard let recording, recording.id == recordingId, !recording.stopping else { return false }
    return movieOutput.isRecording
  }

  var hasRecording: Bool { recording != nil }

  // 视图在收到主线程完成回调前关闭所有录制和设备操作。串行队列内不读写录制标识。
  private func configure(position: AVCaptureDevice.Position) throws {
    if session.isRunning { session.stopRunning() }
    session.beginConfiguration()
    defer { session.commitConfiguration() }

    for input in session.inputs {
      session.removeInput(input)
    }
    for output in session.outputs {
      session.removeOutput(output)
    }

    guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position) else {
      throw CaptureKitError.noCamera
    }

    let video = try AVCaptureDeviceInput(device: device)
    guard session.canAddInput(video) else {
      throw CaptureKitError.sessionFailed("无法添加摄像头输入")
    }
    session.addInput(video)
    videoInput = video
    self.position = position

    guard let audioDevice = AVCaptureDevice.default(for: .audio) else {
      throw CaptureKitError.sessionFailed("没有可用的麦克风，请检查音频设备后重试。")
    }
    let audio: AVCaptureDeviceInput
    do {
      audio = try AVCaptureDeviceInput(device: audioDevice)
    } catch {
      throw CaptureKitError.sessionFailed("麦克风启动失败，请检查权限或音频设备后重试。")
    }
    guard session.canAddInput(audio) else {
      throw CaptureKitError.sessionFailed("无法接入麦克风，请检查音频设备后重试。")
    }
    session.addInput(audio)

    guard session.canAddOutput(movieOutput) else {
      throw CaptureKitError.sessionFailed("无法添加录制输出")
    }
    session.addOutput(movieOutput)
    movieOutput.maxRecordedDuration = .invalid

    // 设置 activeFormat 时由 AVFoundation 切换到 inputPriority。
    formats = CaptureFormatCatalog.availableFormats(for: device)
    guard let preferred = formats.first else {
      throw CaptureKitError.formatUnavailable
    }
    try applyFormat(preferred, to: device)
  }

  func startSession(position: AVCaptureDevice.Position, completion: @escaping (Error?) -> Void) {
    sessionQueue.async { [self] in
      do {
        try configure(position: position)
        session.startRunning()
        try checkConnections()
        DispatchQueue.main.async { completion(nil) }
      } catch {
        if session.isRunning { session.stopRunning() }
        DispatchQueue.main.async { completion(error) }
      }
    }
  }

  func stopSession() {
    sessionQueue.async { [self] in
      if session.isRunning { session.stopRunning() }
    }
  }

  private func checkConnections() throws {
    guard session.isRunning, !session.isInterrupted,
          let video = movieOutput.connection(with: .video), video.isEnabled, video.isActive else {
      throw CaptureKitError.sessionFailed("相机未能开始预览，请重试。")
    }
    guard let audio = movieOutput.connection(with: .audio), audio.isEnabled, audio.isActive else {
      throw CaptureKitError.sessionFailed("录音连接不可用，请检查麦克风后重试。")
    }
  }

  func setFormat(id: String) throws {
    guard !hasRecording, let device = videoInput?.device, let descriptor = formats.first(where: { $0.id == id }) else {
      throw CaptureKitError.formatUnavailable
    }
    if activeFormatId == id { return }
    session.beginConfiguration()
    defer { session.commitConfiguration() }
    try applyFormat(descriptor, to: device)
  }

  func startRecording(recordingId: String, formatId: String?) throws {
    if recording != nil || movieOutput.isRecording {
      throw CaptureKitError.sessionFailed("正在录制中")
    }

    try checkConnections()
    if let formatId, formatId != activeFormatId {
      try setFormat(id: formatId)
      try checkConnections()
    }

    guard let connection = movieOutput.connection(with: .video) else {
      throw CaptureKitError.sessionFailed("录制连接不可用")
    }

    if connection.isVideoOrientationSupported {
      connection.videoOrientation = .portrait
    }
    if connection.isVideoMirroringSupported {
      connection.automaticallyAdjustsVideoMirroring = false
      connection.isVideoMirrored = false
    }
    if connection.isVideoStabilizationSupported {
      connection.preferredVideoStabilizationMode = .auto
    }
    if movieOutput.availableVideoCodecTypes.contains(.hevc) {
      movieOutput.setOutputSettings([AVVideoCodecKey: AVVideoCodecType.hevc], for: connection)
    }

    let url = FileManager.default.temporaryDirectory
      .appendingPathComponent("capture-\(UUID().uuidString).mov")
    recording = (recordingId, url, false)
    movieOutput.startRecording(to: url, recordingDelegate: self)

    tickTimer?.invalidate()
    tickTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
      guard let self, self.isRecording(recordingId: recordingId) else { return }
      let seconds = self.movieOutput.recordedDuration.seconds
      if seconds.isFinite { self.onTick?(recordingId, Int(seconds * 1000)) }
    }
  }

  func stopRecording(recordingId: String) {
    // 若系统已停录，仍由 didFinishRecordingTo 唯一决定本次成功或失败。
    guard isRecording(recordingId: recordingId) else { return }
    recording?.stopping = true
    movieOutput.stopRecording()
  }

  func setTorch(_ enabled: Bool) throws {
    guard let device = videoInput?.device, device.hasTorch else { return }
    try device.lockForConfiguration()
    device.torchMode = enabled ? .on : .off
    device.unlockForConfiguration()
  }

  func setZoom(_ factor: CGFloat) throws {
    guard let device = videoInput?.device else { return }
    try device.lockForConfiguration()
    let clamped = max(device.minAvailableVideoZoomFactor, min(device.maxAvailableVideoZoomFactor, factor))
    device.videoZoomFactor = clamped
    device.unlockForConfiguration()
  }

  func setExposureBias(_ bias: Float) throws {
    guard let device = videoInput?.device else { return }
    try device.lockForConfiguration()
    let clamped = max(device.minExposureTargetBias, min(device.maxExposureTargetBias, bias))
    device.setExposureTargetBias(clamped)
    device.unlockForConfiguration()
  }

  func focus(at point: CGPoint, in previewLayer: AVCaptureVideoPreviewLayer) throws {
    guard let device = videoInput?.device else { return }
    let devicePoint = previewLayer.captureDevicePointConverted(fromLayerPoint: point)
    try device.lockForConfiguration()
    if device.isFocusPointOfInterestSupported && device.isFocusModeSupported(.autoFocus) {
      device.focusPointOfInterest = devicePoint
      device.focusMode = .autoFocus
    }
    if device.isExposurePointOfInterestSupported && device.isExposureModeSupported(.autoExpose) {
      device.exposurePointOfInterest = devicePoint
      device.exposureMode = .autoExpose
    }
    device.unlockForConfiguration()
  }

  private func applyFormat(_ descriptor: CaptureFormatDescriptor, to device: AVCaptureDevice) throws {
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    let duration = descriptor.frameDuration
    guard descriptor.format.videoSupportedFrameRateRanges.contains(where: {
      CaptureChecks.supports(duration, min: $0.minFrameDuration, max: $0.maxFrameDuration)
    }) else { throw CaptureKitError.formatUnavailable }
    device.activeFormat = descriptor.format
    device.activeVideoMinFrameDuration = duration
    device.activeVideoMaxFrameDuration = duration
    // 4K60 绝对优先：HDR / 防抖不支持的组合由系统关掉对应特性，不回退帧率。
    device.automaticallyAdjustsVideoHDREnabled = true
    activeFormatId = descriptor.id
  }

  func fileOutput(
    _ output: AVCaptureFileOutput,
    didStartRecordingTo fileURL: URL,
    from connections: [AVCaptureConnection]
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self, let current = self.recording,
            current.file.lastPathComponent == fileURL.lastPathComponent else { return }
      self.onStarted?(current.id)
    }
  }

  func fileOutput(
    _ output: AVCaptureFileOutput,
    didFinishRecordingTo outputFileURL: URL,
    from connections: [AVCaptureConnection],
    error: Error?
  ) {
    DispatchQueue.main.async { [weak self] in
      self?.finishRecording(file: outputFileURL, error: error)
    }
  }

  private func finishRecording(file outputFileURL: URL, error: Error?) {
    guard let current = recording,
          current.file.lastPathComponent == outputFileURL.lastPathComponent else { return }
    tickTimer?.invalidate()
    tickTimer = nil
    recording?.stopping = true

    // 系统中断也可能生成可用的 MOV。只在空文件时直接失败，其余由拍摄者决定。
    let nativeError = error as NSError?
    let interrupted = nativeError != nil &&
      nativeError?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool != true
    sessionQueue.async { [self] in
      let result = Result { try describeVideo(at: current.file, interrupted: interrupted) }
      DispatchQueue.main.async { [self] in
        guard recording?.file == current.file else { return }
        recording = nil
        switch result {
        case .success(let payload):
          onFinished?(current.id, payload)
        case .failure(let failure):
          onFailed?(current.id, nativeError?.localizedDescription ?? failure.localizedDescription)
        }
      }
    }
  }

  private func describeVideo(at url: URL, interrupted: Bool) throws -> RecordedVideoPayload {
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    let fileSize = (attributes[.size] as? NSNumber)?.intValue ?? 0
    guard fileSize > 0 else { throw CaptureKitError.sessionFailed("录制文件为空") }
    let asset = AVURLAsset(url: url)
    let seconds = asset.duration.seconds
    let durationMs = seconds.isFinite && seconds > 0 && seconds < Double(Int.max) / 1000
      ? max(1, Int(seconds * 1000)) : 0
    let track = asset.tracks(withMediaType: .video).first
    let audio = asset.tracks(withMediaType: .audio)
    let size = track.map { $0.naturalSize.applying($0.preferredTransform) } ?? .zero
    let width = Int(exactly: abs(size.width).rounded()) ?? 0
    let height = Int(exactly: abs(size.height).rounded()) ?? 0
    let descriptions = track?.formatDescriptions as? [CMFormatDescription]
    let isHEVC = descriptions?.first.map { CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_HEVC } ?? false

    let warning = CaptureChecks.warning(
      interrupted: interrupted, durationMs: durationMs,
      hasVideo: width > 0 && height > 0 && hasValidTrack(track),
      hasAudio: audio.contains { hasValidTrack($0) }
    )

    return RecordedVideoPayload(
      uri: url.absoluteString, durationMs: durationMs, width: width, height: height,
      fileName: url.lastPathComponent, fileSize: fileSize, codec: isHEVC ? "hevc" : "h264",
      warning: warning
    )
  }

  private func hasValidTrack(_ track: AVAssetTrack?) -> Bool {
    guard let track else { return false }
    let seconds = track.timeRange.duration.seconds
    return seconds.isFinite && seconds > 0 && !track.formatDescriptions.isEmpty
  }
}
