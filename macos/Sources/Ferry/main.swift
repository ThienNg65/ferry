import Cocoa
import Darwin

signal(SIGPIPE, SIG_IGN)
signal(SIGTERM, SIG_IGN)

let application = NSApplication.shared
application.setActivationPolicy(.regular)
let delegate = AppDelegate()
application.delegate = delegate

let sigtermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
sigtermSource.setEventHandler {
  application.terminate(nil)
}
sigtermSource.resume()

application.run()
