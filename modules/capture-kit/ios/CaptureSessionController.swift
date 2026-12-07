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

  var dictionary: [String: Any] {
    return [
      "uri": uri,
      "durationMs": durationMs,
      "width": width,
      "height": height,
      "fileName": fileName,
      "fileSize": fileSize,
      "codec": codec
    ]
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
  private var audioInput: AVCaptureDeviceInput?
  private var currentFileURL: URL?
  private var tickTimer: Timer?

  private(set) var position: AVCaptureDevice.Position = .back
  private(set) var formats: [CaptureFormatDescriptor] = []
  private(set) var activeFormatId: String?

  var onStarted: (() -> Void)?
  var onFinished: ((RecordedVideoPayload) -> Void)?
  var onError: ((String, String) -> Void)?
  var onTick: ((Int) -> Void)?

  var isRecording: Bool {
    return movieOutput.isRecording
  }

  func configure(position: AVCaptureDevice.Position) throws {
    stopSession()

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

    if let audioDevice = AVCaptureDevice.default(for: .audio),
       let audio = try? AVCaptureDeviceInput(device: audioDevice),
       session.canAddInput(audio) {
      session.addInput(audio)
      audioInput = audio
    }

    guard session.canAddOutput(movieOutput) else {
      throw CaptureKitError.sessionFailed("无法添加录制输出")
    }
    session.addOutput(movieOutput)
    movieOutput.maxRecordedDuration = .invalid

    // 先切到 inputPriority，才允许直接设置 activeFormat。
    session.sessionPreset = .inputPriority
    formats = CaptureFormatCatalog.availableFormats(for: device)
    guard let preferred = formats.first else {
      throw CaptureKitError.formatUnavailable
    }
    try applyFormat(preferred, to: device)
  }

  func startSession() {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      if !self.session.isRunning {
        self.session.startRunning()
      }
    }
  }

  func stopSession() {
    sessionQueue.sync {
      if session.isRunning {
        session.stopRunning()
      }
    }
  }

  func setFormat(id: String) throws {
    guard let device = videoInput?.device, let descriptor = formats.first(where: { $0.id == id }) else {
      throw CaptureKitError.formatUnavailable
    }
    try applyFormat(descriptor, to: device)
  }

  func startRecording(formatId: String?) throws {
    if movieOutput.isRecording {
      throw CaptureKitError.sessionFailed("正在录制中")
    }

    if let formatId {
      try setFormat(id: formatId)
    }

    if !session.isRunning {
      sessionQueue.sync {
        if !session.isRunning {
          session.startRunning()
        }
      }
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
    currentFileURL = url
    movieOutput.startRecording(to: url, recordingDelegate: self)

    tickTimer?.invalidate()
    tickTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
      guard let self, self.movieOutput.isRecording else { return }
      self.onTick?(Int(self.movieOutput.recordedDuration.seconds * 1000))
    }
  }

  func stopRecording() {
    guard movieOutput.isRecording else { return }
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
    if device.isFocusPointOfInterestSupported {
      device.focusPointOfInterest = devicePoint
      device.focusMode = .autoFocus
    }
    if device.isExposurePointOfInterestSupported {
      device.exposurePointOfInterest = devicePoint
      device.exposureMode = .autoExpose
    }
    device.unlockForConfiguration()
  }

  private func applyFormat(_ descriptor: CaptureFormatDescriptor, to device: AVCaptureDevice) throws {
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    device.activeFormat = descriptor.format
    let duration = CMTime(value: 1, timescale: CMTimeScale(descriptor.fps))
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
    onStarted?()
  }

  func fileOutput(
    _ output: AVCaptureFileOutput,
    didFinishRecordingTo outputFileURL: URL,
    from connections: [AVCaptureConnection],
    error: Error?
  ) {
    tickTimer?.invalidate()
    tickTimer = nil
    currentFileURL = nil

    if let error = error as NSError?,
       error.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool != true {
      try? FileManager.default.removeItem(at: outputFileURL)
      onError?("session-failed", error.localizedDescription)
      return
    }

    do {
      let payload = try describeVideo(at: outputFileURL)
      onFinished?(payload)
    } catch {
      try? FileManager.default.removeItem(at: outputFileURL)
      onError?("session-failed", "读取录制文件失败")
    }
  }

  private func describeVideo(at url: URL) throws -> RecordedVideoPayload {
    let asset = AVURLAsset(url: url)
    let durationMs = max(0, Int(CMTimeGetSeconds(asset.duration) * 1000))
    let track = asset.tracks(withMediaType: .video).first

    var width = 0
    var height = 0
    if let track {
      let transformed = track.naturalSize.applying(track.preferredTransform)
      width = Int(abs(transformed.width).rounded())
      height = Int(abs(transformed.height).rounded())
    }

    var codec = "h264"
    if let description = track?.formatDescriptions.first {
      let subtype = CMFormatDescriptionGetMediaSubType(description as! CMFormatDescription)
      codec = subtype == kCMVideoCodecType_HEVC ? "hevc" : "h264"
    }

    let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
    let fileSize = (attributes?[.size] as? NSNumber)?.intValue ?? 0

    return RecordedVideoPayload(
      uri: url.absoluteString,
      durationMs: durationMs,
      width: width,
      height: height,
      fileName: url.lastPathComponent,
      fileSize: fileSize,
      codec: codec
    )
  }
}
