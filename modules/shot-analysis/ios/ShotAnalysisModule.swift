import AVFoundation
import ExpoModulesCore
import UIKit

public final class ShotAnalysisModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ShotAnalysis")

    AsyncFunction("scan") { (uri: String) throws -> [Double] in
      try Self.scan(Self.asset(uri))
    }.runOnQueue(DispatchQueue.global(qos: .utility))

    AsyncFunction("preview") { (uri: String, ms: Double) throws -> String in
      let generator = AVAssetImageGenerator(asset: try Self.asset(uri))
      generator.appliesPreferredTrackTransform = true
      generator.maximumSize = CGSize(width: 192, height: 192)
      generator.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 1000)
      generator.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 1000)
      let frame = try generator.copyCGImage(at: CMTime(seconds: ms / 1000, preferredTimescale: 60000), actualTime: nil)
      guard let jpeg = UIImage(cgImage: frame).jpegData(compressionQuality: 0.75) else { throw Failure.decode }
      return "data:image/jpeg;base64," + jpeg.base64EncodedString()
    }
  }

  private enum Failure: Error { case decode, tooLong }

  private static func asset(_ uri: String) throws -> AVURLAsset {
    guard let url = URL(string: uri), url.isFileURL else { throw Failure.decode }
    return AVURLAsset(url: url)
  }

  private static func signature(_ image: CVPixelBuffer) throws -> [UInt8] {
    guard CVPixelBufferLockBaseAddress(image, .readOnly) == kCVReturnSuccess else { throw Failure.decode }
    defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
    guard let yBase = CVPixelBufferGetBaseAddressOfPlane(image, 0),
          let uvBase = CVPixelBufferGetBaseAddressOfPlane(image, 1) else { throw Failure.decode }
    let width = CVPixelBufferGetWidth(image)
    let height = CVPixelBufferGetHeight(image)
    let strideY = CVPixelBufferGetBytesPerRowOfPlane(image, 0)
    let strideUV = CVPixelBufferGetBytesPerRowOfPlane(image, 1)
    let luma = yBase.assumingMemoryBound(to: UInt8.self)
    let chroma = uvBase.assumingMemoryBound(to: UInt8.self)
    var result = [UInt8]()
    result.reserveCapacity(1728)
    for row in 0..<18 {
      let y = (2 * row + 1) * height / 36
      for col in 0..<32 {
        let x = (2 * col + 1) * width / 64
        let uv = y / 2 * strideUV + x / 2 * 2
        result.append(luma[y * strideY + x])
        result.append(chroma[uv])
        result.append(chroma[uv + 1])
      }
    }
    return result
  }

  private static func distance(_ a: [UInt8], _ b: [UInt8]) -> Double {
    guard !b.isEmpty else { return 0 }
    var sum = 0
    for i in a.indices {
      sum += abs(Int(a[i]) - Int(b[i])) * (i % 3 == 0 ? 2 : 1)
    }
    return Double(sum) / (32 * 18 * 4)
  }

  private static func scan(_ asset: AVAsset) throws -> [Double] {
    guard let track = asset.tracks(withMediaType: .video).first else { throw Failure.decode }
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    ])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw Failure.decode }
    reader.add(output)
    guard reader.startReading() else { throw Failure.decode }
    defer { reader.cancelReading() }
    var previous = [UInt8]()
    var older = [UInt8]()
    var samples = [Double]()
    while let sample = output.copyNextSampleBuffer() {
      let time = CMSampleBufferGetPresentationTimeStamp(sample).seconds
      guard time.isFinite, time >= 0 else { continue }
      guard let image = CMSampleBufferGetImageBuffer(sample) else { throw Failure.decode }
      let current = try signature(image)
      samples.append(time * 1000)
      samples.append(distance(current, previous))
      samples.append(distance(current, older))
      older = previous
      previous = current
      if samples.count > 540000 { throw Failure.tooLong }
    }
    guard reader.status == .completed else { throw Failure.decode }
    return samples
  }
}
