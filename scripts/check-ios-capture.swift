import CoreMedia

// 与 iPhone 应用编译同一份判断逻辑，无需连接摄像头。
@main
enum CheckIOSCapture {
  static func main() {
    let fps60 = CMTime(value: 1, timescale: 60)
    let fps30 = CMTime(value: 1, timescale: 30)
    let fps5994 = CMTime(value: 1001, timescale: 60000)
    let fps2997 = CMTime(value: 1001, timescale: 30000)
    let fps120 = CMTime(value: 1, timescale: 120)
    let ranges = [(fps60, fps30)]
    precondition(CaptureChecks.frameDuration(fps: 60, ranges: ranges) == fps60)
    precondition(CaptureChecks.frameDuration(fps: 30, ranges: ranges) == fps30)
    precondition(CaptureChecks.frameDuration(fps: 60, ranges: [(fps5994, fps30)]) == fps5994)
    precondition(CaptureChecks.frameDuration(fps: 30, ranges: [(fps2997, fps2997)]) == fps2997)
    precondition(CaptureChecks.frameDuration(fps: 60, ranges: [(fps5994, fps30), (fps60, fps60)]) == fps60)
    precondition(CaptureChecks.frameDuration(fps: 60, ranges: [(fps120, fps120), (fps30, fps30)]) == nil)
    precondition(CaptureChecks.frameDuration(fps: 30, ranges: [(fps60, fps60)]) == nil)
    precondition(CaptureChecks.frameDuration(fps: 30, ranges: [(.invalid, .invalid)]) == nil)
    precondition(!CaptureChecks.supports(fps60, min: fps5994, max: fps30))

    func warning(_ interrupted: Bool, _ ms: Int, _ video: Bool, _ audio: Bool) -> String? {
      CaptureChecks.warning(interrupted: interrupted, durationMs: ms, hasVideo: video, hasAudio: audio)
    }
    precondition(warning(false, 400, true, true) == nil)
    precondition(warning(true, 400, true, true) != nil)
    precondition(warning(false, 0, true, true) != nil)
    precondition(warning(false, 400, true, false)?.contains("音轨") == true)
    precondition(warning(false, 400, false, true)?.contains("画面") == true)
    print("iOS capture checks passed")
  }
}
