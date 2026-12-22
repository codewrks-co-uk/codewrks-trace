import Cocoa
import Foundation

final class TraceAppDelegate: NSObject, NSApplicationDelegate {
    private var window: NSWindow!
    private var statusLabel: NSTextField!
    private var openButton: NSButton!
    private var stopButton: NSButton!

    private var childProcess: Process?
    private var stdinPipe: Pipe?
    private var stdoutPipe: Pipe?
    private var stdoutBuffer = ""
    private var activePort: Int = 4319
    private var isStopping = false
    private var hasCompletedInitialOpen = false

    private let repoPath = "/Users/lukemawdsley/codewrks technology development /repositories/codewrks-trace"
    private var cliPath: String { "\(repoPath)/dist/cli.js" }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        setupWindow()
        cleanupExistingTraceOnPort(4319)
        startTraceServer()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window?.makeKeyAndOrderFront(nil)
        requestBrowserOpen()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Closing the small controller window keeps the server alive in Dock; Quit (Cmd+Q) or "Stop & Quit" shuts down cleanly.
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopTraceServer()
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Dashboard", action: #selector(onOpenDashboard), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Stop Server & Quit", action: #selector(onStopAndQuit), keyEquivalent: "")
        return menu
    }

    // MARK: - Node Resolution & Port Pre-Flight

    private func resolveNodeBinary() -> String? {
        let fm = FileManager.default
        let directCandidates = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "\(NSHomeDirectory())/.volta/bin/node",
            "\(NSHomeDirectory())/.fnm/current/bin/node"
        ]
        for path in directCandidates where fm.isExecutableFile(atPath: path) {
            return path
        }

        // Check Homebrew Cellar versions
        let cellarRoot = "/opt/homebrew/Cellar/node"
        if let versions = try? fm.contentsOfDirectory(atPath: cellarRoot).sorted().reversed() {
            for v in versions {
                let p = "\(cellarRoot)/\(v)/bin/node"
                if fm.isExecutableFile(atPath: p) { return p }
            }
        }

        // Check NVM versions
        let nvmRoot = "\(NSHomeDirectory())/.nvm/versions/node"
        if let versions = try? fm.contentsOfDirectory(atPath: nvmRoot).sorted().reversed() {
            for v in versions {
                let p = "\(nvmRoot)/\(v)/bin/node"
                if fm.isExecutableFile(atPath: p) { return p }
            }
        }

        return nil
    }

    private func cleanupExistingTraceOnPort(_ port: Int) {
        let lsof = Process()
        lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        lsof.arguments = ["-nP", "-tiTCP:\(port)", "-sTCP:LISTEN"]
        let out = Pipe()
        lsof.standardOutput = out
        lsof.standardError = Pipe()
        do {
            try lsof.run()
            lsof.waitUntilExit()
        } catch {
            return
        }

        let data = out.fileHandleForReading.readDataToEndOfFile()
        guard let pidText = String(data: data, encoding: .utf8) else { return }
        let pids = pidText
            .split(whereSeparator: \.isNewline)
            .compactMap { Int32($0.trimmingCharacters(in: .whitespaces)) }

        for pid in pids where pid != getpid() {
            if isConfirmedTraceProcess(pid: pid) {
                kill(pid, SIGTERM)
                for _ in 0..<20 {
                    if kill(pid, 0) != 0 { break }
                    usleep(100_000)
                }
            }
        }
    }

    private func isConfirmedTraceProcess(pid: Int32) -> Bool {
        let ps = Process()
        ps.executableURL = URL(fileURLWithPath: "/bin/ps")
        ps.arguments = ["-p", "\(pid)", "-o", "command="]
        let out = Pipe()
        ps.standardOutput = out
        ps.standardError = Pipe()
        do {
            try ps.run()
            ps.waitUntilExit()
        } catch {
            return false
        }
        let cmd = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        return cmd.contains("codewrks-trace") && cmd.contains("cli.js")
    }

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

    // MARK: - Child Server Lifecycle (Zero Token Logging)

    private func startTraceServer() {
        guard let nodePath = resolveNodeBinary() else {
            presentFatalAlert(
                title: "Node.js Runtime Not Found",
                message: "CODEWRKS Trace requires Node.js (>= 20) at /opt/homebrew/bin/node or /usr/local/bin/node."
            )
            return
        }

        guard FileManager.default.fileExists(atPath: cliPath) else {
            presentFatalAlert(
                title: "Compiled CLI Not Found",
                message: "Could not locate dist/cli.js inside the CODEWRKS Trace repository."
            )
            return
        }

        // If port 4319 is occupied by a non-Trace process, safely use an ephemeral port (0)
        let targetPort = isPortOccupied(4319) ? 0 : 4319

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.currentDirectoryURL = URL(fileURLWithPath: repoPath)
        proc.arguments = [
            cliPath,
            "demo",
            "--desktop-ipc",
            "--capture-payloads",
            "--port",
            "\(targetPort)"
        ]

        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        proc.environment = env

        let inPipe = Pipe()
        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardInput = inPipe
        proc.standardOutput = outPipe
        proc.standardError = errPipe

        // Drain stderr silently without writing sensitive diagnostic output to system logs
        errPipe.fileHandleForReading.readabilityHandler = { handle in
            _ = handle.availableData
        }

        outPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                self?.handleIpcOutput(chunk)
            }
        }

        proc.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                outPipe.fileHandleForReading.readabilityHandler = nil
                errPipe.fileHandleForReading.readabilityHandler = nil
                if !self.isStopping {
                    self.isStopping = true
                    NSApp.terminate(nil)
                }
            }
        }

        do {
            try proc.run()
            self.childProcess = proc
            self.stdinPipe = inPipe
            self.stdoutPipe = outPipe
        } catch {
            presentFatalAlert(
                title: "Failed to Launch CODEWRKS Trace",
                message: error.localizedDescription
            )
        }
    }

    private func handleIpcOutput(_ chunk: String) {
        stdoutBuffer += chunk
        while let range = stdoutBuffer.range(of: "\n") {
            let line = String(stdoutBuffer[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            stdoutBuffer.removeSubrange(..<range.upperBound)

            if line.hasPrefix("READY ") {
                let portStr = String(line.dropFirst("READY ".count))
                if let p = Int(portStr) {
                    activePort = p
                }
                statusLabel.stringValue = "Loopback Live · 127.0.0.1:\(activePort)"
                openButton.isEnabled = true
                if !hasCompletedInitialOpen {
                    hasCompletedInitialOpen = true
                    requestBrowserOpen()
                }
            } else if line.hasPrefix("LAUNCH_URL ") {
                let urlStr = String(line.dropFirst("LAUNCH_URL ".count))
                if let url = URL(string: urlStr) {
                    NSWorkspace.shared.open(url)
                }
            }
        }
    }

    private func requestBrowserOpen() {
        guard let inPipe = stdinPipe, let proc = childProcess, proc.isRunning else { return }
        if let data = "OPEN\n".data(using: .utf8) {
            try? inPipe.fileHandleForWriting.write(contentsOf: data)
        }
    }

    private func stopTraceServer() {
        isStopping = true
        stdoutPipe?.fileHandleForReading.readabilityHandler = nil
        guard let proc = childProcess, proc.isRunning else { return }
        if let inPipe = stdinPipe, let data = "STOP\n".data(using: .utf8) {
            try? inPipe.fileHandleForWriting.write(contentsOf: data)
        }
        for _ in 0..<15 {
            if !proc.isRunning { return }
            usleep(100_000)
        }
        proc.terminate()
    }

    // MARK: - Actions & Native Dark Graphite Controller Window

    @objc private func onOpenDashboard() {
        requestBrowserOpen()
    }

    @objc private func onStopAndQuit() {
        stopTraceServer()
        NSApp.terminate(nil)
    }

    private func presentFatalAlert(title: String, message: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)

        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Open Dashboard", action: #selector(onOpenDashboard), keyEquivalent: "o")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Stop & Quit CODEWRKS Trace", action: #selector(onStopAndQuit), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        NSApp.mainMenu = mainMenu
    }

    private func setupWindow() {
        NSApp.appearance = NSAppearance(named: .darkAqua)

        let rect = NSRect(x: 0, y: 0, width: 380, height: 184)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "CODEWRKS Trace"
        window.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.09, alpha: 1.0)
        window.isReleasedWhenClosed = false
        window.center()

        guard let content = window.contentView else { return }

        // Transparent Monolith Emblem
        let imageView = NSImageView(frame: NSRect(x: 22, y: 112, width: 48, height: 48))
        if let imgPath = Bundle.main.path(forResource: "Monolith", ofType: "png"),
           let img = NSImage(contentsOfFile: imgPath) {
            imageView.image = img
        }
        imageView.imageScaling = .scaleProportionallyUpOrDown
        content.addSubview(imageView)

        let titleLabel = NSTextField(labelWithString: "CODEWRKS Trace")
        titleLabel.frame = NSRect(x: 80, y: 136, width: 270, height: 22)
        titleLabel.font = NSFont.systemFont(ofSize: 16, weight: .semibold)
        titleLabel.textColor = NSColor(calibratedWhite: 0.96, alpha: 1.0)
        content.addSubview(titleLabel)

        let subLabel = NSTextField(labelWithString: "Local MCP Observability & Context Intelligence")
        subLabel.frame = NSRect(x: 80, y: 116, width: 280, height: 18)
        subLabel.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        subLabel.textColor = NSColor(calibratedWhite: 0.62, alpha: 1.0)
        content.addSubview(subLabel)

        statusLabel = NSTextField(labelWithString: "Starting loopback server...")
        statusLabel.frame = NSRect(x: 26, y: 74, width: 328, height: 18)
        statusLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        statusLabel.textColor = NSColor(calibratedRed: 0.20, green: 0.83, blue: 0.60, alpha: 1.0)
        content.addSubview(statusLabel)

        openButton = NSButton(title: "Open Dashboard", target: self, action: #selector(onOpenDashboard))
        openButton.frame = NSRect(x: 22, y: 22, width: 164, height: 32)
        openButton.bezelStyle = .rounded
        openButton.keyEquivalent = "\r"
        openButton.isEnabled = false
        content.addSubview(openButton)

        stopButton = NSButton(title: "Stop & Quit", target: self, action: #selector(onStopAndQuit))
        stopButton.frame = NSRect(x: 194, y: 22, width: 164, height: 32)
        stopButton.bezelStyle = .rounded
        content.addSubview(stopButton)

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = TraceAppDelegate()
app.delegate = delegate
app.run()
