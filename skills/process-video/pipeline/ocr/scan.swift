// Native Apple Vision sidecar. Keep raw detections in private files; stdout is progress only.
import CoreML
import Darwin
import Foundation
import ImageIO
import Vision

struct Frame: Decodable {
    let frame: Int
    let path: String
}

enum ScanError: Error {
    case arguments, manifest, output, image
}

func loadManifest(_ path: String) throws -> [Frame] {
    let frames = try JSONDecoder().decode([Frame].self, from: Data(contentsOf: URL(fileURLWithPath: path)))
    guard !frames.isEmpty else { throw ScanError.manifest }
    var previous = -1
    for frame in frames {
        var directory: ObjCBool = false
        guard frame.frame > previous, !frame.path.isEmpty,
              FileManager.default.fileExists(atPath: frame.path, isDirectory: &directory),
              !directory.boolValue else { throw ScanError.manifest }
        previous = frame.frame
    }
    return frames
}

func checkOutput(_ path: String) throws {
    let parent = URL(fileURLWithPath: path).deletingLastPathComponent().path
    let attributes = try FileManager.default.attributesOfItem(atPath: parent)
    guard attributes[.type] as? FileAttributeType == .typeDirectory,
          (attributes[.posixPermissions] as? NSNumber)?.intValue == 0o700 else {
        throw ScanError.output
    }
    var info = stat()
    guard lstat(path, &info) != 0, errno == ENOENT else { throw ScanError.output }
}

func privateOutput(_ path: String) throws -> FileHandle {
    let descriptor = open(path, O_WRONLY | O_CREAT | O_EXCL, mode_t(0o600))
    guard descriptor >= 0 else { throw ScanError.output }
    return FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
}

func encode(_ value: [String: Any]) throws -> Data {
    var data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    data.append(0x0a)
    return data
}

func persist(_ handle: FileHandle, _ value: [String: Any]) throws {
    try handle.write(contentsOf: encode(value))
    try handle.synchronize()
}

func runScan() throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard arguments.count == 5, arguments[1] == "--results", arguments[3] == "--progress" else {
        throw ScanError.arguments
    }
    let frames = try loadManifest(arguments[0])
    let resultPath = arguments[2], progressPath = arguments[4]
    guard URL(fileURLWithPath: resultPath).resolvingSymlinksInPath() !=
          URL(fileURLWithPath: progressPath).resolvingSymlinksInPath() else { throw ScanError.output }
    try checkOutput(resultPath)
    try checkOutput(progressPath)
    let results = try privateOutput(resultPath)
    let progress = try privateOutput(progressPath)
    defer { try? results.close(); try? progress.close() }
    let started = ProcessInfo.processInfo.systemUptime
    var device = "automatic"
    var unboxedTokens = 0
    func report(_ stage: String, completed: Int = 0, frame: Int? = nil) throws {
        var event: [String: Any] = [
            "stage": stage, "completed": completed, "total": frames.count,
            "elapsedSeconds": ProcessInfo.processInfo.systemUptime - started,
            "backend": "apple-vision", "device": device,
            "unboxedTokens": unboxedTokens,
        ]
        if let frame {
            event["frame"] = frame
            event["videoSeconds"] = Double(frame) / 30
        }
        try persist(progress, event)
        try FileHandle.standardOutput.write(contentsOf: encode(event))
    }
    try report("models-loading")
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US"]
    request.usesLanguageCorrection = false
    request.minimumTextHeight = 0
    if #available(macOS 14.0, *) {
        for (stage, devices) in try request.supportedComputeStageDevices {
            if let gpu = devices.first(where: { if case .gpu = $0 { return true }; return false }) {
                request.setComputeDevice(gpu, for: stage)
                device = "gpu"
            }
        }
    }
    try report("models-ready")
    for (index, frame) in frames.enumerated() {
        try autoreleasepool {
            let url = URL(fileURLWithPath: frame.path)
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
                  image.width == 1080, image.height == 1920 else { throw ScanError.image }
            try VNImageRequestHandler(cgImage: image, orientation: .up).perform([request])
            let rows: [[String: Any]] = (request.results ?? []).flatMap { observation -> [[String: Any]] in
                guard let candidate = observation.topCandidates(1).first,
                      candidate.confidence.isFinite, candidate.confidence >= 0.3,
                      !candidate.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
                let tokens = candidate.string.split(whereSeparator: { $0.isWhitespace })
                return tokens.compactMap { token -> [String: Any]? in
                    let tokenBox = try? candidate.boundingBox(for: token.startIndex..<token.endIndex)
                    // Never widen one token to a line containing other URLs.
                    guard let bounds = tokenBox?.boundingBox ?? (tokens.count == 1 ? observation.boundingBox : nil) else {
                        unboxedTokens += 1
                        return nil
                    }
                    let box = [max(0, min(1080, bounds.minX * 1080)),
                               max(0, min(1920, (1 - bounds.maxY) * 1920)),
                               max(0, min(1080, bounds.maxX * 1080)),
                               max(0, min(1920, (1 - bounds.minY) * 1920))]
                    guard box.allSatisfy({ $0.isFinite }), box[2] > box[0], box[3] > box[1] else {
                        unboxedTokens += 1
                        return nil
                    }
                    return ["text": String(token), "score": candidate.confidence, "box": box]
                }
            }
            try persist(results, ["frame": frame.frame, "rows": rows])
            try report("ocr", completed: index + 1, frame: frame.frame)
        }
    }
}

do {
    try runScan()
} catch {
    // Framework errors can contain recognized text or paths. Never echo them.
    FileHandle.standardError.write(Data("OCR scan failed; completed records retained\n".utf8))
    exit(1)
}
