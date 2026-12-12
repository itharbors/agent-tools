import Foundation
import AppKit
import CoreGraphics
import ImageIO
import ApplicationServices
import Vision
import Carbon.HIToolbox

// MARK: - JSON Output Helpers

func writeJSON(_ payload: Any, exitCode: Int32 = 0) -> Never {
    let options: JSONSerialization.WritingOptions = [.sortedKeys]
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: options),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    } else {
        print("{\"ok\":false,\"error\":{\"code\":\"SERIALIZATION_ERROR\",\"message\":\"Failed to serialize response\"}}")
        exit(1)
    }
    exit(exitCode)
}

func ok(_ data: Any) -> Never {
    writeJSON(["ok": true, "data": data], exitCode: 0)
}

func fail(_ code: String, _ message: String, details: [String: Any]? = nil) -> Never {
    var err: [String: Any] = ["code": code, "message": message]
    if let details = details {
        err["details"] = details
    }
    writeJSON(["ok": false, "error": err], exitCode: 1)
}

// MARK: - Argument Parser

struct ParsedArgs {
    let positionals: [String]
    let flags: [String: String]
    let boolFlags: Set<String>

    func str(_ key: String) -> String? { flags[key] }
    func has(_ key: String) -> Bool { boolFlags.contains(key) || flags[key] != nil }
    func dbl(_ key: String) -> Double? { flags[key].flatMap { Double($0) } }
    func int(_ key: String) -> Int? { flags[key].flatMap { Int($0) } }
}

func parseArgs(_ raw: [String]) -> ParsedArgs {
    var positionals: [String] = []
    var flags: [String: String] = [:]
    var boolFlags: Set<String> = []
    var i = 0
    while i < raw.count {
        let arg = raw[i]
        if arg.hasPrefix("--") {
            let trimmed = String(arg.dropFirst(2))
            if let eqIdx = trimmed.firstIndex(of: "=") {
                let k = String(trimmed[..<eqIdx])
                let v = String(trimmed[trimmed.index(after: eqIdx)...])
                flags[k] = v
                i += 1
            } else {
                // Look ahead: treat next token as value unless it's another --flag
                if i + 1 < raw.count && !raw[i + 1].hasPrefix("--") {
                    flags[trimmed] = raw[i + 1]
                    i += 2
                } else {
                    boolFlags.insert(trimmed)
                    i += 1
                }
            }
        } else {
            positionals.append(arg)
            i += 1
        }
    }
    return ParsedArgs(positionals: positionals, flags: flags, boolFlags: boolFlags)
}

func readStdinString() -> String {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    return String(data: data, encoding: .utf8) ?? ""
}

// MARK: - Permissions

func handlePermissions(_ args: ParsedArgs) -> Never {
    let shouldPrompt = args.has("prompt")
    let axKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    let axTrusted = AXIsProcessTrustedWithOptions([axKey: shouldPrompt] as CFDictionary)
    var screenCapture = CGPreflightScreenCaptureAccess()
    if !screenCapture && shouldPrompt {
        screenCapture = CGRequestScreenCaptureAccess()
    }
    ok([
        "accessibility": axTrusted,
        "screenRecording": screenCapture
    ])
}

// MARK: - Displays

func getDisplaysList() -> [[String: Any]] {
    var displayCount: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &displayCount)
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(displayCount))
    CGGetActiveDisplayList(displayCount, &ids, &displayCount)

    let mainId = CGMainDisplayID()
    var scaleById: [CGDirectDisplayID: CGFloat] = [:]
    for screen in NSScreen.screens {
        if let num = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
            scaleById[CGDirectDisplayID(num.uint32Value)] = screen.backingScaleFactor
        }
    }

    var result: [[String: Any]] = []
    for (idx, id) in ids.prefix(Int(displayCount)).enumerated() {
        let bounds = CGDisplayBounds(id)
        let scale = Double(scaleById[id] ?? 1.0)
        result.append([
            "index": idx + 1,
            "id": Int(id),
            "isMain": id == mainId,
            "x": Double(bounds.origin.x),
            "y": Double(bounds.origin.y),
            "width": Double(bounds.size.width),
            "height": Double(bounds.size.height),
            "pixelWidth": Int(round(Double(bounds.size.width) * scale)),
            "pixelHeight": Int(round(Double(bounds.size.height) * scale)),
            "scaleFactor": scale
        ])
    }
    return result
}

func handleDisplays() -> Never {
    ok(["displays": getDisplaysList()])
}

// MARK: - Modifier & Keycode Helpers

func parseModifierFlags(_ spec: String?) -> CGEventFlags {
    guard let spec = spec, !spec.isEmpty else { return [] }
    var flags: CGEventFlags = []
    for raw in spec.split(separator: ",") {
        switch raw.trimmingCharacters(in: .whitespaces).lowercased() {
        case "cmd", "command", "meta", "super":
            flags.insert(.maskCommand)
        case "shift":
            flags.insert(.maskShift)
        case "alt", "opt", "option":
            flags.insert(.maskAlternate)
        case "ctrl", "control":
            flags.insert(.maskControl)
        case "fn":
            flags.insert(.maskSecondaryFn)
        default:
            break
        }
    }
    return flags
}

func keycodeForName(_ name: String) -> (CGKeyCode, Bool)? {
    let lower = name.lowercased()
    let map: [String: Int] = [
        "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D,
        "e": kVK_ANSI_E, "f": kVK_ANSI_F, "g": kVK_ANSI_G, "h": kVK_ANSI_H,
        "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L,
        "m": kVK_ANSI_M, "n": kVK_ANSI_N, "o": kVK_ANSI_O, "p": kVK_ANSI_P,
        "q": kVK_ANSI_Q, "r": kVK_ANSI_R, "s": kVK_ANSI_S, "t": kVK_ANSI_T,
        "u": kVK_ANSI_U, "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X,
        "y": kVK_ANSI_Y, "z": kVK_ANSI_Z,
        "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3,
        "4": kVK_ANSI_4, "5": kVK_ANSI_5, "6": kVK_ANSI_6, "7": kVK_ANSI_7,
        "8": kVK_ANSI_8, "9": kVK_ANSI_9,
        "-": kVK_ANSI_Minus, "minus": kVK_ANSI_Minus,
        "=": kVK_ANSI_Equal, "equal": kVK_ANSI_Equal, "plus": kVK_ANSI_Equal,
        "[": kVK_ANSI_LeftBracket, "]": kVK_ANSI_RightBracket,
        "\\": kVK_ANSI_Backslash, ";": kVK_ANSI_Semicolon,
        "'": kVK_ANSI_Quote, ",": kVK_ANSI_Comma, ".": kVK_ANSI_Period,
        "/": kVK_ANSI_Slash, "`": kVK_ANSI_Grave,
        "return": kVK_Return, "enter": kVK_Return,
        "tab": kVK_Tab,
        "space": kVK_Space, " ": kVK_Space,
        "delete": kVK_Delete, "backspace": kVK_Delete,
        "forwarddelete": kVK_ForwardDelete,
        "escape": kVK_Escape, "esc": kVK_Escape,
        "left": kVK_LeftArrow, "arrowleft": kVK_LeftArrow,
        "right": kVK_RightArrow, "arrowright": kVK_RightArrow,
        "up": kVK_UpArrow, "arrowup": kVK_UpArrow,
        "down": kVK_DownArrow, "arrowdown": kVK_DownArrow,
        "home": kVK_Home, "end": kVK_End,
        "pageup": kVK_PageUp, "pagedown": kVK_PageDown,
        "f1": kVK_F1, "f2": kVK_F2, "f3": kVK_F3, "f4": kVK_F4,
        "f5": kVK_F5, "f6": kVK_F6, "f7": kVK_F7, "f8": kVK_F8,
        "f9": kVK_F9, "f10": kVK_F10, "f11": kVK_F11, "f12": kVK_F12,
        "capslock": kVK_CapsLock
    ]
    if let code = map[lower] {
        return (CGKeyCode(code), lower == "plus")
    }
    return nil
}

// MARK: - Mouse (CGEvent)

func currentCursorPoint() -> CGPoint {
    return CGEvent(source: nil)?.location ?? CGPoint.zero
}

func mouseButtonTypes(_ button: String) -> (down: CGEventType, up: CGEventType, drag: CGEventType, cgButton: CGMouseButton) {
    switch button.lowercased() {
    case "right":
        return (.rightMouseDown, .rightMouseUp, .rightMouseDragged, .right)
    case "middle", "center":
        return (.otherMouseDown, .otherMouseUp, .otherMouseDragged, .center)
    default:
        return (.leftMouseDown, .leftMouseUp, .leftMouseDragged, .left)
    }
}

func smoothMove(to target: CGPoint, steps: Int, durationMs: Int) {
    let source = CGEventSource(stateID: .hidSystemState)
    if steps <= 1 {
        let ev = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: target, mouseButton: .left)
        ev?.post(tap: .cghidEventTap)
        return
    }
    let start = currentCursorPoint()
    let sleepUs = UInt32(max(1, (durationMs * 1000) / steps))
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let p = CGPoint(x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t)
        let ev = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)
        ev?.post(tap: .cghidEventTap)
        usleep(sleepUs)
    }
}

func handleMouse(_ args: ParsedArgs) -> Never {
    guard let sub = args.positionals.first else {
        fail("INVALID_ARGS", "mouse requires a subcommand: pos|move|click|down|up|drag|scroll")
    }
    let source = CGEventSource(stateID: .hidSystemState)

    switch sub {
    case "pos":
        let p = currentCursorPoint()
        ok(["x": Double(p.x), "y": Double(p.y)])

    case "move":
        guard let x = args.dbl("x"), let y = args.dbl("y") else {
            fail("INVALID_ARGS", "mouse move requires --x and --y")
        }
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate mouse events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let steps = max(1, args.int("steps") ?? 1)
        let durationMs = max(0, args.int("duration-ms") ?? 80)
        smoothMove(to: CGPoint(x: x, y: y), steps: steps, durationMs: durationMs)
        ok(["x": x, "y": y])

    case "click":
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate mouse events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let cur = currentCursorPoint()
        let x = args.dbl("x") ?? Double(cur.x)
        let y = args.dbl("y") ?? Double(cur.y)
        let pt = CGPoint(x: x, y: y)
        let button = args.str("button") ?? "left"
        let count = max(1, min(3, args.int("count") ?? 1))
        let modFlags = parseModifierFlags(args.str("modifiers"))
        let types = mouseButtonTypes(button)

        // Move first so hover targets register properly
        let moveEv = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)
        moveEv?.post(tap: .cghidEventTap)
        usleep(15_000)

        for clickState in 1...count {
            let downEv = CGEvent(mouseEventSource: source, mouseType: types.down, mouseCursorPosition: pt, mouseButton: types.cgButton)
            let upEv = CGEvent(mouseEventSource: source, mouseType: types.up, mouseCursorPosition: pt, mouseButton: types.cgButton)
            downEv?.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
            upEv?.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
            if !modFlags.isEmpty {
                downEv?.flags = modFlags
                upEv?.flags = modFlags
            }
            downEv?.post(tap: .cghidEventTap)
            usleep(25_000)
            upEv?.post(tap: .cghidEventTap)
            if clickState < count {
                usleep(45_000)
            }
        }
        ok(["x": x, "y": y, "button": button, "count": count])

    case "down", "up":
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate mouse events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let cur = currentCursorPoint()
        let x = args.dbl("x") ?? Double(cur.x)
        let y = args.dbl("y") ?? Double(cur.y)
        let pt = CGPoint(x: x, y: y)
        let button = args.str("button") ?? "left"
        let types = mouseButtonTypes(button)
        let evType = sub == "down" ? types.down : types.up
        let ev = CGEvent(mouseEventSource: source, mouseType: evType, mouseCursorPosition: pt, mouseButton: types.cgButton)
        ev?.post(tap: .cghidEventTap)
        ok(["action": sub, "x": x, "y": y, "button": button])

    case "drag":
        guard let fx = args.dbl("from-x"), let fy = args.dbl("from-y"),
              let tx = args.dbl("to-x"), let ty = args.dbl("to-y") else {
            fail("INVALID_ARGS", "mouse drag requires --from-x --from-y --to-x --to-y")
        }
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate mouse events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let button = args.str("button") ?? "left"
        let steps = max(5, args.int("steps") ?? 20)
        let durationMs = max(50, args.int("duration-ms") ?? 250)
        let types = mouseButtonTypes(button)
        let start = CGPoint(x: fx, y: fy)
        let end = CGPoint(x: tx, y: ty)

        CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(20_000)
        CGEvent(mouseEventSource: source, mouseType: types.down, mouseCursorPosition: start, mouseButton: types.cgButton)?.post(tap: .cghidEventTap)
        usleep(30_000)

        let sleepUs = UInt32(max(2000, (durationMs * 1000) / steps))
        for i in 1...steps {
            let t = Double(i) / Double(steps)
            let p = CGPoint(x: fx + (tx - fx) * t, y: fy + (ty - fy) * t)
            CGEvent(mouseEventSource: source, mouseType: types.drag, mouseCursorPosition: p, mouseButton: types.cgButton)?.post(tap: .cghidEventTap)
            usleep(sleepUs)
        }
        usleep(20_000)
        CGEvent(mouseEventSource: source, mouseType: types.up, mouseCursorPosition: end, mouseButton: types.cgButton)?.post(tap: .cghidEventTap)
        ok(["from": ["x": fx, "y": fy], "to": ["x": tx, "y": ty], "button": button])

    case "scroll":
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate mouse events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let dx = Int32(args.int("dx") ?? 0)
        let dy = Int32(args.int("dy") ?? 0)
        if let x = args.dbl("x"), let y = args.dbl("y") {
            let pt = CGPoint(x: x, y: y)
            CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(15_000)
        }
        if let ev = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
            ok(["dx": Int(dx), "dy": Int(dy)])
        } else {
            fail("CG_EVENT_ERROR", "Failed to create scroll CGEvent")
        }

    default:
        fail("INVALID_ARGS", "Unknown mouse subcommand: \(sub)")
    }
}

// MARK: - Keyboard (CGEvent)

func postKeyPress(code: CGKeyCode, flags: CGEventFlags) {
    let source = CGEventSource(stateID: .hidSystemState)
    let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)
    let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
    if !flags.isEmpty {
        down?.flags = flags
        up?.flags = flags
    }
    down?.post(tap: .cghidEventTap)
    usleep(20_000)
    up?.post(tap: .cghidEventTap)
}

func typeUnicodeString(_ text: String, delayMs: Int) {
    let source = CGEventSource(stateID: .hidSystemState)
    let delayUs = UInt32(max(0, delayMs) * 1000)

    for scalar in text {
        if scalar == "\n" || scalar == "\r" {
            postKeyPress(code: CGKeyCode(kVK_Return), flags: [])
        } else if scalar == "\t" {
            postKeyPress(code: CGKeyCode(kVK_Tab), flags: [])
        } else {
            var utf16 = Array(String(scalar).utf16)
            let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true)
            let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)
            down?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
            up?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
            down?.post(tap: .cghidEventTap)
            usleep(6_000)
            up?.post(tap: .cghidEventTap)
        }
        if delayUs > 0 {
            usleep(delayUs)
        }
    }
}

func handleKeyboard(_ args: ParsedArgs) -> Never {
    guard let sub = args.positionals.first else {
        fail("INVALID_ARGS", "keyboard requires a subcommand: press|type")
    }
    switch sub {
    case "press":
        guard let key = args.str("key") else {
            fail("INVALID_ARGS", "keyboard press requires --key")
        }
        guard let (code, needsShift) = keycodeForName(key) else {
            fail("INVALID_KEY", "Unknown key name: \(key)")
        }
        var flags = parseModifierFlags(args.str("modifiers"))
        if needsShift {
            flags.insert(.maskShift)
        }
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate keyboard events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let repeatCount = max(1, args.int("repeat") ?? 1)
        for idx in 0..<repeatCount {
            postKeyPress(code: code, flags: flags)
            if idx + 1 < repeatCount {
                usleep(35_000)
            }
        }
        ok(["key": key, "modifiers": args.str("modifiers") ?? "", "repeat": repeatCount])

    case "type":
        let text: String
        if args.has("stdin") {
            text = readStdinString()
        } else if let t = args.str("text") {
            text = t
        } else {
            fail("INVALID_ARGS", "keyboard type requires --text or --stdin")
        }
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to simulate keyboard events. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let delayMs = args.int("delay-ms") ?? 8
        typeUnicodeString(text, delayMs: delayMs)
        ok(["length": text.count])

    default:
        fail("INVALID_ARGS", "Unknown keyboard subcommand: \(sub)")
    }
}

// MARK: - Clipboard (NSPasteboard)

func handleClipboard(_ args: ParsedArgs) -> Never {
    guard let sub = args.positionals.first else {
        fail("INVALID_ARGS", "clipboard requires a subcommand: get|set|set-image|save-image|clear")
    }
    let pb = NSPasteboard.general

    switch sub {
    case "get":
        let text = pb.string(forType: .string)
        let urls = (pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.map { $0.path } ?? []
        let hasImage = pb.data(forType: .png) != nil || pb.data(forType: .tiff) != nil || NSImage.canInit(with: pb)
        let types = pb.types?.map { $0.rawValue } ?? []
        ok([
            "text": text as Any,
            "files": urls,
            "hasImage": hasImage,
            "types": types
        ])

    case "set":
        let text = args.has("stdin") ? readStdinString() : (args.str("text") ?? "")
        pb.clearContents()
        let wrote = pb.setString(text, forType: .string)
        if !wrote {
            fail("CLIPBOARD_ERROR", "Failed to write text to clipboard")
        }
        ok(["length": text.count])

    case "set-image":
        guard let path = args.str("path") else {
            fail("INVALID_ARGS", "clipboard set-image requires --path")
        }
        let fileURL = URL(fileURLWithPath: path)
        guard let image = NSImage(contentsOfFile: path) else {
            fail("FILE_ERROR", "Cannot load image at \(path)")
        }
        var pngData: Data? = nil
        if path.lowercased().hasSuffix(".png"), let raw = try? Data(contentsOf: fileURL) {
            pngData = raw
        } else if let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            pngData = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
        }
        let tiffData = image.tiffRepresentation
        let item = NSPasteboardItem()
        if let png = pngData {
            item.setData(png, forType: .png)
        }
        if let tiff = tiffData {
            item.setData(tiff, forType: .tiff)
        }
        pb.clearContents()
        let wrote = pb.writeObjects([item])
        if !wrote {
            fail("CLIPBOARD_ERROR", "Failed to write image to clipboard")
        }
        ok(["path": path, "pngBytes": pngData?.count ?? 0])

    case "save-image":
        guard let path = args.str("path") else {
            fail("INVALID_ARGS", "clipboard save-image requires --path")
        }
        var pngData: Data? = pb.data(forType: .png)
        if pngData == nil, let tiff = pb.data(forType: .tiff) {
            if let rep = NSBitmapImageRep(data: tiff) {
                pngData = rep.representation(using: .png, properties: [:])
            } else if let src = CGImageSourceCreateWithData(tiff as CFData, nil),
                      let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) {
                pngData = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
            }
        }
        if pngData == nil, let img = NSImage(pasteboard: pb),
           let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            pngData = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
        }
        guard let data = pngData else {
            fail("NO_IMAGE", "Clipboard does not contain an image")
        }
        do {
            try data.write(to: URL(fileURLWithPath: path))
            ok(["path": path, "bytes": data.count])
        } catch {
            fail("FILE_ERROR", "Failed to write PNG: \(error.localizedDescription)")
        }

    case "clear":
        pb.clearContents()
        ok(["cleared": true])

    default:
        fail("INVALID_ARGS", "Unknown clipboard subcommand: \(sub)")
    }
}

// MARK: - Apps (NSWorkspace)

func serializeApp(_ app: NSRunningApplication) -> [String: Any] {
    return [
        "pid": Int(app.processIdentifier),
        "name": app.localizedName ?? "",
        "bundleId": app.bundleIdentifier ?? "",
        "isActive": app.isActive,
        "isHidden": app.isHidden,
        "activationPolicy": app.activationPolicy.rawValue
    ]
}

func findRunningApp(name: String?, bundleId: String?, pid: Int?) -> NSRunningApplication? {
    if let pid = pid {
        return NSRunningApplication(processIdentifier: pid_t(pid))
    }
    let apps = NSWorkspace.shared.runningApplications
    if let bundleId = bundleId?.lowercased(), !bundleId.isEmpty {
        if let exact = apps.first(where: { $0.bundleIdentifier?.lowercased() == bundleId }) {
            return exact
        }
    }
    if let name = name?.lowercased(), !name.isEmpty {
        if let exact = apps.first(where: { $0.localizedName?.lowercased() == name }) {
            return exact
        }
        if let partial = apps.first(where: { ($0.localizedName?.lowercased().contains(name) ?? false) && $0.activationPolicy == .regular }) {
            return partial
        }
        if let anyPartial = apps.first(where: { $0.localizedName?.lowercased().contains(name) ?? false }) {
            return anyPartial
        }
    }
    return nil
}

func handleApps(_ args: ParsedArgs) -> Never {
    guard let sub = args.positionals.first else {
        fail("INVALID_ARGS", "apps requires a subcommand: list|frontmost|activate|launch|quit|hide")
    }
    let ws = NSWorkspace.shared

    switch sub {
    case "list":
        let includeAll = args.has("all")
        let apps = ws.runningApplications
            .filter { includeAll || $0.activationPolicy == .regular }
            .map(serializeApp)
        ok(["apps": apps])

    case "frontmost":
        guard let app = ws.frontmostApplication else {
            fail("NOT_FOUND", "No frontmost application")
        }
        ok(serializeApp(app))

    case "activate":
        guard let app = findRunningApp(name: args.str("name") ?? args.str("app"), bundleId: args.str("bundle-id"), pid: args.int("pid")) else {
            fail("NOT_FOUND", "Matching running application not found")
        }
        app.unhide()
        let activated = app.activate(options: [.activateAllWindows])
        ok(["activated": activated, "app": serializeApp(app)])

    case "launch":
        let bundleId = args.str("bundle-id")
        let name = args.str("name") ?? args.str("app")
        var targetURL: URL?
        if let bid = bundleId {
            targetURL = ws.urlForApplication(withBundleIdentifier: bid)
        } else if let name = name {
            let candidates = [
                "/Applications/\(name).app",
                "/System/Applications/\(name).app",
                "/System/Applications/Utilities/\(name).app",
                "\(NSHomeDirectory())/Applications/\(name).app",
                name
            ]
            for c in candidates {
                if FileManager.default.fileExists(atPath: c) {
                    targetURL = URL(fileURLWithPath: c)
                    break
                }
            }
        }
        guard let appURL = targetURL else {
            fail("NOT_FOUND", "Could not resolve application path for launch")
        }
        let sem = DispatchSemaphore(value: 0)
        var launchedApp: NSRunningApplication?
        var launchErr: Error?
        let cfg = NSWorkspace.OpenConfiguration()
        cfg.activates = !args.has("background")
        ws.openApplication(at: appURL, configuration: cfg) { app, err in
            launchedApp = app
            launchErr = err
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 10)
        if let err = launchErr {
            fail("LAUNCH_ERROR", err.localizedDescription)
        }
        if let app = launchedApp {
            ok(["launched": true, "app": serializeApp(app)])
        } else {
            ok(["launched": true, "path": appURL.path])
        }

    case "quit":
        guard let app = findRunningApp(name: args.str("name") ?? args.str("app"), bundleId: args.str("bundle-id"), pid: args.int("pid")) else {
            fail("NOT_FOUND", "Matching running application not found")
        }
        let force = args.has("force")
        let result = force ? app.forceTerminate() : app.terminate()
        ok(["terminated": result, "force": force, "app": serializeApp(app)])

    case "hide":
        guard let app = findRunningApp(name: args.str("name") ?? args.str("app"), bundleId: args.str("bundle-id"), pid: args.int("pid")) else {
            fail("NOT_FOUND", "Matching running application not found")
        }
        let result = app.hide()
        ok(["hidden": result, "app": serializeApp(app)])

    default:
        fail("INVALID_ARGS", "Unknown apps subcommand: \(sub)")
    }
}

// MARK: - Accessibility Helpers

func axCopyAttr(_ element: AXUIElement, _ attr: String) -> AnyObject? {
    var value: AnyObject?
    let err = AXUIElementCopyAttributeValue(element, attr as CFString, &value)
    if err == .success { return value }
    return nil
}

func axStringAttr(_ element: AXUIElement, _ attr: String) -> String? {
    guard let val = axCopyAttr(element, attr) else { return nil }
    if let s = val as? String { return s }
    if let n = val as? NSNumber { return n.stringValue }
    return nil
}

func axBoolAttr(_ element: AXUIElement, _ attr: String) -> Bool? {
    guard let val = axCopyAttr(element, attr) else { return nil }
    if let b = val as? Bool { return b }
    if let n = val as? NSNumber { return n.boolValue }
    return nil
}

func axFrame(_ element: AXUIElement) -> CGRect? {
    guard let posVal = axCopyAttr(element, kAXPositionAttribute),
          let sizeVal = axCopyAttr(element, kAXSizeAttribute) else {
        return nil
    }
    var pt = CGPoint.zero
    var sz = CGSize.zero
    if CFGetTypeID(posVal) == AXValueGetTypeID() && CFGetTypeID(sizeVal) == AXValueGetTypeID() {
        let pOk = AXValueGetValue(posVal as! AXValue, .cgPoint, &pt)
        let sOk = AXValueGetValue(sizeVal as! AXValue, .cgSize, &sz)
        if pOk && sOk {
            return CGRect(origin: pt, size: sz)
        }
    }
    return nil
}

func axActions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    if AXUIElementCopyActionNames(element, &names) == .success, let list = names as? [String] {
        return list
    }
    return []
}

func axChildren(_ element: AXUIElement) -> [AXUIElement] {
    if let children = axCopyAttr(element, kAXChildrenAttribute) as? [AXUIElement] {
        return children
    }
    return []
}

func resolveTargetAppForAX(_ args: ParsedArgs) -> NSRunningApplication {
    if args.str("app") != nil || args.str("name") != nil || args.str("bundle-id") != nil || args.int("pid") != nil {
        if let app = findRunningApp(name: args.str("app") ?? args.str("name"), bundleId: args.str("bundle-id"), pid: args.int("pid")) {
            return app
        }
        fail("NOT_FOUND", "Target application not found")
    }
    guard let front = NSWorkspace.shared.frontmostApplication else {
        fail("NOT_FOUND", "No frontmost application")
    }
    return front
}

// MARK: - Windows (CGWindowList + AXWindow move/resize/focus)

func handleWindows(_ args: ParsedArgs) -> Never {
    guard let sub = args.positionals.first else {
        fail("INVALID_ARGS", "windows requires a subcommand: list|focus|move")
    }

    switch sub {
    case "list":
        let includeAll = args.has("all")
        let filterApp = args.str("app")?.lowercased()
        let filterPid = args.int("pid")
        let options: CGWindowListOption = includeAll ? [.excludeDesktopElements] : [.optionOnScreenOnly, .excludeDesktopElements]
        guard let rawList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            fail("WINDOW_ERROR", "Failed to fetch window list")
        }
        var windows: [[String: Any]] = []
        for item in rawList {
            let layer = (item[kCGWindowLayer as String] as? Int) ?? 0
            if !includeAll && layer != 0 { continue }
            let owner = (item[kCGWindowOwnerName as String] as? String) ?? ""
            let pid = (item[kCGWindowOwnerPID as String] as? Int) ?? 0
            if let fa = filterApp, !owner.lowercased().contains(fa) { continue }
            if let fp = filterPid, pid != fp { continue }
            let boundsDict = item[kCGWindowBounds as String] as? [String: Any]
            let x = (boundsDict?["X"] as? Double) ?? 0
            let y = (boundsDict?["Y"] as? Double) ?? 0
            let w = (boundsDict?["Width"] as? Double) ?? 0
            let h = (boundsDict?["Height"] as? Double) ?? 0
            if !includeAll && (w < 20 || h < 20) { continue }
            windows.append([
                "windowId": (item[kCGWindowNumber as String] as? Int) ?? 0,
                "pid": pid,
                "app": owner,
                "title": (item[kCGWindowName as String] as? String) ?? "",
                "layer": layer,
                "isOnScreen": (item[kCGWindowIsOnscreen as String] as? Bool) ?? false,
                "x": x, "y": y, "width": w, "height": h
            ])
        }
        ok(["windows": windows])

    case "focus", "move":
        if !AXIsProcessTrusted() {
            fail("PERMISSION_DENIED", "Accessibility permission is required to focus/move windows. Grant it in System Settings -> Privacy & Security -> Accessibility.")
        }
        let app = resolveTargetAppForAX(args)
        let appEl = AXUIElementCreateApplication(app.processIdentifier)
        guard let axWindows = axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement], !axWindows.isEmpty else {
            fail("NOT_FOUND", "No AX windows found for \(app.localizedName ?? "app")")
        }
        let titleFilter = args.str("title")?.lowercased()
        let indexFilter = args.int("index") ?? 0
        var targetWindow: AXUIElement?
        if let tf = titleFilter {
            targetWindow = axWindows.first { (axStringAttr($0, kAXTitleAttribute)?.lowercased().contains(tf)) ?? false }
        }
        if targetWindow == nil {
            if indexFilter >= 0 && indexFilter < axWindows.count {
                targetWindow = axWindows[indexFilter]
            } else {
                targetWindow = axWindows.first
            }
        }
        guard let win = targetWindow else {
            fail("NOT_FOUND", "Matching window not found")
        }

        if sub == "move" {
            if let x = args.dbl("x"), let y = args.dbl("y") {
                var pt = CGPoint(x: x, y: y)
                if let val = AXValueCreate(.cgPoint, &pt) {
                    AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, val)
                }
            }
            if let w = args.dbl("width"), let h = args.dbl("height") {
                var sz = CGSize(width: w, height: h)
                if let val = AXValueCreate(.cgSize, &sz) {
                    AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, val)
                }
            }
        }
        app.unhide()
        app.activate()
        AXUIElementPerformAction(win, kAXRaiseAction as CFString)
        AXUIElementSetAttributeValue(win, kAXMainAttribute as CFString, kCFBooleanTrue)

        let frame = axFrame(win)
        ok([
            "app": app.localizedName ?? "",
            "pid": Int(app.processIdentifier),
            "title": axStringAttr(win, kAXTitleAttribute) ?? "",
            "frame": frame.map { ["x": Double($0.origin.x), "y": Double($0.origin.y), "width": Double($0.size.width), "height": Double($0.size.height)] } as Any
        ])

    default:
        fail("INVALID_ARGS", "Unknown windows subcommand: \(sub)")
    }
}

// MARK: - Accessibility Tree (AXUIElement)

let interactiveRoles: Set<String> = [
    "AXButton", "AXTextField", "AXTextArea", "AXSearchField", "AXSecureTextField",
    "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXComboBox", "AXMenuButton",
    "AXMenuItem", "AXLink", "AXTab", "AXTabGroup", "AXSlider", "AXIncrementor",
    "AXDisclosureTriangle", "AXRow", "AXCell", "AXSwitch"
]

func serializeAXNode(_ el: AXUIElement, path: String) -> [String: Any] {
    var node: [String: Any] = ["path": path]
    if let role = axStringAttr(el, kAXRoleAttribute) { node["role"] = role }
    if let subrole = axStringAttr(el, kAXSubroleAttribute), !subrole.isEmpty { node["subrole"] = subrole }
    if let title = axStringAttr(el, kAXTitleAttribute), !title.isEmpty { node["title"] = title }
    if let desc = axStringAttr(el, kAXDescriptionAttribute), !desc.isEmpty { node["description"] = desc }
    if let help = axStringAttr(el, kAXHelpAttribute), !help.isEmpty { node["help"] = help }
    if let ident = axStringAttr(el, kAXIdentifierAttribute), !ident.isEmpty { node["identifier"] = ident }
    if let val = axStringAttr(el, kAXValueAttribute), !val.isEmpty {
        node["value"] = val.count > 200 ? String(val.prefix(200)) + "..." : val
    }
    if let enabled = axBoolAttr(el, kAXEnabledAttribute) { node["enabled"] = enabled }
    if let focused = axBoolAttr(el, kAXFocusedAttribute), focused { node["focused"] = true }
    if let frame = axFrame(el), frame.width > 0 && frame.height > 0 {
        node["frame"] = [
            "x": Double(frame.origin.x),
            "y": Double(frame.origin.y),
            "width": Double(frame.size.width),
            "height": Double(frame.size.height),
            "centerX": Double(frame.origin.x + frame.size.width / 2.0),
            "centerY": Double(frame.origin.y + frame.size.height / 2.0)
        ]
    }
    let actions = axActions(el)
    if !actions.isEmpty { node["actions"] = actions }
    return node
}

func resolveAXElementByPath(root: AXUIElement, path: String) -> AXUIElement? {
    if path.isEmpty || path == "root" { return root }
    let parts = path.split(separator: ".").compactMap { Int($0) }
    var cur = root
    for idx in parts {
        let children = axChildren(cur)
        guard idx >= 0 && idx < children.count else { return nil }
        cur = children[idx]
    }
    return cur
}

func findAXElements(root: AXUIElement, role: String?, title: String?, text: String?, maxDepth: Int, maxResults: Int) -> [(AXUIElement, String)] {
    var matches: [(AXUIElement, String)] = []
    let roleL = role?.lowercased()
    let titleL = title?.lowercased()
    let textL = text?.lowercased()

    func walk(_ el: AXUIElement, path: String, depth: Int) {
        if matches.count >= maxResults { return }
        let r = axStringAttr(el, kAXRoleAttribute) ?? ""
        let t = axStringAttr(el, kAXTitleAttribute) ?? ""
        let d = axStringAttr(el, kAXDescriptionAttribute) ?? ""
        let v = axStringAttr(el, kAXValueAttribute) ?? ""
        let id = axStringAttr(el, kAXIdentifierAttribute) ?? ""

        var okMatch = true
        if let rl = roleL, r.lowercased() != rl && !r.lowercased().contains(rl) { okMatch = false }
        if let tl = titleL, !t.lowercased().contains(tl) && !d.lowercased().contains(tl) { okMatch = false }
        if let xl = textL {
            let combined = "\(t) \(d) \(v) \(id)".lowercased()
            if !combined.contains(xl) { okMatch = false }
        }
        if okMatch && !path.isEmpty {
            matches.append((el, path))
        }
        if depth >= maxDepth || matches.count >= maxResults { return }
        let children = axChildren(el)
        for (i, child) in children.enumerated() {
            let childPath = path.isEmpty ? "\(i)" : "\(path).\(i)"
            walk(child, path: childPath, depth: depth + 1)
            if matches.count >= maxResults { break }
        }
    }

    walk(root, path: "", depth: 0)
    return matches
}

func handleAX(_ args: ParsedArgs) -> Never {
    if !AXIsProcessTrusted() {
        fail("PERMISSION_DENIED", "Accessibility permission is required. Enable it in System Settings -> Privacy & Security -> Accessibility.")
    }
    guard let sub = args.positionals.first else {
        fail("INVALID_ARGS", "ax requires a subcommand: tree|find|action|set")
    }
    let app = resolveTargetAppForAX(args)
    let appEl = AXUIElementCreateApplication(app.processIdentifier)

    // Enable enhanced accessibility for Electron / Chromium apps when requested
    AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)

    // Choose root: focused window (default for speed) or full app if --whole-app
    let rootEl: AXUIElement
    if args.has("whole-app") {
        rootEl = appEl
    } else if let focusedWin = axCopyAttr(appEl, kAXFocusedWindowAttribute) {
        rootEl = (focusedWin as! AXUIElement)
    } else if let windows = axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement], let first = windows.first {
        rootEl = first
    } else {
        rootEl = appEl
    }

    switch sub {
    case "tree":
        let maxDepth = args.int("depth") ?? 5
        let maxNodes = args.int("max-nodes") ?? 300
        let interactiveOnly = args.has("interactive")
        var nodes: [[String: Any]] = []
        var visited = 0

        func walk(_ el: AXUIElement, path: String, depth: Int) {
            if nodes.count >= maxNodes || visited > maxNodes * 8 { return }
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute) ?? ""
            let includeNode: Bool
            if interactiveOnly {
                let actions = axActions(el)
                includeNode = interactiveRoles.contains(role) || actions.contains("AXPress")
            } else {
                includeNode = true
            }
            if includeNode {
                var item = serializeAXNode(el, path: path.isEmpty ? "root" : path)
                item["depth"] = depth
                nodes.append(item)
            }
            if depth >= maxDepth || nodes.count >= maxNodes { return }
            let children = axChildren(el)
            for (i, child) in children.enumerated() {
                let childPath = path.isEmpty ? "\(i)" : "\(path).\(i)"
                walk(child, path: childPath, depth: depth + 1)
                if nodes.count >= maxNodes { break }
            }
        }
        walk(rootEl, path: "", depth: 0)
        ok([
            "app": app.localizedName ?? "",
            "pid": Int(app.processIdentifier),
            "count": nodes.count,
            "truncated": nodes.count >= maxNodes,
            "nodes": nodes
        ])

    case "find":
        let maxDepth = args.int("depth") ?? 8
        let maxResults = args.int("max-results") ?? 30
        let matches = findAXElements(
            root: rootEl,
            role: args.str("role"),
            title: args.str("title"),
            text: args.str("text"),
            maxDepth: maxDepth,
            maxResults: maxResults
        )
        ok([
            "app": app.localizedName ?? "",
            "pid": Int(app.processIdentifier),
            "count": matches.count,
            "matches": matches.map { serializeAXNode($0.0, path: $0.1) }
        ])

    case "action":
        let actionName = args.str("action") ?? "AXPress"
        let target: (AXUIElement, String)?
        if let path = args.str("path") {
            target = resolveAXElementByPath(root: rootEl, path: path).map { ($0, path) }
        } else {
            let idx = args.int("index") ?? 0
            let matches = findAXElements(
                root: rootEl,
                role: args.str("role"),
                title: args.str("title"),
                text: args.str("text"),
                maxDepth: args.int("depth") ?? 8,
                maxResults: idx + 1
            )
            target = idx < matches.count ? matches[idx] : nil
        }
        guard let (el, matchedPath) = target else {
            fail("NOT_FOUND", "Target AX element not found")
        }
        let err = AXUIElementPerformAction(el, actionName as CFString)
        let serialized = serializeAXNode(el, path: matchedPath)
        if err != .success {
            fail("AX_ACTION_FAILED", "AXUIElementPerformAction(\(actionName)) failed with code \(err.rawValue)", details: ["element": serialized])
        }
        ok(["action": actionName, "element": serialized])

    case "set":
        let newValue = args.has("stdin") ? readStdinString() : (args.str("value") ?? "")
        let target: (AXUIElement, String)?
        if let path = args.str("path") {
            target = resolveAXElementByPath(root: rootEl, path: path).map { ($0, path) }
        } else {
            let idx = args.int("index") ?? 0
            let matches = findAXElements(
                root: rootEl,
                role: args.str("role"),
                title: args.str("title"),
                text: args.str("text"),
                maxDepth: args.int("depth") ?? 8,
                maxResults: idx + 1
            )
            target = idx < matches.count ? matches[idx] : nil
        }
        guard let (el, matchedPath) = target else {
            fail("NOT_FOUND", "Target AX element not found")
        }
        if args.has("focus") {
            AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }
        let err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, newValue as CFTypeRef)
        if err != .success {
            fail("AX_SET_FAILED", "Failed to set AXValue (code \(err.rawValue))", details: ["element": serializeAXNode(el, path: matchedPath)])
        }
        ok(["set": true, "element": serializeAXNode(el, path: matchedPath)])

    default:
        fail("INVALID_ARGS", "Unknown ax subcommand: \(sub)")
    }
}

// MARK: - Vision OCR (VNRecognizeTextRequest)

func handleOCR(_ args: ParsedArgs) -> Never {
    guard let imagePath = args.str("image") else {
        fail("INVALID_ARGS", "ocr requires --image <path>")
    }
    let fileURL = URL(fileURLWithPath: imagePath)
    guard let imgSource = CGImageSourceCreateWithURL(fileURL as CFURL, nil),
          let cgImage = CGImageSourceCreateImageAtIndex(imgSource, 0, nil) else {
        fail("FILE_ERROR", "Unable to load image at \(imagePath)")
    }

    let imgW = Double(cgImage.width)
    let imgH = Double(cgImage.height)
    let originX = args.dbl("origin-x") ?? 0.0
    let originY = args.dbl("origin-y") ?? 0.0
    let logicalW = args.dbl("logical-width") ?? imgW
    let logicalH = args.dbl("logical-height") ?? imgH
    let minConf = Float(args.dbl("min-confidence") ?? 0.25)
    let levelStr = (args.str("level") ?? "accurate").lowercased()
    let langs = (args.str("lang") ?? "zh-Hans,zh-Hant,en-US")
        .split(separator: ",")
        .map { $0.trimmingCharacters(in: .whitespaces) }
        .filter { !$0.isEmpty }

    func runVision(cpuOnly: Bool) throws -> [VNRecognizedTextObservation] {
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = levelStr == "fast" ? .fast : .accurate
        req.usesLanguageCorrection = true
        req.recognitionLanguages = langs
        if cpuOnly {
            req.usesCPUOnly = true
        }
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try handler.perform([req])
        return req.results ?? []
    }

    let observations: [VNRecognizedTextObservation]
    do {
        observations = try runVision(cpuOnly: false)
    } catch {
        do {
            observations = try runVision(cpuOnly: true)
        } catch let cpuErr {
            fail("OCR_ERROR", "Vision OCR failed: \(cpuErr.localizedDescription)")
        }
    }

    var items: [[String: Any]] = []
    for obs in observations {
        guard let top = obs.topCandidates(1).first else { continue }
        if top.confidence < minConf { continue }
        let box = obs.boundingBox
        // Vision boundingBox uses normalized bottom-left origin; convert to top-left logical coordinates
        let topLeftNormY = 1.0 - (Double(box.origin.y) + Double(box.size.height))
        let x = originX + Double(box.origin.x) * logicalW
        let y = originY + topLeftNormY * logicalH
        let w = Double(box.size.width) * logicalW
        let h = Double(box.size.height) * logicalH
        items.append([
            "text": top.string,
            "confidence": Double(top.confidence),
            "x": round(x * 10) / 10,
            "y": round(y * 10) / 10,
            "width": round(w * 10) / 10,
            "height": round(h * 10) / 10,
            "centerX": round((x + w / 2.0) * 10) / 10,
            "centerY": round((y + h / 2.0) * 10) / 10
        ])
    }

    // Sort top-to-bottom, then left-to-right for natural reading order
    items.sort { a, b in
        let ay = (a["y"] as? Double) ?? 0
        let by = (b["y"] as? Double) ?? 0
        if abs(ay - by) > 12 { return ay < by }
        let ax = (a["x"] as? Double) ?? 0
        let bx = (b["x"] as? Double) ?? 0
        return ax < bx
    }

    let fullText = items.compactMap { $0["text"] as? String }.joined(separator: "\n")
    ok([
        "imageWidth": Int(imgW),
        "imageHeight": Int(imgH),
        "logicalBounds": ["x": originX, "y": originY, "width": logicalW, "height": logicalH],
        "count": items.count,
        "text": fullText,
        "items": items
    ])
}

// MARK: - Main Entrypoint

let rawArgs = Array(CommandLine.arguments.dropFirst())
guard let domain = rawArgs.first else {
    fail("INVALID_ARGS", "Usage: mac-bridge <permissions|displays|mouse|keyboard|clipboard|apps|windows|ax|ocr> ...")
}
let subArgs = parseArgs(Array(rawArgs.dropFirst()))

switch domain {
case "permissions":
    handlePermissions(subArgs)
case "displays":
    handleDisplays()
case "mouse":
    handleMouse(subArgs)
case "keyboard":
    handleKeyboard(subArgs)
case "clipboard":
    handleClipboard(subArgs)
case "apps":
    handleApps(subArgs)
case "windows":
    handleWindows(subArgs)
case "ax":
    handleAX(subArgs)
case "ocr":
    handleOCR(subArgs)
default:
    fail("INVALID_ARGS", "Unknown command: \(domain)")
}
