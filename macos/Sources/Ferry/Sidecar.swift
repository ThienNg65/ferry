import Foundation
import Darwin

/// Runs the Node sidecar over stdio. Replies and pushed events are delivered line by line.
final class Sidecar {
  private let process = Process()
  private let stdin = Pipe()
  private let stdout = Pipe()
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
  /// Called on the main queue when the child process exits.
  var onTermination: ((Int32) -> Void)?
  /// Called on the main queue with each decoded JSON line.
  var onMessage: (([String: Any], Data) -> Void)?

  func start(node: URL, script: URL, dataDir: String, key: Data) throws {
    process.executableURL = node
    process.arguments = [script.path]
    process.standardInput = stdin
    process.standardOutput = stdout
    process.standardError = FileHandle.nullDevice
    var env = ProcessInfo.processInfo.environment
    env["FERRY_PACKAGED"] = "1"
    let hasMasReceipt = Bundle.main.appStoreReceiptURL.map { FileManager.default.fileExists(atPath: $0.path) } ?? false
    if env["APP_SANDBOX_CONTAINER_ID"] != nil || hasMasReceipt {
      env["FERRY_DISTRIBUTION"] = "mas"
      // The sandbox home is the empty app container; start the local pane somewhere useful.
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

  func send(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
    queue.async { [stdin] in
      try? stdin.fileHandleForWriting.write(contentsOf: data + Data([10]))
    }
  }

  /// Requests a graceful exit, then escalates within a bounded time.
  func shutdown(gracePeriod: TimeInterval = 2.5) {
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
      if termination.wait(timeout: .now() + 1) == .timedOut {
        let pid = process.processIdentifier
        if pid > 0 {
          _ = kill(pid, SIGKILL)
          _ = termination.wait(timeout: .now() + 1)
        }
      }
    }
    closeOutput()
  }

  private func closeOutput() {
    stdout.fileHandleForReading.readabilityHandler = nil
    try? stdout.fileHandleForReading.close()
  }

  private func consume(_ chunk: Data) {
    buffer.append(chunk)
    while let newline = buffer.firstIndex(of: 10) {
      let line = buffer.subdata(in: buffer.startIndex..<newline)
      buffer.removeSubrange(buffer.startIndex...newline)
      guard !line.isEmpty,
            let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
      DispatchQueue.main.async { [weak self] in self?.onMessage?(object, line) }
    }
  }
}
