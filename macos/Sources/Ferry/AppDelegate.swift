import Cocoa
import Security
import WebKit

private final class ReloadGuard {
  private var lastReload: Date?
  private let cooldown: TimeInterval = 30

  func allow(now: Date = Date()) -> Bool {
    if let lastReload, now.timeIntervalSince(lastReload) < cooldown {
      return false
    }
    lastReload = now
    return true
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
  private var window: NSWindow?
  private var webView: DropWebView?
  private let sidecar = Sidecar()
  private var bridge: Bridge?
  private var bookmarks: BookmarkStore?
  private var activityToken: NSObjectProtocol?
  private let reloadGuard = ReloadGuard()
  private var restored: [String] = []
  private var lastZoomed = false
  private var closeRequested = false
  private var terminateRequested = false
  private var awaitingTerminateReply = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    MainMenu.install()
    guard let res = ResourceLocator.resolve() else { fail("Ferry resources are missing."); return }
    guard let key = loadMasterKey() else { return }

    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("Ferry")
    try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)

    let store = BookmarkStore(directory: support)
    bookmarks = store
    restored = store.restoreAll()
    let bridge = Bridge(sidecar: sidecar, bookmarks: store)
    self.bridge = bridge
    let config = WKWebViewConfiguration()
    config.userContentController.add(bridge, name: "ferry")
    config.setURLSchemeHandler(AppSchemeHandler(root: res.rendererDir), forURLScheme: "ferry")
    let webView = DropWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
    webView.bookmarks = store
    webView.navigationDelegate = self
    webView.uiDelegate = self
    #if FERRY_ENABLE_DEV_HOOKS
    if #available(macOS 13.3, *) { webView.isInspectable = ProcessInfo.processInfo.environment["FERRY_OUT"] != nil }
    #endif
    self.webView = webView

    let window = NSWindow(
      contentRect: webView.frame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Ferry"
    window.contentView = webView
    window.center()
    window.setFrameAutosaveName("FerryMainWindow")
    window.delegate = self
    self.window = window

    bridge.webView = webView
    bridge.window = window
    bridge.onAppExit = { [weak self] in self?.handleAppExit() ?? false }

    do {
      try sidecar.start(node: res.nodeBinary, script: res.sidecarScript, dataDir: support.path, key: key)
    } catch {
      fail("Could not start the Ferry sidecar: \(error.localizedDescription)"); return
    }

    activityToken = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiatedAllowingIdleSystemSleep, .suddenTerminationDisabled],
      reason: "Active SSH/SFTP sessions and background sidecar"
    )

    webView.load(URLRequest(url: URL(string: "ferry://app/index.html")!))
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    #if FERRY_ENABLE_DEV_HOOKS
    if ProcessInfo.processInfo.environment["FERRY_SELFTEST"] != nil {
      let env = ProcessInfo.processInfo.environment
      let dir = env["FERRY_SELFTEST_LIST"] ?? support.path
      let f = dir + "/file1.txt"
      var msg = "PARENT restored=\(restored)"
      do { let d = try Data(contentsOf: URL(fileURLWithPath: f)); msg += " read=\(d.count)" } catch { msg += " readError=\(error)" }
      msg += " ls=\((try? FileManager.default.contentsOfDirectory(atPath: dir).count) ?? -1)"
      FileHandle.standardError.write(Data((msg + "\n").utf8))
      let openPathURL: URL? = env["FERRY_SELFTEST_OPEN_PATH"] == nil
        ? nil
        : FileManager.default.temporaryDirectory
          .appendingPathComponent("ferry-open-path-smoke-\(ProcessInfo.processInfo.processIdentifier).txt")
      if let openPathURL = openPathURL {
        FileHandle.standardError.write(Data("SELFTEST openPathTarget=\(openPathURL.path)\n".utf8))
      }
      var openPathError: String?
      if let openPathURL = openPathURL {
        do {
          try Data("Ferry external-editor smoke test\n".utf8).write(to: openPathURL, options: .atomic)
        } catch {
          openPathError = error.localizedDescription
        }
      }
      runSelfTest(defaultListPath: support.path, openPath: openPathURL?.path, openPathError: openPathError)
    }
    #endif
  }

  #if FERRY_ENABLE_DEV_HOOKS
  private func runSelfTest(defaultListPath: String, openPath: String?, openPathError: String?) {
    FileHandle.standardError.write(Data("SELFTEST armed\n".utf8))
    DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [self] in
      FileHandle.standardError.write(Data("SELFTEST fire\n".utf8))
      let env = ProcessInfo.processInfo.environment
      let pick = env["FERRY_SELFTEST_PICK"] != nil
      let list = env["FERRY_SELFTEST_LIST"] ?? defaultListPath
      let openPathTest = openPath.map { path in
        "try { r.openPath = await window.api.invoke('edit:openLocal', \(String(reflecting: path))) } catch (e) { r.openPathError = String(e) }"
      } ?? openPathError.map { error in
        "r.openPathError = \(String(reflecting: error))"
      } ?? ""
      let js = """
      return (async () => {
        const r = { api: typeof window.api, text: document.body.innerText.slice(0, 120) }
        let path = \(String(reflecting: list))
        if (\(pick)) {
          const picked = await window.api.invoke('dialog:pickFolder')
          r.picked = JSON.stringify(picked)
          path = picked?.data ?? picked
        }
        try { r.list = JSON.stringify(await window.api.invoke('fs:local:list', path)).slice(0, 200) } catch (e) { r.listError = String(e) }
        try { r.update = JSON.stringify(await window.api.invoke('update:getStatus')).slice(0, 200) } catch (e) { r.updateError = String(e) }
        \(openPathTest)
        return JSON.stringify(r)
      })()
      """
      let custom = env["FERRY_SELFTEST_JS"]
      self.webView?.callAsyncJavaScript(custom ?? js, in: nil, in: .page) { result in
        FileHandle.standardError.write(Data("SELFTEST \(result)\n".utf8))
      }
    }
  }
  #endif

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }
    let scheme = url.scheme?.lowercased()
    if (scheme == "ferry" && url.host == "app") || url.absoluteString == "about:blank" || scheme == "blob" {
      decisionHandler(.allow)
      return
    }
    if scheme == "https", let host = url.host, !host.isEmpty {
      NSWorkspace.shared.open(url)
    }
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = navigationAction.request.url,
       url.scheme?.lowercased() == "https",
       let host = url.host, !host.isEmpty {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if reloadGuard.allow() {
      webView.load(URLRequest(url: URL(string: "ferry://app/index.html")!))
    } else {
      renderRecoveryPage(in: webView, reason: "The Ferry interface process exited repeatedly.")
    }
  }

  private func shouldIgnoreNavigationError(_ error: Error) -> Bool {
    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return true }
    if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return true }
    if let failingURL = nsError.userInfo[NSURLErrorFailingURLErrorKey] as? URL,
       !(failingURL.scheme?.lowercased() == "ferry" && failingURL.host == "app") {
      return true
    }
    return false
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if shouldIgnoreNavigationError(error) { return }
    renderRecoveryPage(in: webView, reason: error.localizedDescription)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if shouldIgnoreNavigationError(error) { return }
    renderRecoveryPage(in: webView, reason: error.localizedDescription)
  }

  private func renderRecoveryPage(in webView: WKWebView, reason: String) {
    let escaped = reason
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    let html = """
    <!doctype html>
    <html>
    <head><meta charset="utf-8"><title>Ferry Recovery</title>
    <style>
      body { font-family: -apple-system, sans-serif; background: #14161a; color: #e6e8ec; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
      main { max-width: 420px; text-align: center; padding: 24px; }
      p { color: #a0a7b4; line-height: 1.5; }
      button { margin-top: 16px; padding: 8px 18px; border-radius: 6px; border: none; background: #3b82f6; color: #fff; font-size: 14px; cursor: pointer; }
    </style></head>
    <body><main>
      <h2>Ferry needs to reload</h2>
      <p>\(escaped)</p>
      <button onclick="location.href='ferry://app/index.html'">Reload Ferry</button>
    </main></body>
    </html>
    """
    webView.loadHTMLString(html, baseURL: URL(string: "ferry://app/"))
  }

  private func loadMasterKey() -> Data? {
    while true {
      switch MasterKey.load() {
      case .success(let key):
        return key
      case .failure(.accessDenied):
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Keychain access is required to unlock your saved servers"
        alert.informativeText = "After updating Ferry, macOS asks you to approve access to the Ferry Keychain item (\"Ferry Credential Vault Key\" or \"js.ferry.app\"). Click Retry, then choose \"Always Allow\" in the macOS Keychain prompt so Ferry can decrypt your saved credentials."
        alert.addButton(withTitle: "Retry")
        alert.addButton(withTitle: "Quit")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn {
          continue
        }
        NSApp.terminate(nil)
        return nil
      case .failure(.invalidKeyLength(let length)):
        fail("The Ferry Keychain item has an unexpected length (\(length) bytes).")
        return nil
      case .failure(.randomFailed(let status)):
        fail(keychainFailureMessage("Could not generate a Ferry Keychain key", status: status))
        return nil
      case .failure(.keychainError(let status)):
        fail(keychainFailureMessage("Could not open the Ferry key in the Keychain", status: status))
        return nil
      }
    }
  }

  private func keychainFailureMessage(_ prefix: String, status: OSStatus) -> String {
    if let message = SecCopyErrorMessageString(status, nil) as String? {
      return "\(prefix) (\(status): \(message))."
    }
    return "\(prefix) (OSStatus \(status))."
  }

  private func fail(_ message: String) {
    let alert = NSAlert()
    alert.messageText = "Ferry cannot start"
    alert.informativeText = message
    NSApp.activate(ignoringOtherApps: true)
    alert.runModal()
    NSApp.terminate(nil)
  }

  private func handleAppExit() -> Bool {
    closeRequested = true
    if awaitingTerminateReply {
      awaitingTerminateReply = false
      NSApp.reply(toApplicationShouldTerminate: true)
      return true
    }
    return false
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if closeRequested || bridge == nil {
      return true
    }
    closeRequested = true
    bridge?.emit("windowClose", json: Data("null".utf8))
    DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak self, weak sender] in
      guard let self, let sender, !self.terminateRequested else { return }
      sender.close()
    }
    return false
  }

  func windowWillMiniaturize(_ notification: Notification) {
    bridge?.emit("windowMinimize", json: Data("null".utf8))
  }

  func windowDidDeminiaturize(_ notification: Notification) {
    bridge?.emit("windowRestore", json: Data("null".utf8))
  }

  func windowDidEnterFullScreen(_ notification: Notification) {
    bridge?.emit("windowFullScreenEnter", json: Data("null".utf8))
  }

  func windowDidExitFullScreen(_ notification: Notification) {
    bridge?.emit("windowFullScreenExit", json: Data("null".utf8))
  }

  func windowDidResize(_ notification: Notification) {
    guard let window, !window.styleMask.contains(.fullScreen) else { return }
    let zoomed = window.isZoomed
    guard zoomed != lastZoomed else { return }
    lastZoomed = zoomed
    bridge?.emit(zoomed ? "windowMaximize" : "windowRestore", json: Data("null".utf8))
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if bridge == nil || !sidecar.isRunning || terminateRequested || closeRequested {
      return .terminateNow
    }
    terminateRequested = true
    closeRequested = true
    awaitingTerminateReply = true
    bridge?.emit("windowClose", json: Data("null".utf8))
    DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak self] in
      _ = self?.handleAppExit()
    }
    return .terminateLater
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func applicationWillTerminate(_ notification: Notification) {
    webView?.configuration.userContentController.removeScriptMessageHandler(forName: "ferry")
    sidecar.shutdown()
    bookmarks?.stopAll()
    if let token = activityToken {
      ProcessInfo.processInfo.endActivity(token)
      activityToken = nil
    }
  }
}
