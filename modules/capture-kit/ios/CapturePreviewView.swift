import AVFoundation
import ExpoModulesCore

public final class CapturePreviewView: ExpoView {
  let onReady = EventDispatcher()
  let onFormatChanged = EventDispatcher()
  let onRecordingStarted = EventDispatcher()
  let onRecordingTick = EventDispatcher()
  let onRecordingFinished = EventDispatcher()
  let onError = EventDispatcher()
  let onTilt = EventDispatcher()

  private let controller = CaptureSessionController()
  private let previewLayer = AVCaptureVideoPreviewLayer()
  private let tiltMonitor = CaptureTiltMonitor()
  private var active = false
  private var position: AVCaptureDevice.Position = .back

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    previewLayer.session = controller.session
    previewLayer.videoGravity = .resizeAspectFill
    self.layer.addSublayer(previewLayer)

    controller.onStarted = { [weak self] in
      self?.onRecordingStarted([:])
    }
    controller.onTick = { [weak self] durationMs in
      self?.onRecordingTick(["durationMs": durationMs])
    }
    controller.onFinished = { [weak self] payload in
      self?.onRecordingFinished(payload.dictionary)
    }
    controller.onError = { [weak self] code, message in
      self?.emitError(code: code, message: message)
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
    tiltMonitor.stop()
    controller.stopSession()
  }

  func setPosition(_ next: String) {
    let nextPosition: AVCaptureDevice.Position = next == "front" ? .front : .back
    guard nextPosition != position else { return }
    position = nextPosition
    guard active else { return }
    do {
      try controller.configure(position: position)
      controller.startSession()
      emitReady()
    } catch {
      emitError(code: "session-failed", message: error.localizedDescription)
    }
  }

  func startRecording(formatId: String?) throws {
    guard active else {
      throw CaptureKitError.sessionFailed("相机还没有准备好")
    }
    try controller.startRecording(formatId: formatId)
  }

  func stopRecording() {
    controller.stopRecording()
  }

  func setFormat(formatId: String) throws {
    try controller.setFormat(id: formatId)
    onFormatChanged(["formatId": formatId])
  }

  func setTorch(enabled: Bool) throws {
    try controller.setTorch(enabled)
  }

  func setZoom(factor: Double) throws {
    try controller.setZoom(CGFloat(factor))
  }

  func setExposureBias(bias: Double) throws {
    try controller.setExposureBias(Float(bias))
  }

  func focusAt(x: Double, y: Double) throws {
    let point = CGPoint(x: max(0, min(1, x)) * bounds.width, y: max(0, min(1, y)) * bounds.height)
    try controller.focus(at: point, in: previewLayer)
  }

  private func activate() {
    guard !active else { return }
    active = true
    do {
      try controller.configure(position: position)
      controller.startSession()
      emitReady()
      tiltMonitor.start { [weak self] roll in
        self?.onTilt(["rollDegrees": roll])
      }
    } catch {
      emitError(code: "session-failed", message: error.localizedDescription)
    }
  }

  private func deactivate() {
    active = false
    tiltMonitor.stop()
    controller.stopSession()
  }

  private func emitReady() {
    onReady([
      "formats": controller.formats.map { $0.payload },
      "activeFormatId": controller.activeFormatId ?? NSNull()
    ])
  }

  private func emitError(code: String, message: String) {
    onError(["code": code, "message": message])
  }
}
