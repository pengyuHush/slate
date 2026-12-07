import AVFoundation
import ExpoModulesCore

public final class CaptureKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CaptureKit")

    AsyncFunction("getCaptureFormats") { () -> [String: Any] in
      return CaptureFormatCatalog.backCameraFormatsPayload()
    }

    AsyncFunction("requestPermissions") { () -> Bool in
      async let video = requestAccess(.video)
      async let audio = requestAccess(.audio)
      return await video && audio
    }

    View(CapturePreviewView.self) {
      Events(
        "onReady",
        "onFormatChanged",
        "onRecordingStarted",
        "onRecordingTick",
        "onRecordingFinished",
        "onError",
        "onTilt"
      )

      Prop("position") { (view: CapturePreviewView, position: String?) in
        view.setPosition(position ?? "back")
      }

      AsyncFunction("startRecording") { (view: CapturePreviewView, formatId: String?) in
        try view.startRecording(formatId: formatId)
      }

      AsyncFunction("stopRecording") { (view: CapturePreviewView) in
        view.stopRecording()
      }

      AsyncFunction("setFormat") { (view: CapturePreviewView, formatId: String) in
        try view.setFormat(formatId: formatId)
      }

      AsyncFunction("setTorch") { (view: CapturePreviewView, enabled: Bool) in
        try view.setTorch(enabled: enabled)
      }

      AsyncFunction("setZoom") { (view: CapturePreviewView, factor: Double) in
        try view.setZoom(factor: factor)
      }

      AsyncFunction("setExposureBias") { (view: CapturePreviewView, bias: Double) in
        try view.setExposureBias(bias: bias)
      }

      AsyncFunction("focusAt") { (view: CapturePreviewView, x: Double, y: Double) in
        try view.focusAt(x: x, y: y)
      }
    }
  }

  private func requestAccess(_ mediaType: AVMediaType) async -> Bool {
    let current = AVCaptureDevice.authorizationStatus(for: mediaType)
    if current == .authorized {
      return true
    }
    if current != .notDetermined {
      return false
    }
    return await withCheckedContinuation { continuation in
      AVCaptureDevice.requestAccess(for: mediaType) { granted in
        continuation.resume(returning: granted)
      }
    }
  }
}
