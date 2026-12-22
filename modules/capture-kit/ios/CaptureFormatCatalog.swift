import AVFoundation

struct CaptureFormatDescriptor {
  let id: String
  let width: Int
  let height: Int
  let fps: Int
  let frameDuration: CMTime
  let hdr: Bool
  let format: AVCaptureDevice.Format

  var payload: [String: Any] {
    return [
      "id": id,
      "width": width,
      "height": height,
      "fps": fps,
      "hdr": hdr
    ]
  }
}

enum CaptureFormatCatalog {
  /// 4K60 优先，其次 4K30、1080p60、1080p30。
  /// 只返回真正存在的档位；没有任何一档时返回空数组。
  static func availableFormats(for device: AVCaptureDevice) -> [CaptureFormatDescriptor] {
    var best: [String: CaptureFormatDescriptor] = [:]
    for format in device.formats {
      let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
      guard (size.width == 3840 && size.height == 2160) ||
            (size.width == 1920 && size.height == 1080) else { continue }
      let ranges = format.videoSupportedFrameRateRanges.map { ($0.minFrameDuration, $0.maxFrameDuration) }
      for fps in [60, 30] {
        guard let duration = CaptureChecks.frameDuration(fps: fps, ranges: ranges) else { continue }
        let id = "\(size.height)p\(fps)"
        if let existing = best[id], existing.hdr || !format.isVideoHDRSupported { continue }
        best[id] = CaptureFormatDescriptor(
          id: id, width: Int(size.width), height: Int(size.height), fps: fps,
          frameDuration: duration, hdr: format.isVideoHDRSupported, format: format
        )
      }
    }
    return ["2160p60", "2160p30", "1080p60", "1080p30"].compactMap { best[$0] }
  }

  static func backCameraFormatsPayload() -> [String: Any] {
    guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else {
      return ["formats": [], "defaultFormatId": NSNull()]
    }
    let formats = availableFormats(for: device)
    return [
      "formats": formats.map { $0.payload },
      "defaultFormatId": formats.first?.id ?? NSNull()
    ]
  }
}
