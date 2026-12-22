import AVFoundation
import Photos
import ExpoModulesCore

public final class CaptureKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CaptureKit")

    AsyncFunction("getCaptureFormats") { () -> [String: Any] in
      return CaptureFormatCatalog.backCameraFormatsPayload()
    }

    AsyncFunction("requestPermissions") { () async -> Bool in
      guard await Self.requestAccess(.video) else { return false }
      return await Self.requestAccess(.audio)
    }

    AsyncFunction("saveToGallery") { (uri: String) async throws -> Void in
      guard let url = URL(string: uri), url.isFileURL,
            url.resolvingSymlinksInPath().deletingLastPathComponent().path ==
              FileManager.default.temporaryDirectory.resolvingSymlinksInPath().path,
            url.lastPathComponent.hasPrefix("capture-"), url.pathExtension == "mov",
            FileManager.default.isReadableFile(atPath: url.path) else {
        throw CaptureKitError.sessionFailed("无法读取录像原片")
      }
      var status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      if status == .notDetermined {
        status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
      }
      guard status == .authorized || status == .limited else {
        throw CaptureKitError.sessionFailed("未获准添加到系统相册")
      }
      // 保留临时文件，直到 Photos 完成原片复制，再由 JS 清理。
      try await PHPhotoLibrary.shared().performChanges {
        PHAssetCreationRequest.forAsset().addResource(with: .video, fileURL: url, options: nil)
      }
    }

    View(CapturePreviewView.self) {
      Events(
        "onReady",
        "onFormatChanged",
        "onRecordingStarted",
        "onRecordingTick",
        "onRecordingFinished",
        "onRecordingFailed",
        "onError",
        "onTilt"
      )

      Prop("position") { (view: CapturePreviewView, position: String?) in
        view.setPosition(position ?? "back")
      }

      AsyncFunction("startRecording") { (view: CapturePreviewView, recordingId: String, formatId: String?) in
        try view.startRecording(recordingId: recordingId, formatId: formatId)
      }

      AsyncFunction("stopRecording") { (view: CapturePreviewView, recordingId: String) in
        view.stopRecording(recordingId: recordingId)
      }

      AsyncFunction("isRecording") { (view: CapturePreviewView, recordingId: String) -> Bool in
        return view.isRecording(recordingId: recordingId)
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

  private static func requestAccess(_ mediaType: AVMediaType) async -> Bool {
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
