import Foundation
import Darwin

final class Sidecar {
  private let process = Process()
  private let stdin = Pipe()
  private let stdout = Pipe()
  private var stderrHandle: FileHandle?
  private let queue = DispatchQueue(label: "js.ferry.sidecar")
  private let termination = DispatchSemaphore(value: 0)
  private let stateLock = NSLock()
  private var buffer = Data()
  private var didTerminate = false
  private var _isRunning = false

  var isRunning: Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return _isRunning && !didTerminate
  }

  var onTermination: ((Int32) -> Void)?
  var onMessage: (([String: Any], Data) -> Void)?

  func start(node: URL, script: URL, dataDir: String, key: Data) throws {
    process.executableURL = node
    process.arguments = [script.path]
    process.standardInput = stdin
    process.standardOutput = stdout
    stderrHandle = Self.openStderrLog(in: dataDir)
    process.standardError = stderrHandle ?? FileHandle.nullDevice

    var env = ProcessInfo.processInfo.environment
    env["FERRY_PACKAGED"] = "1"
    let hasMasReceipt = Bundle.main.appStoreReceiptURL.map { FileManager.default.fileExists(atPath: $0.path) } ?? false
    if env["APP_SANDBOX_CONTAINER_ID"] != nil || hasMasReceipt {
      env["FERRY_DISTRIBUTION"] = "mas"
      if let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first {
        env["FERRY_DEFAULT_LOCAL_DIR"] = downloads.path
      }
    }
    process.environment = env
    process.terminationHandler = { [weak self] child in
      guard let self else { return }
      self.stateLock.lock()
      self._isRunning = false
      self.didTerminate = true
      self.stateLock.unlock()
      self.termination.signal()
      let status = child.terminationStatus
      DispatchQueue.main.async { [weak self] in self?.onTermination?(status) }
    }
    stdout.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let chunk = handle.availableData
      guard !chunk.isEmpty else {
        handle.readabilityHandler = nil
        try? handle.close()
        return
      }
      self?.queue.async { [weak self] in self?.consume(chunk) }
    }
    try process.run()
    stateLock.lock()
    if !didTerminate { _isRunning = true }
    stateLock.unlock()
    send(["type": "init", "key": key.base64EncodedString(), "dataDir": dataDir])
  }

  @discardableResult
  func send(_ object: [String: Any]) -> Bool {
    guard isRunning, let data = try? JSONSerialization.data(withJSONObject: object) else { return false }
    queue.async { [weak self, stdin] in
      do {
        try stdin.fileHandleForWriting.write(contentsOf: data + Data([10]))
      } catch {
        self?.stateLock.lock()
        self?._isRunning = false
        self?.stateLock.unlock()
      }
    }
    return true
  }

  func shutdown(gracePeriod: TimeInterval = 1.5) {
    stateLock.lock()
    let running = _isRunning && !didTerminate
    stateLock.unlock()
    guard running else {
      closeOutput()
      return
    }

    let data = try? JSONSerialization.data(withJSONObject: ["type": "shutdown"])
    queue.sync {
      if let data {
        try? stdin.fileHandleForWriting.write(contentsOf: data + Data([10]))
      }
      try? stdin.fileHandleForWriting.close()
    }

    if termination.wait(timeout: .now() + gracePeriod) == .timedOut {
      process.terminate()
      if termination.wait(timeout: .now() + 0.5) == .timedOut {
        let pid = process.processIdentifier
        if pid > 0 {
          _ = kill(pid, SIGKILL)
          _ = termination.wait(timeout: .now() + 0.5)
        }
      }
    }
    closeOutput()
  }

  private func closeOutput() {
    stdout.fileHandleForReading.readabilityHandler = nil
    try? stdout.fileHandleForReading.close()
    try? stderrHandle?.close()
    stderrHandle = nil
  }

  private func consume(_ chunk: Data) {
    buffer.append(chunk)
    var cursor = buffer.startIndex
    while let newline = buffer[cursor...].firstIndex(of: 10) {
      let line = Data(buffer[cursor..<newline])
      cursor = buffer.index(after: newline)
      guard !line.isEmpty,
            let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
      DispatchQueue.main.async { [weak self] in self?.onMessage?(object, line) }
    }
    if cursor == buffer.endIndex {
      buffer.removeAll(keepingCapacity: true)
    } else if cursor > buffer.startIndex {
      buffer.removeSubrange(buffer.startIndex..<cursor)
    }
  }

  private static func openStderrLog(in dataDir: String) -> FileHandle? {
    let url = URL(fileURLWithPath: dataDir).appendingPathComponent("sidecar.log")
    let fm = FileManager.default
    var shouldTruncate = false
    if let attrs = try? fm.attributesOfItem(atPath: url.path),
       let size = attrs[.size] as? NSNumber,
       size.int64Value > 2 * 1024 * 1024 {
      shouldTruncate = true
    } else if !fm.fileExists(atPath: url.path) {
      fm.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
    }
    guard let handle = try? FileHandle(forWritingTo: url) else { return nil }
    if shouldTruncate {
      try? handle.truncate(atOffset: 0)
    } else {
      _ = try? handle.seekToEnd()
    }
    return handle
  }
}
