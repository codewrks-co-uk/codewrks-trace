import Cocoa
import Foundation

/// CODEWRKS Trace — native macOS controller.
/// Live mode (default) shows ONLY real traffic from MCP servers you have connected; it never starts or
/// substitutes demo data. Demo mode is a separate, explicitly labelled synthetic session.
/// All configuration changes go through the `trace setup` / `trace undo` CLI (preview, backup, undo).
final class TraceAppDelegate: NSObject, NSApplicationDelegate {
    private enum Mode { case live, demo }

    private var window: NSWindow!
    private var modeControl: NSSegmentedControl!
    private var bannerLabel: NSTextField!
    private var statusLabel: NSTextField!
    private var connectButton: NSButton!
    private var openButton: NSButton!
    private var disconnectButton: NSButton!
    private var quitButton: NSButton!

    private var mode: Mode = .live
    private var pollTimer: Timer?
    private var polling = false

    // Demo process (only ever started in Demo mode)
    private var demoProcess: Process?
    private var demoStdin: Pipe?
    private var demoStdoutBuffer = ""
    private var demoPort: Int = 0
    private var demoReady = false
    private var isQuitting = false

    // Connect-dialog state
    private var detectedClients: [[String: Any]] = []
    private var clientPopup: NSPopUpButton?
    private var serverPopup: NSPopUpButton?

    private let repoPath = (Bundle.main.object(forInfoDictionaryKey: "CWTraceRepoPath") as? String) ?? ""
    private var cliPath: String { "\(repoPath)/dist/cli.js" }

    // MARK: Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        setupWindow()
        applyMode(.live)
        pollTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in self?.refreshLiveStatus() }
        refreshLiveStatus()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window?.makeKeyAndOrderFront(nil)
        onOpenDashboard()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationWillTerminate(_ notification: Notification) {
        isQuitting = true
        stopDemo()
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Dashboard", action: #selector(onOpenDashboard), keyEquivalent: "")
        menu.addItem(withTitle: "Connect MCP Server…", action: #selector(onConnect), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Quit", action: #selector(onQuit), keyEquivalent: "")
        return menu
    }

    // MARK: Node + CLI helpers

    private func resolveNodeBinary() -> String? {
        let fm = FileManager.default
        let direct = [
            "/opt/homebrew/bin/node", "/usr/local/bin/node",
            "\(NSHomeDirectory())/.volta/bin/node", "\(NSHomeDirectory())/.fnm/current/bin/node",
        ]
        for p in direct where fm.isExecutableFile(atPath: p) { return p }
        for root in ["/opt/homebrew/Cellar/node", "\(NSHomeDirectory())/.nvm/versions/node"] {
            if let vs = try? fm.contentsOfDirectory(atPath: root).sorted().reversed() {
                for v in vs {
                    let p = "\(root)/\(v)/bin/node"
                    if fm.isExecutableFile(atPath: p) { return p }
                }
            }
        }
        return nil
    }

    private func childEnvironment() -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        return env
    }

    /// Runs `node dist/cli.js <args>` off the main thread. Never inherits a terminal; output is returned, not logged.
    private func runCLI(_ args: [String], completion: @escaping (Int32, String, String) -> Void) {
        guard let node = resolveNodeBinary(), FileManager.default.fileExists(atPath: cliPath) else {
            completion(127, "", "Node.js or the compiled CLI was not found.")
            return
        }
        let cli = cliPath, repo = repoPath, env = childEnvironment()
        DispatchQueue.global(qos: .userInitiated).async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: node)
            p.arguments = [cli] + args
            p.currentDirectoryURL = URL(fileURLWithPath: repo)
            p.environment = env
            let o = Pipe(), e = Pipe()
            p.standardOutput = o
            p.standardError = e
            p.standardInput = FileHandle.nullDevice
            do { try p.run() } catch {
                DispatchQueue.main.async { completion(126, "", error.localizedDescription) }
                return
            }
            let od = o.fileHandleForReading.readDataToEndOfFile()
            let ed = e.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            let out = String(data: od, encoding: .utf8) ?? ""
            let err = String(data: ed, encoding: .utf8) ?? ""
            let code = p.terminationStatus
            DispatchQueue.main.async { completion(code, out, err) }
        }
    }

    private func parseJSON(_ text: String) -> [String: Any]? {
        guard let d = text.data(using: .utf8) else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }

    // MARK: Modes

    @objc private func onModeChanged() {
        applyMode(modeControl.selectedSegment == 0 ? .live : .demo)
    }

    private func applyMode(_ newMode: Mode) {
        mode = newMode
        modeControl.selectedSegment = (newMode == .live) ? 0 : 1
        switch newMode {
        case .live:
            stopDemo()
            bannerLabel.stringValue = "LIVE · real traffic from MCP servers you connect"
            bannerLabel.textColor = NSColor(calibratedRed: 0.20, green: 0.83, blue: 0.60, alpha: 1.0)
            statusLabel.stringValue = "Checking for live connections…"
            openButton.title = "Open Live Dashboard"
            refreshLiveStatus()
        case .demo:
            bannerLabel.stringValue = "DEMO · SYNTHETIC DATA — not your real traffic"
            bannerLabel.textColor = NSColor(calibratedRed: 0.98, green: 0.75, blue: 0.20, alpha: 1.0)
            statusLabel.stringValue = "Starting synthetic demo session…"
            openButton.title = "Open Demo Dashboard"
            openButton.isEnabled = false
            startDemo()
        }
    }

    // MARK: Live status

    private func refreshLiveStatus() {
        guard mode == .live, !polling else { return }
        polling = true
        runCLI(["status", "--json"]) { [weak self] code, out, _ in
            guard let self = self else { return }
            self.polling = false
            guard self.mode == .live else { return }
            guard code == 0, let obj = self.parseJSON(out) else {
                self.statusLabel.stringValue = "Could not read Trace status (Node.js or CLI unavailable)."
                self.openButton.isEnabled = false
                return
            }
            let sessions = (obj["sessions"] as? [[String: Any]]) ?? []
            let changes = (obj["changes"] as? [[String: Any]]) ?? []
            self.disconnectButton.isEnabled = !changes.isEmpty
            if sessions.isEmpty {
                var text = "No live connection.\nNothing is shown until a connected MCP server is running real traffic."
                if !changes.isEmpty {
                    let names = changes.compactMap { c -> String? in
                        guard let cl = c["clientName"] as? String, let sv = c["server"] as? String else { return nil }
                        return "\(cl) / \(sv)"
                    }.joined(separator: ", ")
                    text = "Connected: \(names)\nWaiting for the client to start the server (restart the client if it is already open)."
                } else {
                    text += "\nChoose “Connect MCP Server…” to begin."
                }
                self.statusLabel.stringValue = text
                self.openButton.isEnabled = false
                return
            }
            var lines: [String] = ["● \(sessions.count) live connection\(sessions.count == 1 ? "" : "s")"]
            for s in sessions.prefix(3) {
                let label = (s["label"] as? String) ?? "server"
                if let st = s["status"] as? [String: Any] {
                    let req = (st["totalRequests"] as? Int) ?? 0
                    let avg = (st["avgLatencyMs"] as? Double) ?? 0
                    let tok = (st["estimatedTotalTokens"] as? Int) ?? 0
                    lines.append("\(label): \(req) req · avg \(String(format: "%.1f", avg)) ms · ~\(tok) tokens (est.)")
                } else {
                    lines.append("\(label): status unavailable")
                }
            }
            self.statusLabel.stringValue = lines.joined(separator: "\n")
            self.openButton.isEnabled = true
        }
    }

    // MARK: Demo (synthetic) process

    private func isPortOccupied(_ port: Int) -> Bool {
        let lsof = Process()
        lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        lsof.arguments = ["-nP", "-tiTCP:\(port)", "-sTCP:LISTEN"]
        let out = Pipe()
        lsof.standardOutput = out
        lsof.standardError = Pipe()
        try? lsof.run()
        lsof.waitUntilExit()
        let text = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func startDemo() {
        guard demoProcess == nil else { return }
        guard let node = resolveNodeBinary(), FileManager.default.fileExists(atPath: cliPath) else {
            statusLabel.stringValue = "Node.js or the compiled CLI was not found."
            return
        }
        let port = isPortOccupied(4319) ? 0 : 4319
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: node)
        proc.currentDirectoryURL = URL(fileURLWithPath: repoPath)
        proc.arguments = [cliPath, "demo", "--desktop-ipc", "--capture-payloads", "--port", "\(port)"]
        proc.environment = childEnvironment()
        let inPipe = Pipe(), outPipe = Pipe(), errPipe = Pipe()
        proc.standardInput = inPipe
        proc.standardOutput = outPipe
        proc.standardError = errPipe
        errPipe.fileHandleForReading.readabilityHandler = { h in _ = h.availableData }
        outPipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async { self?.handleDemoOutput(chunk) }
        }
        proc.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                outPipe.fileHandleForReading.readabilityHandler = nil
                errPipe.fileHandleForReading.readabilityHandler = nil
                self.demoProcess = nil
                self.demoReady = false
                if !self.isQuitting && self.mode == .demo {
                    self.statusLabel.stringValue = "Demo session stopped."
                    self.openButton.isEnabled = false
                }
            }
        }
        do {
            try proc.run()
            demoProcess = proc
            demoStdin = inPipe
            demoStdoutBuffer = ""
        } catch {
            statusLabel.stringValue = "Failed to start demo: \(error.localizedDescription)"
        }
    }

    private func handleDemoOutput(_ chunk: String) {
        demoStdoutBuffer += chunk
        while let r = demoStdoutBuffer.range(of: "\n") {
            let line = String(demoStdoutBuffer[..<r.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            demoStdoutBuffer.removeSubrange(..<r.upperBound)
            if line.hasPrefix("READY "), let p = Int(line.dropFirst(6)) {
                demoPort = p
                demoReady = true
                if mode == .demo {
                    statusLabel.stringValue = "Synthetic demo running on 127.0.0.1:\(p)\nAll figures are fabricated sample data."
                    openButton.isEnabled = true
                    sendDemo("OPEN\n")
                }
            } else if line.hasPrefix("LAUNCH_URL "), let url = URL(string: String(line.dropFirst(11))) {
                NSWorkspace.shared.open(url)
            }
        }
    }

    private func sendDemo(_ s: String) {
        guard let pipe = demoStdin, let p = demoProcess, p.isRunning, let d = s.data(using: .utf8) else { return }
        try? pipe.fileHandleForWriting.write(contentsOf: d)
    }

    private func stopDemo() {
        guard let p = demoProcess else { return }
        sendDemo("STOP\n")
        for _ in 0..<15 {
            if !p.isRunning { break }
            usleep(100_000)
        }
        if p.isRunning { p.terminate() }
        demoProcess = nil
        demoReady = false
    }

    // MARK: Actions

    @objc private func onOpenDashboard() {
        switch mode {
        case .demo:
            if demoReady { sendDemo("OPEN\n") }
        case .live:
            runCLI(["open"]) { [weak self] code, _, err in
                if code != 0 {
                    self?.alert("No live session", "Start a connected MCP client first.\n\n\(err.trimmingCharacters(in: .whitespacesAndNewlines))")
                }
            }
        }
    }

    @objc private func onQuit() {
        isQuitting = true
        stopDemo()
        NSApp.terminate(nil)
    }

    @objc private func onConnect() {
        runCLI(["setup", "--list", "--json"]) { [weak self] code, out, err in
            guard let self = self else { return }
            guard code == 0, let obj = self.parseJSON(out), let clients = obj["clients"] as? [[String: Any]] else {
                self.alert("Could not detect MCP clients", err)
                return
            }
            let usable = clients.filter { c in
                (c["error"] == nil) && ((c["servers"] as? [[String: Any]]) ?? []).contains { ($0["kind"] as? String) == "stdio" && ($0["wrapped"] as? Bool) == false }
            }
            if usable.isEmpty {
                self.alert("Nothing to connect", "No supported MCP client with an unconnected local (stdio) server was found.\nSee docs/CLIENT_CONFIGS.md to connect one manually.")
                return
            }
            self.detectedClients = usable
            self.presentConnectDialog()
        }
    }

    private func stdioServers(_ client: [String: Any]) -> [[String: Any]] {
        ((client["servers"] as? [[String: Any]]) ?? []).filter { ($0["kind"] as? String) == "stdio" && ($0["wrapped"] as? Bool) == false }
    }

    private func presentConnectDialog() {
        let a = NSAlert()
        a.messageText = "Connect an MCP server to Trace"
        a.informativeText = "Trace will wrap one existing local server so its real traffic appears in Live mode. You will see a preview before anything changes; a backup is saved and you can disconnect at any time."
        let view = NSView(frame: NSRect(x: 0, y: 0, width: 360, height: 92))
        let cl = NSTextField(labelWithString: "Client"); cl.frame = NSRect(x: 0, y: 66, width: 60, height: 18)
        let cp = NSPopUpButton(frame: NSRect(x: 64, y: 62, width: 296, height: 26))
        let sl = NSTextField(labelWithString: "Server"); sl.frame = NSRect(x: 0, y: 32, width: 60, height: 18)
        let sp = NSPopUpButton(frame: NSRect(x: 64, y: 28, width: 296, height: 26))
        let openCheck = NSButton(checkboxWithTitle: "Open dashboard automatically when the server starts", target: nil, action: nil)
        openCheck.frame = NSRect(x: 0, y: 0, width: 360, height: 20)
        openCheck.state = .off
        for c in detectedClients { cp.addItem(withTitle: "\(c["name"] as? String ?? "?")") }
        cp.target = self
        cp.action = #selector(connectClientChanged)
        clientPopup = cp
        serverPopup = sp
        [cl, cp, sl, sp, openCheck].forEach { view.addSubview($0) }
        connectClientChanged()
        a.accessoryView = view
        a.addButton(withTitle: "Preview Change…")
        a.addButton(withTitle: "Cancel")
        guard a.runModal() == .alertFirstButtonReturn else { return }

        let ci = max(0, cp.indexOfSelectedItem)
        guard ci < detectedClients.count else { return }
        let client = detectedClients[ci]
        let servers = stdioServers(client)
        let si = max(0, sp.indexOfSelectedItem)
        guard si < servers.count, let clientId = client["id"] as? String, let file = client["file"] as? String, let server = servers[si]["name"] as? String else { return }
        var base = ["setup", "--client", clientId, "--config", file, "--server", server]
        if openCheck.state == .on { base.append("--open") }

        runCLI(base + ["--dry-run", "--json"]) { [weak self] code, out, err in
            guard let self = self else { return }
            guard code == 0, let obj = self.parseJSON(out) else { self.alert("Preview failed", err); return }
            let before = obj["before"] as? String ?? ""
            let after = obj["after"] as? String ?? ""
            let p = NSAlert()
            p.messageText = "Review change to \(client["name"] as? String ?? clientId)"
            p.informativeText = "Server: \(server)\nFile: \(file)\n\nBefore:\n\(before)\n\nAfter:\n\(after)\n\n• Payload capture stays OFF (metadata only, secrets redacted)\n• Environment values are unchanged and never shown\n• An exact backup is saved; use “Disconnect & Restore…” to undo"
            p.addButton(withTitle: "Apply Change")
            p.addButton(withTitle: "Cancel")
            guard p.runModal() == .alertFirstButtonReturn else { return }
            self.runCLI(base + ["--yes", "--json"]) { c2, o2, e2 in
                if c2 == 0 {
                    self.alert("Connected", "Restart \(client["name"] as? String ?? "the client") so it picks up the change. Live traffic will then appear here.")
                    self.refreshLiveStatus()
                } else {
                    self.alert("Change not applied", e2.isEmpty ? o2 : e2)
                }
            }
        }
    }

    @objc private func connectClientChanged() {
        guard let cp = clientPopup, let sp = serverPopup else { return }
        sp.removeAllItems()
        let i = max(0, cp.indexOfSelectedItem)
        guard i < detectedClients.count else { return }
        for s in stdioServers(detectedClients[i]) { sp.addItem(withTitle: s["name"] as? String ?? "?") }
    }

    @objc private func onDisconnect() {
        runCLI(["undo", "--list", "--json"]) { [weak self] code, out, err in
            guard let self = self else { return }
            guard code == 0, let obj = self.parseJSON(out) else { self.alert("Could not read changes", err); return }
            let active = ((obj["changes"] as? [[String: Any]]) ?? []).filter { $0["restoredAt"] == nil }
            if active.isEmpty { self.alert("Nothing to restore", "No servers are currently connected by Trace."); return }
            let a = NSAlert()
            a.messageText = "Disconnect and restore configuration"
            a.informativeText = "Choose a connected server. Its original client configuration will be restored from the backup."
            let pop = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 360, height: 26))
            for c in active { pop.addItem(withTitle: "\(c["clientName"] as? String ?? "?") / \(c["server"] as? String ?? "?")") }
            a.accessoryView = pop
            a.addButton(withTitle: "Restore")
            a.addButton(withTitle: "Cancel")
            guard a.runModal() == .alertFirstButtonReturn else { return }
            let idx = max(0, pop.indexOfSelectedItem)
            guard idx < active.count, let id = active[idx]["id"] as? String else { return }
            self.runCLI(["undo", "--id", id, "--json"]) { c2, o2, e2 in
                if c2 == 0 {
                    self.alert("Restored", "The original configuration was restored. Restart the client to apply it.")
                    self.refreshLiveStatus()
                } else {
                    self.alert("Restore failed", e2.isEmpty ? o2 : e2)
                }
            }
        }
    }

    private func alert(_ title: String, _ message: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = message
        a.addButton(withTitle: "OK")
        a.runModal()
    }

    // MARK: UI

    private func setupMainMenu() {
        let mainMenu = NSMenu()
        let item = NSMenuItem()
        mainMenu.addItem(item)
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Dashboard", action: #selector(onOpenDashboard), keyEquivalent: "o")
        menu.addItem(withTitle: "Connect MCP Server…", action: #selector(onConnect), keyEquivalent: "n")
        menu.addItem(withTitle: "Disconnect & Restore…", action: #selector(onDisconnect), keyEquivalent: "d")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Quit CODEWRKS Trace", action: #selector(onQuit), keyEquivalent: "q")
        item.submenu = menu
        NSApp.mainMenu = mainMenu
    }

    private func button(_ title: String, _ x: CGFloat, _ y: CGFloat, _ sel: Selector) -> NSButton {
        let b = NSButton(title: title, target: self, action: sel)
        b.frame = NSRect(x: x, y: y, width: 200, height: 30)
        b.bezelStyle = .rounded
        return b
    }

    private func setupWindow() {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 460, height: 372),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered, defer: false)
        window.title = "CODEWRKS Trace"
        window.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.09, alpha: 1.0)
        window.isReleasedWhenClosed = false
        window.center()
        guard let content = window.contentView else { return }

        let imageView = NSImageView(frame: NSRect(x: 24, y: 304, width: 48, height: 48))
        if let p = Bundle.main.path(forResource: "Monolith", ofType: "png"), let img = NSImage(contentsOfFile: p) { imageView.image = img }
        imageView.imageScaling = .scaleProportionallyUpOrDown
        content.addSubview(imageView)

        let title = NSTextField(labelWithString: "CODEWRKS Trace")
        title.frame = NSRect(x: 84, y: 326, width: 340, height: 22)
        title.font = NSFont.systemFont(ofSize: 17, weight: .semibold)
        title.textColor = NSColor(calibratedWhite: 0.96, alpha: 1.0)
        content.addSubview(title)

        let sub = NSTextField(labelWithString: "MCP observability & context intelligence")
        sub.frame = NSRect(x: 84, y: 306, width: 340, height: 18)
        sub.font = NSFont.systemFont(ofSize: 12)
        sub.textColor = NSColor(calibratedWhite: 0.62, alpha: 1.0)
        content.addSubview(sub)

        modeControl = NSSegmentedControl(labels: ["Live", "Demo (synthetic)"], trackingMode: .selectOne, target: self, action: #selector(onModeChanged))
        modeControl.frame = NSRect(x: 24, y: 262, width: 412, height: 26)
        content.addSubview(modeControl)

        bannerLabel = NSTextField(labelWithString: "")
        bannerLabel.frame = NSRect(x: 24, y: 234, width: 412, height: 20)
        bannerLabel.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        content.addSubview(bannerLabel)

        statusLabel = NSTextField(wrappingLabelWithString: "")
        statusLabel.frame = NSRect(x: 24, y: 142, width: 412, height: 84)
        statusLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        statusLabel.textColor = NSColor(calibratedWhite: 0.85, alpha: 1.0)
        content.addSubview(statusLabel)

        connectButton = button("Connect MCP Server…", 24, 98, #selector(onConnect))
        openButton = button("Open Live Dashboard", 236, 98, #selector(onOpenDashboard))
        openButton.keyEquivalent = "\r"
        openButton.isEnabled = false
        disconnectButton = button("Disconnect & Restore…", 24, 60, #selector(onDisconnect))
        disconnectButton.isEnabled = false
        quitButton = button("Quit", 236, 60, #selector(onQuit))
        [connectButton, openButton, disconnectButton, quitButton].forEach { content.addSubview($0!) }

        let foot = NSTextField(wrappingLabelWithString: "Live mode never shows demo data. Configuration changes are previewed, backed up and reversible. Payload capture is off by default.")
        foot.frame = NSRect(x: 24, y: 12, width: 412, height: 36)
        foot.font = NSFont.systemFont(ofSize: 10.5)
        foot.textColor = NSColor(calibratedWhite: 0.5, alpha: 1.0)
        content.addSubview(foot)

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = TraceAppDelegate()
app.delegate = delegate
app.run()
