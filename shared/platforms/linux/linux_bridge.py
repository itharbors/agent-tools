#!/usr/bin/env python3
"""
Linux desktop bridge for agent tools (X11 + Wayland + AT-SPI2 + Tesseract OCR).
Implements the exact same JSON CLI contract as darwin/mac-bridge and win32/win-bridge.ps1.
"""
from __future__ import annotations

import ctypes
import json
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


def write_ok(data: Any) -> "NoReturn":  # type: ignore[name-defined]
    sys.stdout.write(json.dumps({"ok": True, "data": data}, ensure_ascii=False) + "\n")
    sys.exit(0)


def write_fail(code: str, message: str, details: Any = None) -> "NoReturn":  # type: ignore[name-defined]
    err: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        err["details"] = details
    sys.stdout.write(json.dumps({"ok": False, "error": err}, ensure_ascii=False) + "\n")
    sys.exit(1)


class ParsedArgs:
    def __init__(self, positionals: list[str], flags: dict[str, str], bools: set[str]) -> None:
        self.positionals = positionals
        self.flags = flags
        self.bools = bools

    def str(self, key: str, default: str | None = None) -> str | None:
        return self.flags.get(key, default)

    def has(self, key: str) -> bool:
        return key in self.bools or key in self.flags

    def flt(self, key: str, default: float | None = None) -> float | None:
        return float(self.flags[key]) if key in self.flags else default

    def integer(self, key: str, default: int | None = None) -> int | None:
        return int(float(self.flags[key])) if key in self.flags else default


def parse_args(raw: list[str]) -> ParsedArgs:
    pos: list[str] = []
    flags: dict[str, str] = {}
    bools: set[str] = set()
    i = 0
    while i < len(raw):
        a = raw[i]
        if a.startswith("--"):
            body = a[2:]
            if "=" in body:
                k, v = body.split("=", 1)
                flags[k] = v
                i += 1
            elif i + 1 < len(raw) and not raw[i + 1].startswith("--"):
                flags[body] = raw[i + 1]
                i += 2
            else:
                bools.add(body)
                i += 1
        else:
            pos.append(a)
            i += 1
    return ParsedArgs(pos, flags, bools)


def run_cmd(cmd: list[str], stdin_bytes: bytes | None = None, timeout: float = 15.0) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(cmd, input=stdin_bytes, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)


def is_wayland() -> bool:
    return bool(os.environ.get("WAYLAND_DISPLAY")) and os.environ.get("XDG_SESSION_TYPE", "").lower() == "wayland"


def read_png_dimensions(path: str) -> tuple[int, int]:
    with open(path, "rb") as f:
        header = f.read(24)
    if len(header) >= 24 and header[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", header[16:24])
        return int(w), int(h)
    return 0, 0


# ---------- Pure Parsers (also exported for unit tests) ----------

XRANDR_RE = re.compile(r"^(\S+)\s+connected\s+(primary\s+)?(\d+)x(\d+)\+(\d+)\+(\d+)")


def parse_xrandr_output(text: str) -> list[dict[str, Any]]:
    displays: list[dict[str, Any]] = []
    for line in text.splitlines():
        m = XRANDR_RE.match(line.strip())
        if not m:
            continue
        _name, primary, w, h, x, y = m.groups()
        idx = len(displays) + 1
        iw, ih, ix, iy = int(w), int(h), int(x), int(y)
        displays.append(
            {
                "index": idx,
                "id": idx,
                "isMain": bool(primary) or idx == 1,
                "x": float(ix),
                "y": float(iy),
                "width": float(iw),
                "height": float(ih),
                "pixelWidth": iw,
                "pixelHeight": ih,
                "scaleFactor": 1.0,
            }
        )
    return displays


def parse_tesseract_tsv(
    tsv_text: str,
    origin_x: float,
    origin_y: float,
    logical_w: float,
    logical_h: float,
    img_w: float,
    img_h: float,
    min_conf: float = 0.25,
) -> dict[str, Any]:
    sx = (logical_w / img_w) if img_w > 0 else 1.0
    sy = (logical_h / img_h) if img_h > 0 else 1.0
    lines_map: dict[tuple[int, int, int], dict[str, Any]] = {}

    rows = tsv_text.splitlines()
    for row in rows[1:]:
        cols = row.split("\t")
        if len(cols) < 12:
            continue
        try:
            block_num, par_num, line_num = int(cols[2]), int(cols[3]), int(cols[4])
            left, top, width, height = float(cols[6]), float(cols[7]), float(cols[8]), float(cols[9])
            conf_raw = float(cols[10])
        except ValueError:
            continue
        word = cols[11].strip()
        if not word or conf_raw < 0:
            continue
        conf = conf_raw / 100.0
        if conf < min_conf:
            continue
        key = (block_num, par_num, line_num)
        if key not in lines_map:
            lines_map[key] = {
                "words": [word],
                "confs": [conf],
                "min_x": left,
                "min_y": top,
                "max_r": left + width,
                "max_b": top + height,
            }
        else:
            entry = lines_map[key]
            entry["words"].append(word)
            entry["confs"].append(conf)
            entry["min_x"] = min(entry["min_x"], left)
            entry["min_y"] = min(entry["min_y"], top)
            entry["max_r"] = max(entry["max_r"], left + width)
            entry["max_b"] = max(entry["max_b"], top + height)

    items: list[dict[str, Any]] = []
    for entry in lines_map.values():
        x = origin_x + entry["min_x"] * sx
        y = origin_y + entry["min_y"] * sy
        w = (entry["max_r"] - entry["min_x"]) * sx
        h = (entry["max_b"] - entry["min_y"]) * sy
        text = " ".join(entry["words"])
        avg_conf = sum(entry["confs"]) / len(entry["confs"])
        items.append(
            {
                "text": text,
                "confidence": round(avg_conf, 3),
                "x": round(x, 1),
                "y": round(y, 1),
                "width": round(w, 1),
                "height": round(h, 1),
                "centerX": round(x + w / 2.0, 1),
                "centerY": round(y + h / 2.0, 1),
            }
        )

    items.sort(key=lambda it: (round(it["y"] / 12.0), it["x"]))
    return {
        "imageWidth": int(img_w),
        "imageHeight": int(img_h),
        "logicalBounds": {"x": origin_x, "y": origin_y, "width": logical_w, "height": logical_h},
        "count": len(items),
        "text": "\n".join(it["text"] for it in items),
        "items": items,
    }


def normalize_role_match(native_role: str, role_filter: str | None) -> bool:
    if not role_filter:
        return True
    rf = role_filter.lower().replace("ax", "").replace("_", "").replace(" ", "")
    nr = native_role.lower().replace("_", "").replace(" ", "")
    if rf in nr or nr in rf:
        return True
    aliases = {
        "button": {"pushbutton", "togglebutton"},
        "textfield": {"text", "entry", "passwordtext"},
        "textarea": {"text", "entry", "documenttext"},
        "checkbox": {"checkbox"},
        "menuitem": {"menuitem"},
        "link": {"link"},
    }
    return nr in aliases.get(rf, set())


# ---------- Handlers ----------

def handle_permissions() -> "NoReturn":  # type: ignore[name-defined]
    has_display = bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
    input_tool = shutil.which("xdotool") or shutil.which("ydotool")
    shot_tool = (
        shutil.which("grim")
        or shutil.which("maim")
        or shutil.which("scrot")
        or shutil.which("gnome-screenshot")
        or shutil.which("import")
    )
    missing: list[str] = []
    if not input_tool:
        missing.append("xdotool (X11) or ydotool (Wayland)")
    if not shot_tool:
        missing.append("scrot/maim/gnome-screenshot (X11) or grim (Wayland)")
    if not (shutil.which("xclip") or shutil.which("xsel") or shutil.which("wl-copy")):
        missing.append("xclip (X11) or wl-clipboard (Wayland)")
    if not shutil.which("tesseract"):
        missing.append("tesseract-ocr (optional, for local OCR)")
    write_ok(
        {
            "accessibility": bool(has_display and input_tool),
            "screenRecording": bool(has_display and shot_tool),
            "session": "wayland" if is_wayland() else "x11",
            "missingTools": missing,
        }
    )


def get_displays_list() -> list[dict[str, Any]]:
    if shutil.which("xrandr"):
        res = run_cmd(["xrandr", "--query"])
        if res.returncode == 0:
            parsed = parse_xrandr_output(res.stdout.decode("utf-8", "replace"))
            if parsed:
                return parsed
    return [
        {
            "index": 1,
            "id": 1,
            "isMain": True,
            "x": 0.0,
            "y": 0.0,
            "width": 1920.0,
            "height": 1080.0,
            "pixelWidth": 1920,
            "pixelHeight": 1080,
            "scaleFactor": 1.0,
        }
    ]


def handle_screenshot(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    out_path = args.str("out") or os.path.join(tempfile.gettempdir(), f"agent-screen-{int(time.time()*1000)}.png")
    region = args.str("region")
    displays = get_displays_list()
    main_d = next((d for d in displays if d["isMain"]), displays[0])
    bounds = {"x": main_d["x"], "y": main_d["y"], "width": main_d["width"], "height": main_d["height"]}

    if region:
        parts = [int(float(p.strip())) for p in region.split(",")]
        if len(parts) != 4:
            write_fail("INVALID_ARGS", "region must be x,y,width,height")
        rx, ry, rw, rh = parts
        bounds = {"x": float(rx), "y": float(ry), "width": float(rw), "height": float(rh)}
        if is_wayland() and shutil.which("grim"):
            res = run_cmd(["grim", "-g", f"{rx},{ry} {rw}x{rh}", out_path])
        elif shutil.which("maim"):
            res = run_cmd(["maim", "-g", f"{rw}x{rh}+{rx}+{ry}", out_path])
        elif shutil.which("scrot"):
            res = run_cmd(["scrot", "-a", f"{rx},{ry},{rw},{rh}", "-o", out_path])
        elif shutil.which("import"):
            res = run_cmd(["import", "-window", "root", "-crop", f"{rw}x{rh}+{rx}+{ry}", out_path])
        else:
            write_fail("SCREENCAPTURE_ERROR", "Install grim (Wayland) or maim/scrot/imagemagick (X11)")
    else:
        if is_wayland() and shutil.which("grim"):
            res = run_cmd(["grim", out_path])
        elif shutil.which("maim"):
            res = run_cmd(["maim", out_path])
        elif shutil.which("scrot"):
            res = run_cmd(["scrot", "-o", out_path])
        elif shutil.which("gnome-screenshot"):
            res = run_cmd(["gnome-screenshot", "-f", out_path])
        elif shutil.which("import"):
            res = run_cmd(["import", "-window", "root", out_path])
        else:
            write_fail("SCREENCAPTURE_ERROR", "No Linux screenshot utility found (install grim, maim, scrot, or gnome-screenshot)")

    if res.returncode != 0 or not os.path.exists(out_path):
        write_fail("SCREENCAPTURE_ERROR", res.stderr.decode("utf-8", "replace").strip() or "Screenshot failed")

    pw, ph = read_png_dimensions(out_path)
    write_ok(
        {
            "path": out_path,
            "bytes": os.path.getsize(out_path),
            "logicalBounds": bounds,
            "imageWidth": pw or int(bounds["width"]),
            "imageHeight": ph or int(bounds["height"]),
            "scaleFactor": 1.0,
            "coordinateSpace": "logical-points-1to1",
        }
    )


def x11_cursor_pos() -> tuple[int, int] | None:
    try:
        x11 = ctypes.cdll.LoadLibrary("libX11.so.6")
        x11.XOpenDisplay.restype = ctypes.c_void_p
        dpy = x11.XOpenDisplay(None)
        if not dpy:
            return None
        root = x11.XDefaultRootWindow(ctypes.c_void_p(dpy))
        ret_root, ret_child = ctypes.c_ulong(), ctypes.c_ulong()
        rx, ry, wx, wy = ctypes.c_int(), ctypes.c_int(), ctypes.c_int(), ctypes.c_int()
        mask = ctypes.c_uint()
        x11.XQueryPointer(
            ctypes.c_void_p(dpy),
            ctypes.c_ulong(root),
            ctypes.byref(ret_root),
            ctypes.byref(ret_child),
            ctypes.byref(rx),
            ctypes.byref(ry),
            ctypes.byref(wx),
            ctypes.byref(wy),
            ctypes.byref(mask),
        )
        x11.XCloseDisplay(ctypes.c_void_p(dpy))
        return int(rx.value), int(ry.value)
    except Exception:
        return None


def handle_mouse(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    if not args.positionals:
        write_fail("INVALID_ARGS", "mouse requires subcommand")
    sub = args.positionals[0]
    has_xdo = bool(shutil.which("xdotool"))

    def cur_pos() -> tuple[float, float]:
        if has_xdo:
            r = run_cmd(["xdotool", "getmouselocation", "--shell"])
            if r.returncode == 0:
                kv = dict(line.split("=", 1) for line in r.stdout.decode().splitlines() if "=" in line)
                return float(kv.get("X", 0)), float(kv.get("Y", 0))
        p = x11_cursor_pos()
        if p is not None:
            return float(p[0]), float(p[1])
        return 0.0, 0.0

    if sub == "pos":
        cx, cy = cur_pos()
        write_ok({"x": cx, "y": cy})

    if not has_xdo:
        write_fail("MISSING_TOOL", "Install xdotool (`sudo apt install xdotool`) to simulate mouse events on Linux")

    btn_map = {"left": "1", "middle": "2", "center": "2", "right": "3"}
    cx, cy = cur_pos()
    x = int(round(args.flt("x", cx) or 0))
    y = int(round(args.flt("y", cy) or 0))
    btn_name = (args.str("button", "left") or "left").lower()
    btn = btn_map.get(btn_name, "1")

    if sub == "move":
        run_cmd(["xdotool", "mousemove", "--sync", str(x), str(y)])
        write_ok({"x": x, "y": y})
    elif sub == "click":
        cnt = max(1, args.integer("count", 1) or 1)
        run_cmd(["xdotool", "mousemove", "--sync", str(x), str(y), "click", "--repeat", str(cnt), btn])
        write_ok({"x": x, "y": y, "button": btn_name, "count": cnt})
    elif sub in ("down", "up"):
        act = "mousedown" if sub == "down" else "mouseup"
        run_cmd(["xdotool", "mousemove", "--sync", str(x), str(y), act, btn])
        write_ok({"action": sub, "x": x, "y": y, "button": btn_name})
    elif sub == "drag":
        fx, fy = int(round(args.flt("from-x", 0) or 0)), int(round(args.flt("from-y", 0) or 0))
        tx, ty = int(round(args.flt("to-x", 0) or 0)), int(round(args.flt("to-y", 0) or 0))
        run_cmd(["xdotool", "mousemove", "--sync", str(fx), str(fy), "mousedown", btn, "mousemove", "--sync", str(tx), str(ty), "mouseup", btn])
        write_ok({"from": {"x": fx, "y": fy}, "to": {"x": tx, "y": ty}, "button": btn_name})
    elif sub == "scroll":
        dx = args.integer("dx", 0) or 0
        dy = args.integer("dy", 0) or 0
        if args.has("x") and args.has("y"):
            run_cmd(["xdotool", "mousemove", "--sync", str(x), str(y)])
        if dy != 0:
            ticks = max(1, abs(dy) // 60)
            s_btn = "4" if dy > 0 else "5"
            run_cmd(["xdotool", "click", "--repeat", str(ticks), s_btn])
        if dx != 0:
            ticks = max(1, abs(dx) // 60)
            s_btn = "7" if dx > 0 else "6"
            run_cmd(["xdotool", "click", "--repeat", str(ticks), s_btn])
        write_ok({"dx": dx, "dy": dy})
    else:
        write_fail("INVALID_ARGS", f"Unknown mouse subcommand: {sub}")


XDO_KEY_MAP = {
    "enter": "Return", "return": "Return", "tab": "Tab", "space": "space", " ": "space",
    "backspace": "BackSpace", "delete": "BackSpace", "forwarddelete": "Delete",
    "esc": "Escape", "escape": "Escape",
    "left": "Left", "arrowleft": "Left", "right": "Right", "arrowright": "Right",
    "up": "Up", "arrowup": "Up", "down": "Down", "arrowdown": "Down",
    "home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next",
    "capslock": "Caps_Lock",
    "-": "minus", "minus": "minus", "=": "equal", "equal": "equal", "plus": "plus",
    "[": "bracketleft", "]": "bracketright", "\\": "backslash", ";": "semicolon",
    "'": "apostrophe", ",": "comma", ".": "period", "/": "slash", "`": "grave",
}


def handle_keyboard(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    if not args.positionals:
        write_fail("INVALID_ARGS", "keyboard requires press|type")
    sub = args.positionals[0]
    if sub == "press":
        key = (args.str("key") or "").strip()
        if not key:
            write_fail("INVALID_ARGS", "keyboard press requires --key")
        kl = key.lower()
        xkey = XDO_KEY_MAP.get(kl)
        if not xkey:
            if len(kl) == 1 and kl.isalnum():
                xkey = kl
            elif re.fullmatch(r"f([1-9]|1[0-2])", kl):
                xkey = kl.upper()
            else:
                write_fail("INVALID_KEY", f"Unknown key name: {key}")
        if not shutil.which("xdotool"):
            write_fail("MISSING_TOOL", "Install xdotool (`sudo apt install xdotool`) to simulate keyboard events")
        mod_map = {"ctrl": "ctrl", "control": "ctrl", "shift": "shift", "alt": "alt", "opt": "alt", "option": "alt", "cmd": "super", "command": "super", "meta": "super", "super": "super"}
        mods = [mod_map[m.strip().lower()] for m in (args.str("modifiers") or "").split(",") if m.strip().lower() in mod_map]
        combo = "+".join([*mods, xkey])
        rep = max(1, args.integer("repeat", 1) or 1)
        run_cmd(["xdotool", "key", "--repeat", str(rep), combo])
        write_ok({"key": key, "modifiers": args.str("modifiers") or "", "repeat": rep})
    elif sub == "type":
        if not shutil.which("xdotool"):
            write_fail("MISSING_TOOL", "Install xdotool (`sudo apt install xdotool`) to simulate keyboard typing")
        txt = sys.stdin.read() if args.has("stdin") else (args.str("text") or "")
        delay = max(1, args.integer("delay-ms", 8) or 8)
        run_cmd(["xdotool", "type", "--clearmodifiers", "--delay", str(delay), "--", txt])
        write_ok({"length": len(txt)})
    else:
        write_fail("INVALID_ARGS", f"Unknown keyboard subcommand: {sub}")


def handle_clipboard(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    sub = args.positionals[0] if args.positionals else "get"
    wl = is_wayland() and bool(shutil.which("wl-copy") and shutil.which("wl-paste"))
    xc = bool(shutil.which("xclip"))

    if not wl and not xc:
        write_fail("MISSING_TOOL", "Install xclip (X11) or wl-clipboard (Wayland) for clipboard operations")

    if sub == "get":
        types: list[str] = []
        if wl:
            t_res = run_cmd(["wl-paste", "--list-types"])
            if t_res.returncode == 0:
                types = [s.strip() for s in t_res.stdout.decode("utf-8", "replace").splitlines() if s.strip()]
            has_img = "image/png" in types
            txt_res = run_cmd(["wl-paste", "--no-newline"])
            txt = txt_res.stdout.decode("utf-8", "replace") if txt_res.returncode == 0 else None
        else:
            t_res = run_cmd(["xclip", "-selection", "clipboard", "-t", "TARGETS", "-o"])
            if t_res.returncode == 0:
                types = [s.strip() for s in t_res.stdout.decode("utf-8", "replace").splitlines() if s.strip()]
            has_img = "image/png" in types
            txt_res = run_cmd(["xclip", "-selection", "clipboard", "-o"])
            txt = txt_res.stdout.decode("utf-8", "replace") if txt_res.returncode == 0 else None
        write_ok({"text": txt, "files": [], "hasImage": has_img, "types": types})

    elif sub == "set":
        txt = sys.stdin.read() if args.has("stdin") else (args.str("text") or "")
        data = txt.encode("utf-8")
        # xclip/wl-copy fork a background selection-owner daemon; use DEVNULL so child fds don't block PIPE EOF
        cmd = ["wl-copy"] if wl else ["xclip", "-selection", "clipboard"]
        res = subprocess.run(cmd, input=data, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5.0)
        if res.returncode != 0:
            write_fail("CLIPBOARD_ERROR", f"Clipboard write failed with code {res.returncode}")
        write_ok({"length": len(txt)})

    elif sub == "set-image":
        p = args.str("path") or ""
        if not os.path.exists(p):
            write_fail("FILE_ERROR", f"Image not found: {p}")
        raw = Path(p).read_bytes()
        if wl:
            res = subprocess.run(["wl-copy", "--type", "image/png"], input=raw, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5.0)
        else:
            res = subprocess.run(["xclip", "-selection", "clipboard", "-t", "image/png", "-i", p], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5.0)
        if res.returncode != 0:
            write_fail("CLIPBOARD_ERROR", f"Clipboard image write failed with code {res.returncode}")
        write_ok({"path": p, "pngBytes": len(raw)})

    elif sub == "save-image":
        p = args.str("path") or ""
        res = run_cmd(["wl-paste", "--type", "image/png"]) if wl else run_cmd(["xclip", "-selection", "clipboard", "-t", "image/png", "-o"])
        if res.returncode != 0 or not res.stdout:
            write_fail("NO_IMAGE", "Clipboard does not contain a PNG image")
        Path(p).write_bytes(res.stdout)
        write_ok({"path": p, "bytes": len(res.stdout)})

    elif sub == "clear":
        if wl:
            subprocess.run(["wl-copy", "--clear"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5.0)
        else:
            subprocess.run(["xclip", "-selection", "clipboard"], input=b"", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5.0)
        write_ok({"cleared": True})
    else:
        write_fail("INVALID_ARGS", f"Unknown clipboard subcommand: {sub}")


def list_linux_windows(app_filter: str | None = None, pid_filter: int | None = None) -> list[dict[str, Any]]:
    wins: list[dict[str, Any]] = []
    if shutil.which("wmctrl"):
        res = run_cmd(["wmctrl", "-lpG"])
        if res.returncode == 0:
            for line in res.stdout.decode("utf-8", "replace").splitlines():
                parts = line.split(None, 8)
                if len(parts) < 8:
                    continue
                wid_hex, _desk, pid_s, x_s, y_s, w_s, h_s = parts[:7]
                title = parts[8] if len(parts) > 8 else ""
                pid = int(pid_s)
                wid = int(wid_hex, 16)
                comm_path = f"/proc/{pid}/comm"
                app_name = Path(comm_path).read_text().strip() if os.path.exists(comm_path) else ""
                if app_filter and app_filter.lower() not in app_name.lower() and app_filter.lower() not in title.lower():
                    continue
                if pid_filter is not None and pid != pid_filter:
                    continue
                wins.append(
                    {
                        "windowId": wid,
                        "pid": pid,
                        "app": app_name,
                        "title": title,
                        "layer": 0,
                        "isOnScreen": True,
                        "x": float(x_s),
                        "y": float(y_s),
                        "width": float(w_s),
                        "height": float(h_s),
                    }
                )
    return wins


def handle_apps(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    sub = args.positionals[0] if args.positionals else "list"
    active_pid = 0
    if shutil.which("xdotool"):
        r = run_cmd(["xdotool", "getactivewindow", "getwindowpid"])
        if r.returncode == 0 and r.stdout.strip().isdigit():
            active_pid = int(r.stdout.strip())

    if sub == "list":
        wins = list_linux_windows()
        seen: dict[int, dict[str, Any]] = {}
        for w in wins:
            p = w["pid"]
            if p not in seen:
                seen[p] = {"pid": p, "name": w["app"], "isActive": p == active_pid, "isHidden": False}
        write_ok({"apps": list(seen.values())})
    elif sub == "frontmost":
        if active_pid <= 0:
            write_fail("NOT_FOUND", "Could not determine active X11/Wayland application")
        comm = Path(f"/proc/{active_pid}/comm").read_text().strip() if os.path.exists(f"/proc/{active_pid}/comm") else ""
        write_ok({"pid": active_pid, "name": comm, "isActive": True, "isHidden": False})
    elif sub == "activate":
        wins = list_linux_windows(args.str("name") or args.str("app"), args.integer("pid"))
        if not wins:
            write_fail("NOT_FOUND", "Matching window not found")
        wid_hex = hex(wins[0]["windowId"])
        if shutil.which("wmctrl"):
            run_cmd(["wmctrl", "-ia", wid_hex])
        elif shutil.which("xdotool"):
            run_cmd(["xdotool", "windowactivate", str(wins[0]["windowId"])])
        write_ok({"activated": True, "app": wins[0]})
    elif sub == "launch":
        cmd_name = args.str("name") or args.str("app")
        if not cmd_name:
            write_fail("INVALID_ARGS", "apps launch requires --name")
        proc = subprocess.Popen([cmd_name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        write_ok({"launched": True, "pid": proc.pid, "name": cmd_name})
    elif sub == "quit":
        wins = list_linux_windows(args.str("name") or args.str("app"), args.integer("pid"))
        pid = args.integer("pid") or (wins[0]["pid"] if wins else None)
        if not pid:
            write_fail("NOT_FOUND", "Target process not found")
        sig = signal.SIGKILL if args.has("force") else signal.SIGTERM
        os.kill(pid, sig)
        write_ok({"terminated": True, "pid": pid, "force": args.has("force")})
    elif sub == "hide":
        wins = list_linux_windows(args.str("name") or args.str("app"), args.integer("pid"))
        if not wins or not shutil.which("xdotool"):
            write_fail("NOT_FOUND", "Matching window or xdotool not found")
        run_cmd(["xdotool", "windowminimize", str(wins[0]["windowId"])])
        write_ok({"hidden": True, "app": wins[0]})
    else:
        write_fail("INVALID_ARGS", f"Unknown apps subcommand: {sub}")


def handle_windows(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    sub = args.positionals[0] if args.positionals else "list"
    wins = list_linux_windows(args.str("app"), args.integer("pid"))
    if sub == "list":
        write_ok({"windows": wins})
    elif sub in ("focus", "move"):
        tf = args.str("title")
        if tf:
            wins = [w for w in wins if tf.lower() in w["title"].lower()]
        if not wins:
            write_fail("NOT_FOUND", "Matching window not found (ensure wmctrl is installed)")
        idx = args.integer("index", 0) or 0
        w = wins[idx] if 0 <= idx < len(wins) else wins[0]
        wid = w["windowId"]
        if sub == "move":
            nx = int(round(args.flt("x", w["x"]) or 0))
            ny = int(round(args.flt("y", w["y"]) or 0))
            nw = int(round(args.flt("width", w["width"]) or w["width"]))
            nh = int(round(args.flt("height", w["height"]) or w["height"]))
            if shutil.which("wmctrl"):
                run_cmd(["wmctrl", "-ir", hex(wid), "-b", "remove,maximized_vert,maximized_horz"])
                run_cmd(["wmctrl", "-ir", hex(wid), "-e", f"0,{nx},{ny},{nw},{nh}"])
            elif shutil.which("xdotool"):
                run_cmd(["xdotool", "windowmove", str(wid), str(nx), str(ny), "windowsize", str(wid), str(nw), str(nh)])
            w.update({"x": nx, "y": ny, "width": nw, "height": nh})
        if shutil.which("wmctrl"):
            run_cmd(["wmctrl", "-ia", hex(wid)])
        elif shutil.which("xdotool"):
            run_cmd(["xdotool", "windowactivate", str(wid)])
        write_ok({"app": w["app"], "pid": w["pid"], "title": w["title"], "frame": {"x": w["x"], "y": w["y"], "width": w["width"], "height": w["height"]}})
    else:
        write_fail("INVALID_ARGS", f"Unknown windows subcommand: {sub}")


def is_atspi_bus_active() -> bool:
    if os.environ.get("AT_SPI_BUS_ADDRESS"):
        return True
    if not os.environ.get("DBUS_SESSION_BUS_ADDRESS"):
        return False
    if shutil.which("dbus-send"):
        res = run_cmd(
            [
                "dbus-send",
                "--session",
                "--dest=org.a11y.Bus",
                "--type=method_call",
                "--print-reply",
                "/org/a11y/bus",
                "org.a11y.Bus.GetAddress",
            ],
            timeout=3.0,
        )
        return res.returncode == 0
    return False


def handle_ax(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    try:
        import gi  # type: ignore

        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi  # type: ignore
    except Exception:
        write_fail(
            "AT_SPI_UNAVAILABLE",
            "Linux AT-SPI2 Python bindings not installed (`sudo apt install python3-gi gir1.2-atspi-2.0`).",
        )

    if not is_atspi_bus_active():
        write_fail(
            "AT_SPI_UNAVAILABLE",
            "AT-SPI accessibility D-Bus (org.a11y.Bus) is not running in this session.",
        )

    desktop = Atspi.get_desktop(0)
    app_filter = (args.str("app") or "").lower()
    pid_filter = args.integer("pid")
    target_app = None
    for i in range(desktop.get_child_count()):
        a = desktop.get_child_at_index(i)
        if not a:
            continue
        if pid_filter and a.get_process_id() == pid_filter:
            target_app = a
            break
        if app_filter and app_filter in (a.get_name() or "").lower():
            target_app = a
            break
        if not app_filter and not pid_filter and target_app is None and a.get_child_count() > 0:
            target_app = a

    if target_app is None:
        write_fail("NOT_FOUND", "Target AT-SPI accessible application not found")

    def serialize_atspi(node: Any, path_str: str) -> dict[str, Any]:
        role_name = node.get_role_name() or ""
        out: dict[str, Any] = {"path": path_str, "role": role_name}
        nm = node.get_name() or ""
        if nm:
            out["title"] = nm
        desc = node.get_description() or ""
        if desc:
            out["description"] = desc
        try:
            comp = node.get_component_iface()
            if comp:
                ext = comp.get_extents(Atspi.CoordType.SCREEN)
                if ext.width > 0 and ext.height > 0:
                    out["frame"] = {
                        "x": float(ext.x),
                        "y": float(ext.y),
                        "width": float(ext.width),
                        "height": float(ext.height),
                        "centerX": round(ext.x + ext.width / 2.0, 1),
                        "centerY": round(ext.y + ext.height / 2.0, 1),
                    }
        except Exception:
            pass
        try:
            act_iface = node.get_action_iface()
            if act_iface and act_iface.get_n_actions() > 0:
                out["actions"] = [act_iface.get_action_name(k) for k in range(act_iface.get_n_actions())]
        except Exception:
            pass
        return out

    sub = args.positionals[0] if args.positionals else "tree"
    if sub == "tree":
        max_d = args.integer("depth", 5) or 5
        max_n = args.integer("max-nodes", 300) or 300
        inter = args.has("interactive")
        nodes: list[dict[str, Any]] = []

        def walk(el: Any, p: str, d: int) -> None:
            if len(nodes) >= max_n or el is None:
                return
            item = serialize_atspi(el, p or "root")
            if (not inter) or bool(item.get("actions")):
                item["depth"] = d
                nodes.append(item)
            if d >= max_d or len(nodes) >= max_n:
                return
            for k in range(el.get_child_count()):
                ch = el.get_child_at_index(k)
                walk(ch, f"{p}.{k}" if p else str(k), d + 1)

        walk(target_app, "", 0)
        write_ok({"app": target_app.get_name() or "", "pid": target_app.get_process_id(), "count": len(nodes), "truncated": len(nodes) >= max_n, "nodes": nodes})

    def resolve_or_find() -> tuple[Any, str]:
        p_arg = args.str("path")
        if p_arg:
            cur = target_app
            if p_arg != "root":
                for seg in p_arg.split("."):
                    cur = cur.get_child_at_index(int(seg))
                    if cur is None:
                        write_fail("NOT_FOUND", f"AT-SPI path not found: {p_arg}")
            return cur, p_arg
        rf, tf, xf = args.str("role"), (args.str("title") or "").lower(), (args.str("text") or "").lower()
        max_d = args.integer("depth", 8) or 8
        matches: list[tuple[Any, str]] = []

        def walk_find(el: Any, p: str, d: int) -> None:
            if len(matches) >= 30 or el is None:
                return
            rn = el.get_role_name() or ""
            nm = (el.get_name() or "").lower()
            ds = (el.get_description() or "").lower()
            ok_m = normalize_role_match(rn, rf)
            if ok_m and tf and tf not in nm and tf not in ds:
                ok_m = False
            if ok_m and xf and xf not in f"{nm} {ds}":
                ok_m = False
            if ok_m and p:
                matches.append((el, p))
            if d >= max_d:
                return
            for k in range(el.get_child_count()):
                walk_find(el.get_child_at_index(k), f"{p}.{k}" if p else str(k), d + 1)

        walk_find(target_app, "", 0)
        if sub == "find":
            write_ok({"app": target_app.get_name() or "", "count": len(matches), "matches": [serialize_atspi(m[0], m[1]) for m in matches]})
        idx = args.integer("index", 0) or 0
        if idx >= len(matches):
            write_fail("NOT_FOUND", "Matching AT-SPI element not found")
        return matches[idx]

    if sub == "find":
        resolve_or_find()
    elif sub == "action":
        el, mp = resolve_or_find()
        act_iface = el.get_action_iface()
        ser = serialize_atspi(el, mp)
        if not act_iface or act_iface.get_n_actions() == 0:
            write_fail("AX_ACTION_FAILED", "Element exposes no AT-SPI actions", {"element": ser})
        act_iface.do_action(0)
        write_ok({"action": act_iface.get_action_name(0), "element": ser})
    elif sub == "set":
        val = sys.stdin.read() if args.has("stdin") else (args.str("value") or "")
        el, mp = resolve_or_find()
        edit = el.get_editable_text_iface()
        ser = serialize_atspi(el, mp)
        if not edit:
            write_fail("AX_SET_FAILED", "Element does not implement EditableText", {"element": ser})
        edit.set_text_contents(val)
        write_ok({"set": True, "element": ser})
    else:
        write_fail("INVALID_ARGS", f"Unknown ax subcommand: {sub}")


def handle_ocr(args: ParsedArgs) -> "NoReturn":  # type: ignore[name-defined]
    img_path = args.str("image") or ""
    if not os.path.exists(img_path):
        write_fail("FILE_ERROR", f"Image not found: {img_path}")
    if not shutil.which("tesseract"):
        write_fail("MISSING_TOOL", "Install tesseract-ocr (`sudo apt install tesseract-ocr tesseract-ocr-chi-sim`)")

    pw, ph = read_png_dimensions(img_path)
    img_w = float(pw or args.flt("logical-width", 1920.0) or 1920.0)
    img_h = float(ph or args.flt("logical-height", 1080.0) or 1080.0)
    ox = args.flt("origin-x", 0.0) or 0.0
    oy = args.flt("origin-y", 0.0) or 0.0
    lw = args.flt("logical-width", img_w) or img_w
    lh = args.flt("logical-height", img_h) or img_h
    min_c = args.flt("min-confidence", 0.25) or 0.25

    # Map BCP-47 lang tags to Tesseract lang codes when available
    avail_res = run_cmd(["tesseract", "--list-langs"])
    avail = set(avail_res.stdout.decode("utf-8", "replace").splitlines()[1:]) if avail_res.returncode == 0 else {"eng"}
    tess_langs: list[str] = []
    for tag in (args.str("lang") or "zh-Hans,en-US").split(","):
        tl = tag.strip().lower()
        if "hans" in tl or tl in ("zh", "chi_sim"):
            if "chi_sim" in avail and "chi_sim" not in tess_langs:
                tess_langs.append("chi_sim")
        elif "hant" in tl or tl == "chi_tra":
            if "chi_tra" in avail and "chi_tra" not in tess_langs:
                tess_langs.append("chi_tra")
        elif "en" in tl:
            if "eng" in avail and "eng" not in tess_langs:
                tess_langs.append("eng")
    lang_arg = "+".join(tess_langs) if tess_langs else "eng"

    res = run_cmd(["tesseract", img_path, "stdout", "-l", lang_arg, "tsv"], timeout=30.0)
    if res.returncode != 0:
        write_fail("OCR_ERROR", res.stderr.decode("utf-8", "replace").strip() or "tesseract failed")
    write_ok(parse_tesseract_tsv(res.stdout.decode("utf-8", "replace"), ox, oy, lw, lh, img_w, img_h, min_c))


def main() -> None:
    if len(sys.argv) < 2:
        write_fail("INVALID_ARGS", "Usage: linux_bridge.py <permissions|displays|screenshot|mouse|keyboard|clipboard|apps|windows|ax|ocr> ...")
    domain = sys.argv[1]
    parsed = parse_args(sys.argv[2:])
    if domain == "permissions":
        handle_permissions()
    elif domain == "displays":
        write_ok({"displays": get_displays_list()})
    elif domain == "screenshot":
        handle_screenshot(parsed)
    elif domain == "mouse":
        handle_mouse(parsed)
    elif domain == "keyboard":
        handle_keyboard(parsed)
    elif domain == "clipboard":
        handle_clipboard(parsed)
    elif domain == "apps":
        handle_apps(parsed)
    elif domain == "windows":
        handle_windows(parsed)
    elif domain == "ax":
        handle_ax(parsed)
    elif domain == "ocr":
        handle_ocr(parsed)
    else:
        write_fail("INVALID_ARGS", f"Unknown command: {domain}")


if __name__ == "__main__":
    main()
