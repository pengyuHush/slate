import AVFoundation

struct CaptureFormatDescriptor {
  let id: String
  let width: Int
  let height: Int
  let fps: Int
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
    var best: [String: AVCaptureDevice.Format] = [:]

    for format in device.formats {
      let dimensions = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
      let maxRate = format.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0
      let is4K = dimensions.width == 3840 && dimensions.height == 2160
      let is1080p = dimensions.width == 1920 && dimensions.height == 1080

      let id: String?
      if is4K && maxRate >= 59.5 {
        id = "2160p60"
      } else if is4K && maxRate >= 29.5 {
        id = "2160p30"
      } else if is1080p && maxRate >= 59.5 {
        id = "1080p60"
      } else if is1080p && maxRate >= 29.5 {
        id = "1080p30"
      } else {
        id = nil
      }

      guard let id else { continue }
      // 同一档位有 HDR 和非 HDR 两个 format 时，优先保留 HDR。4K60 的优先顺序不受影响。
      if let existing = best[id] {
        if format.isVideoHDRSupported && !existing.isVideoHDRSupported {
          best[id] = format
        }
      } else {
        best[id] = format
      }
    }

    return ["2160p60", "2160p30", "1080p60", "1080p30"].compactMap { id in
      guard let format = best[id] else { return nil }
      let is4K = id.hasPrefix("2160")
      return CaptureFormatDescriptor(
        id: id,
        width: is4K ? 3840 : 1920,
        height: is4K ? 2160 : 1080,
        fps: id.hasSuffix("60") ? 60 : 30,
        hdr: format.isVideoHDRSupported,
        format: format
      )
    }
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
