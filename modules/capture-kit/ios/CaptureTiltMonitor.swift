import CoreMotion
import Foundation

/// 用 CoreMotion 的 roll 角度给 RN 画水平仪。只在相机页可见时更新，避免后台耗电。
final class CaptureTiltMonitor {
  private let motionManager = CMMotionManager()
  private var lastEmit: TimeInterval = 0

  func start(onUpdate: @escaping (Double) -> Void) {
    guard motionManager.isDeviceMotionAvailable else { return }
    motionManager.deviceMotionUpdateInterval = 0.05
    motionManager.startDeviceMotionUpdates(to: .main) { [weak self] motion, _ in
      guard let self, let motion else { return }
      let now = Date().timeIntervalSince1970
      if now - self.lastEmit < 0.1 {
        return
      }
      self.lastEmit = now
      let degrees = motion.attitude.roll * 180.0 / Double.pi
      onUpdate(degrees)
    }
  }

  func stop() {
    motionManager.stopDeviceMotionUpdates()
  }

  deinit {
    stop()
  }
}
