import Cocoa
import UniformTypeIdentifiers
import WebKit

final class Bridge: NSObject, WKScriptMessageHandler {
  weak var webView: WKWebView?
  weak var window: NSWindow?
  var onAppExit: (() -> Bool)?
  let sidecar: Sidecar
  let bookmarks: BookmarkStore
  private var queuedEmits: [(String, String)] = []
  private var flushScheduled = false
  private var lastDirectEndpointEvent: Data?
  private var inFlightRpcIds = Set<String>()

  init(sidecar: Sidecar, bookmarks: BookmarkStore) {
    self.sidecar = sidecar
    self.bookmarks = bookmarks
    super.init()
    sidecar.onMessage = { [weak self] object, line in self?.forward(object, line) }
    sidecar.onTermination = { [weak self] status in
      guard let self else { return }
      let pending = Array(self.inFlightRpcIds)
      self.inFlightRpcIds.removeAll()
      for rid in pending {
        let failure: [String: Any] = [
          "id": rid,
          "result": [
            "ok": false,
            "code": "SIDECAR_EXITED",
            "message": "The Ferry background process exited unexpectedly."
          ]
        ]
        if let data = try? JSONSerialization.data(withJSONObject: failure) {
          self.emit("rpc_reply", json: data)
        }
      }
      self.emit("extClientDisconnect", json: Data("\"js.ferry.sidecar\"".utf8))
      let payload = (try? JSONSerialization.data(withJSONObject: ["status": status])) ?? Data("{}".utf8)
      self.emit("sidecar:exit", json: payload)
    }
  }

  private func forward(_ object: [String: Any], _ line: Data) {
    if let rid = object["id"], object["result"] != nil || object["error"] != nil {
      inFlightRpcIds.remove(String(describing: rid))
      if object["result"] == nil, let err = object["error"] {
        let message = (err as? String) ?? String(describing: err)
        let normalized: [String: Any] = [
          "id": rid,
          "result": [
            "ok": false,
            "code": "SIDECAR_ERROR",
            "message": message
          ]
        ]
        if let data = try? JSONSerialization.data(withJSONObject: normalized) {
          emit("rpc_reply", json: data)
          return
        }
      }
      emit("rpc_reply", json: line)
    } else if let channel = object["event"] as? String {
      let detail: [String: Any] = ["channel": channel, "payload": object["payload"] ?? NSNull()]
      if let data = try? JSONSerialization.data(withJSONObject: detail) {
        if channel == "sidecar:directEndpoint" {
          lastDirectEndpointEvent = data
        }
        emit("rpc_event", json: data)
      }
    }
  }

  func emit(_ event: String, json: Data) {
    dispatchPrecondition(condition: .onQueue(.main))
    let body = String(data: json, encoding: .utf8) ?? "null"
    queuedEmits.append((event, body))
    if !flushScheduled {
      flushScheduled = true
      DispatchQueue.main.async { [weak self] in self?.flushEmits() }
    }
  }

  private func flushEmits() {
    flushScheduled = false
    guard !queuedEmits.isEmpty else { return }
    let batchCount = min(queuedEmits.count, 256)
    let batch = queuedEmits.prefix(batchCount)
    queuedEmits.removeFirst(batchCount)
    if !queuedEmits.isEmpty {
      flushScheduled = true
      DispatchQueue.main.async { [weak self] in self?.flushEmits() }
    }
    if batch.count == 1, let first = batch.first {
      webView?.evaluateJavaScript("window.__ferryNative&&window.__ferryNative.emit(\(literal(first.0)),\(first.1))", completionHandler: nil)
      return
    }
    let items = batch.map { "{\"event\":\(literal($0.0)),\"detail\":\($0.1)}" }.joined(separator: ",")
    webView?.evaluateJavaScript("(function(b){var n=window.__ferryNative;if(!n)return;if(n.emitBatch){n.emitBatch(b);return}for(var i=0;i<b.length;i++)n.emit(b[i].event,b[i].detail)})([\(items)])", completionHandler: nil)
  }

  private func literal(_ s: String) -> String {
    let data = try? JSONSerialization.data(withJSONObject: [s])
    let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
    return String(text.dropFirst().dropLast())
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame,
          message.frameInfo.securityOrigin.protocol == "ferry",
          message.frameInfo.securityOrigin.host == "app" else { return }
    guard let body = message.body as? [String: Any],
          let id = body["id"] as? Int, let op = body["op"] as? String else { return }
    let args = body["args"] as? [String: Any] ?? [:]
    handle(op, args) { [weak self] result, error in self?.reply(id, result, error) }
  }

  private func reply(_ id: Int, _ result: Any?, _ error: String?) {
    let payload: Any = result ?? NSNull()
    let json = (try? JSONSerialization.data(withJSONObject: [payload], options: [])).flatMap { String(data: $0, encoding: .utf8) } ?? "[null]"
    let value = String(json.dropFirst().dropLast())
    let err = error.map { literal($0) } ?? "undefined"
    webView?.evaluateJavaScript("window.__ferryNative&&window.__ferryNative.reply(\(id),\(value),\(err))", completionHandler: nil)
  }

  private func handle(_ op: String, _ args: [String: Any], _ done: @escaping (Any?, String?) -> Void) {
    let win = window
    switch op {
    case "init":
      inFlightRpcIds.removeAll()
      done(nil, nil)
      DispatchQueue.main.async { [weak self] in
        guard let self, self.sidecar.isRunning else { return }
        self.emit("sidecar:ready", json: Data("{}".utf8))
        if let endpoint = self.lastDirectEndpointEvent {
          self.emit("rpc_event", json: endpoint)
        }
      }
    case "stats":
      done(["loaded": ["js.ferry.sidecar"], "connected": sidecar.isRunning ? ["js.ferry.sidecar"] : []], nil)
    case "sidecar":
      guard let event = args["event"] as? String else { return done(nil, "bad event") }
      guard sidecar.isRunning else { return done(nil, "The Ferry background process is not running.") }
      let data = args["data"] as? [String: Any] ?? [:]
      if event == "rpc_invoke", let rid = data["id"] {
        let key = String(describing: rid)
        inFlightRpcIds.insert(key)
        let sent = sidecar.send(["id": rid, "channel": data["channel"] ?? "", "args": data["args"] ?? []])
        if !sent {
          inFlightRpcIds.remove(key)
          return done(nil, "Failed to send request to Ferry background process.")
        }
      } else if event == "rpc_send" {
        let sent = sidecar.send(["type": "send", "channel": data["channel"] ?? "", "payload": data["payload"] ?? NSNull()])
        if !sent {
          return done(nil, "Failed to send message to Ferry background process.")
        }
      }
      done(nil, nil)
    case "window.minimize": win?.miniaturize(nil); done(nil, nil)
    case "window.isMinimized": done(win?.isMiniaturized ?? false, nil)
    case "window.maximize": if win?.isZoomed == false { win?.zoom(nil) }; done(nil, nil)
    case "window.unmaximize": if win?.isZoomed == true { win?.zoom(nil) }; done(nil, nil)
    case "window.isMaximized": done(win?.isZoomed ?? false, nil)
    case "window.setFullScreen": if win?.styleMask.contains(.fullScreen) == false { win?.toggleFullScreen(nil) }; done(nil, nil)
    case "window.exitFullScreen": if win?.styleMask.contains(.fullScreen) == true { win?.toggleFullScreen(nil) }; done(nil, nil)
    case "window.isFullScreen": done(win?.styleMask.contains(.fullScreen) ?? false, nil)
    case "window.show": win?.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true); done(nil, nil)
    case "window.setTitle": win?.title = (args["title"] as? String) ?? "Ferry"; done(nil, nil)
    case "window.getPosition":
      let f = win?.frame ?? .zero
      done(["x": Int(f.origin.x), "y": Int(f.origin.y)], nil)
    case "window.getSize":
      let f = win?.frame ?? .zero
      done(["width": Int(f.width), "height": Int(f.height)], nil)
    case "window.setSize":
      if var f = win?.frame {
        if let w = args["width"] as? Double { f.size.width = max(1, w) }
        if let h = args["height"] as? Double { f.size.height = max(1, h) }
        win?.setFrame(f, display: true)
      }
      done(nil, nil)
    case "window.move":
      if let x = args["x"] as? Double, let y = args["y"] as? Double { win?.setFrameOrigin(NSPoint(x: x, y: y)) }
      done(nil, nil)
    case "app.exit":
      done(nil, nil)
      if onAppExit?() != true {
        NSApp.terminate(nil)
      }
    case "dialog.open": Dialogs.open(args, folders: false, window: win, store: bookmarks) { done($0, nil) }
    case "dialog.folder": Dialogs.open(args, folders: true, window: win, store: bookmarks) { done($0.first ?? "", nil) }
    case "dialog.save": Dialogs.save(args, window: win, store: bookmarks) { done($0, nil) }
    case "clipboard.readText": done(NSPasteboard.general.string(forType: .string) ?? "", nil)
    case "openExternal":
      guard let rawURL = args["url"] as? String,
            let components = URLComponents(string: rawURL),
            components.scheme?.lowercased() == "https",
            let host = components.host, !host.isEmpty,
            let url = components.url else {
        done(nil, "Only absolute HTTPS URLs can be opened")
        return
      }
      guard NSWorkspace.shared.open(url) else {
        done(nil, "Could not open the external URL")
        return
      }
      done(nil, nil)
    case "path.get":
      let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first?.path ?? ""
      done(dir, nil)
    case "log": done(nil, nil)
    default: done(nil, "Unknown native op: \(op)")
    }
  }
}

enum Dialogs {
  private static func allowedTypes(from args: [String: Any]) -> [UTType] {
    guard let filters = args["filters"] as? [[String: Any]] else { return [] }
    var types: [UTType] = []
    for filter in filters {
      guard let extensions = filter["extensions"] as? [String] else { continue }
      for raw in extensions {
        let ext = raw.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "."))
        if ext.isEmpty || ext == "*" { return [] }
        if let type = UTType(filenameExtension: ext) {
          types.append(type)
        }
      }
    }
    return types
  }

  static func open(_ args: [String: Any], folders: Bool, window: NSWindow?, store: BookmarkStore, _ done: @escaping ([String]) -> Void) {
    let panel = NSOpenPanel()
    panel.title = (args["title"] as? String) ?? ""
    panel.canChooseDirectories = folders
    panel.canChooseFiles = !folders
    panel.allowsMultipleSelection = (args["multiSelections"] as? Bool) ?? false
    if !folders {
      let types = allowedTypes(from: args)
      if !types.isEmpty { panel.allowedContentTypes = types }
    }
    if let path = args["defaultPath"] as? String, !path.isEmpty { panel.directoryURL = URL(fileURLWithPath: path) }
    let finish: (NSApplication.ModalResponse) -> Void = { response in
      guard response == .OK else { return done([]) }
      panel.urls.forEach(store.remember)
      done(panel.urls.map { $0.path })
    }
    if let window { panel.beginSheetModal(for: window, completionHandler: finish) } else { finish(panel.runModal()) }
  }

  static func save(_ args: [String: Any], window: NSWindow?, store: BookmarkStore, _ done: @escaping (String) -> Void) {
    let panel = NSSavePanel()
    panel.title = (args["title"] as? String) ?? ""
    let types = allowedTypes(from: args)
    if !types.isEmpty { panel.allowedContentTypes = types }
    if let path = args["defaultPath"] as? String, !path.isEmpty {
      let url = URL(fileURLWithPath: path)
      panel.directoryURL = url.deletingLastPathComponent()
      panel.nameFieldStringValue = url.lastPathComponent
    }
    let finish: (NSApplication.ModalResponse) -> Void = { response in
      guard response == .OK, let url = panel.url else { return done("") }
      store.remember(url)
      done(url.path)
    }
    if let window { panel.beginSheetModal(for: window, completionHandler: finish) } else { finish(panel.runModal()) }
  }
}
