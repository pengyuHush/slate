import CoreMedia

enum CaptureChecks {
  // 逐区间匹配。59.94 / 29.97 只能用设备支持的帧时长，不能向上取整再写入。
  static func frameDuration(fps: Int, ranges: [(CMTime, CMTime)]) -> CMTime? {
    guard fps == 30 || fps == 60 else { return nil }
    let exact = CMTime(value: 1, timescale: CMTimeScale(fps))
    if ranges.contains(where: { supports(exact, min: $0.0, max: $0.1) }) { return exact }
    return ranges.compactMap { range -> CMTime? in
      let (fastest, slowest) = range
      guard supports(fastest, min: fastest, max: slowest),
            CMTimeCompare(fastest, exact) > 0, 1 / fastest.seconds >= Double(fps) - 0.5 else { return nil }
      return fastest
    }.min { CMTimeCompare($0, $1) < 0 }
  }

  static func supports(_ duration: CMTime, min: CMTime, max: CMTime) -> Bool {
    duration.isNumeric && min.isNumeric && max.isNumeric && min.value > 0 &&
      CMTimeCompare(duration, min) >= 0 && CMTimeCompare(duration, max) <= 0
  }

  static func warning(interrupted: Bool, durationMs: Int, hasVideo: Bool, hasAudio: Bool) -> String? {
    var warnings: [String] = []
    if interrupted { warnings.append("录制意外中断") }
    if durationMs <= 0 { warnings.append("视频时长异常") }
    if !hasVideo { warnings.append("未检测到有效画面") }
    if !hasAudio { warnings.append("未检测到有效音轨") }
    return warnings.isEmpty ? nil : warnings.joined(separator: "，") + "。原片可能无法正常播放。"
  }
}
