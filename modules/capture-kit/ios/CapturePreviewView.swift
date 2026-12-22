import AVFoundation
import ExpoModulesCore

public final class CapturePreviewView: ExpoView {
  let onReady = EventDispatcher()
  let onFormatChanged = EventDispatcher()
  let onRecordingStarted = EventDispatcher()
  let onRecordingTick = EventDispatcher()
  let onRecordingFinished = EventDispatcher()
  let onRecordingFailed = EventDispatcher()
  let onError = EventDispatcher()
  let onTilt = EventDispatcher()

  private let controller = CaptureSessionController()
  private let previewLayer = AVCaptureVideoPreviewLayer()
  private let tiltMonitor = CaptureTiltMonitor()
  private var active = false
  private var ready = false
  private var generation = 0
  private var waitingForFinish = false
  private var interrupted = false
  private var position: AVCaptureDevice.Position = .back

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    previewLayer.session = controller.session
    previewLayer.videoGravity = .resizeAspectFill
    self.layer.addSublayer(previewLayer)

    let center = NotificationCenter.default
    for name in [AVCaptureSession.wasInterruptedNotification, AVCaptureSession.interruptionEndedNotification,
                 AVCaptureSession.runtimeErrorNotification] {
      center.addObserver(self, selector: #selector(sessionChanged(_:)), name: name, object: controller.session)
    }

    controller.onStarted = { [weak self] id in
      self?.onRecordingStarted(["recordingId": id])
    }
    controller.onTick = { [weak self] id, durationMs in
      self?.onRecordingTick(["recordingId": id, "durationMs": durationMs])
    }
    controller.onFinished = { [weak self] id, payload in
      var event = payload.dictionary
      event["recordingId"] = id
      self?.onRecordingFinished(event)
      self?.resumeIfNeeded()
    }
    controller.onFailed = { [weak self] id, message in
      self?.onRecordingFailed(["recordingId": id, "code": "interrupted", "message": message])
      self?.resumeIfNeeded()
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      activate()
    } else {
      deactivate()
    }
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    tiltMonitor.stop()
    controller.stopSession()
  }

  func setPosition(_ next: String) {
    let nextPosition: AVCaptureDevice.Position = next == "front" ? .front : .back
    guard nextPosition != position, !controller.hasRecording else { return }
    position = nextPosition
    if active { startPreview() }
  }

  private func requirePreview() throws {
    guard active, ready, controller.session.isRunning, !controller.session.isInterrupted else {
      throw CaptureKitError.sessionFailed("相机还没有准备好")
    }
  }

  func startRecording(recordingId: String, formatId: String?) throws {
    try requirePreview()
    try controller.startRecording(recordingId: recordingId, formatId: formatId)
  }

  func stopRecording(recordingId: String) {
    controller.stopRecording(recordingId: recordingId)
  }

  func isRecording(recordingId: String) -> Bool {
    return controller.isRecording(recordingId: recordingId)
  }

  func setFormat(formatId: String) throws {
    try requirePreview()
    try controller.setFormat(id: formatId)
    onFormatChanged(["formatId": formatId])
  }

  func setTorch(enabled: Bool) throws {
    try requirePreview()
    try controller.setTorch(enabled)
  }

  func setZoom(factor: Double) throws {
    try requirePreview()
    try controller.setZoom(CGFloat(factor))
  }

  func setExposureBias(bias: Double) throws {
    try requirePreview()
    try controller.setExposureBias(Float(bias))
  }

  func focusAt(x: Double, y: Double) throws {
    let point = CGPoint(x: max(0, min(1, x)) * bounds.width, y: max(0, min(1, y)) * bounds.height)
    try requirePreview()
    try controller.focus(at: point, in: previewLayer)
  }

  private func activate() {
    guard !active else { return }
    active = true
    startPreview()
    tiltMonitor.start { [weak self] roll in
      self?.onTilt(["rollDegrees": roll])
    }
  }

  private func deactivate() {
    generation += 1
    ready = false
    active = false
    interrupted = false
    waitingForFinish = false
    tiltMonitor.stop()
    controller.stopSession()
  }

  private func startPreview() {
    ready = false
    generation += 1
    // 停止会话并不代表 MOV 已写完，等对应录制的唯一终态后再拆装输入。
    waitingForFinish = controller.hasRecording
    if waitingForFinish { return }
    let request = generation
    controller.startSession(position: position) { [weak self] error in
      guard let self, self.active, self.generation == request else { return }
      guard error == nil, self.controller.session.isRunning, !self.controller.session.isInterrupted else {
        self.interrupted = self.controller.session.isInterrupted
        self.emitError(code: "session-failed", message: error?.localizedDescription ?? "相机未就绪，请重试。")
        return
      }
      self.interrupted = false
      self.ready = true
      self.emitReady()
    }
  }

  private func resumeIfNeeded() {
    if active && waitingForFinish { startPreview() }
  }

  @objc private func sessionChanged(_ notification: Notification) {
    let name = notification.name
    let error = notification.userInfo?[AVCaptureSessionErrorKey] as? NSError
    DispatchQueue.main.async { [weak self] in
      guard let self, self.active else { return }
      if name == AVCaptureSession.interruptionEndedNotification {
        guard self.interrupted else { return }
        self.interrupted = false
        self.startPreview()
      } else if name == AVCaptureSession.wasInterruptedNotification {
        guard self.controller.session.isInterrupted else { return }
        self.ready = false
        self.interrupted = true
        self.emitError(code: "interrupted", message: "相机被占用，恢复后可继续拍摄。")
      } else if self.ready {
        self.ready = false
        self.emitError(code: "session-failed", message: error?.localizedDescription ?? "相机已停止，请重试。")
      }
    }
  }

  private func emitReady() {
    onReady([
      "position": position == .front ? "front" : "back",
      "formats": controller.formats.map { $0.payload },
      "activeFormatId": controller.activeFormatId ?? NSNull()
    ])
  }

  private func emitError(code: String, message: String) {
    onError(["code": code, "message": message])
  }
}
