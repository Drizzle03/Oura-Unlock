// Tiny input helper for the bridge. AppleScript can't press media keys or
// click the mouse, so the bridge compiles this on first use and calls it with
// a subcommand. Exit code 0 = done, 1 = failed (reason on stderr), 2 = usage.
//
//   helper ax-check                   prints "true"/"false" (never prompts)
//   helper media <command>            play_pause | next | previous | volume_up | volume_down | mute
//   helper mouse <op>                 click | scroll_up | scroll_down

import AppKit
import ApplicationServices

// NX_KEYTYPE_* from IOKit/hidsystem/ev_keymap.h.
let mediaKeys: [String: Int32] = [
  "play_pause": 16, "next": 17, "previous": 18,
  "volume_up": 0, "volume_down": 1, "mute": 7,
]

func fail(_ message: String, code: Int32 = 1) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(code)
}

/** Media keys are NSSystemDefined events (subtype 8), not ordinary key codes. */
func postMediaKey(_ key: Int32) {
  for down in [true, false] {
    let state: Int32 = down ? 0xA : 0xB
    guard let event = NSEvent.otherEvent(
      with: .systemDefined, location: .zero,
      modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state) << 8),
      timestamp: 0, windowNumber: 0, context: nil, subtype: 8,
      data1: Int((key << 16) | (state << 8)), data2: -1)
    else { fail("미디어 키 이벤트를 만들지 못했습니다.") }
    event.cgEvent?.post(tap: .cghidEventTap)
  }
}

func mouse(_ op: String) {
  guard let here = CGEvent(source: nil)?.location else { fail("마우스 위치를 읽지 못했습니다.") }
  switch op {
  case "click":
    for type in [CGEventType.leftMouseDown, .leftMouseUp] {
      CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: here, mouseButton: .left)?
        .post(tap: .cghidEventTap)
    }
  case "scroll_up", "scroll_down":
    let lines: Int32 = op == "scroll_up" ? 5 : -5
    CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0)?
      .post(tap: .cghidEventTap)
  default:
    fail("unknown mouse op: \(op)", code: 2)
  }
}

let args = CommandLine.arguments.dropFirst()
switch (args.first, args.dropFirst().first) {
case ("ax-check", _):
  print(AXIsProcessTrusted() ? "true" : "false")
case ("media", let cmd?):
  guard let key = mediaKeys[cmd] else { fail("unknown media command: \(cmd)", code: 2) }
  postMediaKey(key)
case ("mouse", let op?):
  mouse(op)
default:
  fail("usage: helper ax-check | media <command> | mouse <op>", code: 2)
}
