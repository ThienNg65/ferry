import Cocoa
import Darwin

signal(SIGPIPE, SIG_IGN)

let application = NSApplication.shared
application.setActivationPolicy(.regular)
let delegate = AppDelegate()
application.delegate = delegate
application.run()
