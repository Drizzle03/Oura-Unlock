// On-screen gesture HUD for the bridge. A long-running process: the bridge
// spawns it and writes one JSON command per line on stdin.
//
//   {"type":"show","title":"다음 슬라이드","subtitle":"오른쪽으로 기울이기","icon":"→","tone":"ok"}
//   {"type":"quit"}
//
// tone: ok | test | blocked | error. Each show replaces the current card and
// auto-hides. The window is click-through, never key/main and never activates
// this app, so a full-screen presentation keeps keyboard focus. Exits when
// stdin closes (bridge gone), so it can't outlive the bridge.
//
// OURA_HUD_DEBUG=1 logs every command and the frontmost app to stderr.

import AppKit
import QuartzCore

let debug = ProcessInfo.processInfo.environment["OURA_HUD_DEBUG"] == "1"
/** Stretches animations and the hold time (for screenshots while testing). */
let slow = Double(ProcessInfo.processInfo.environment["OURA_HUD_SLOW"] ?? "") ?? 1

func log(_ s: String) {
  FileHandle.standardError.write((s + "\n").data(using: .utf8)!)
}

func rgb(_ hex: UInt32, _ alpha: CGFloat = 1) -> NSColor {
  NSColor(
    srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
    blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
}

struct Tone {
  let accent: NSColor
  let badge: String?
}

let tones: [String: Tone] = [
  "ok": Tone(accent: rgb(0x94bbb6), badge: nil),
  "test": Tone(accent: rgb(0xf5b942), badge: "테스트 모드"),
  "blocked": Tone(accent: rgb(0xff6b5e), badge: "차단됨"),
  "error": Tone(accent: rgb(0xff6b5e), badge: "오류"),
]

/** Glyphs the bridge sends, drawn as SF Symbols so they match the system HUDs. */
let symbols: [String: String] = [
  "→": "arrow.right", "←": "arrow.left", "↑": "arrow.up", "↓": "arrow.down",
  "⏯": "playpause.fill", "⏭": "forward.end.fill", "⏮": "backward.end.fill",
  "🔇": "speaker.slash.fill", "🔊": "speaker.wave.3.fill", "🔉": "speaker.wave.1.fill",
  "⌨": "keyboard", "🖱": "computermouse.fill", "🚀": "arrow.up.forward.app.fill",
  "🔔": "bell.fill", "⚙": "terminal.fill", "✓": "checkmark.circle.fill", "⏻": "power",
  "⏸": "pause.circle.fill",
]

/** Never key or main: the panel can't take focus even if something asks it to. */
final class HudPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

final class Hud {
  let height: CGFloat = 124
  let minWidth: CGFloat = 260
  let maxWidth: CGFloat = 460
  let radius: CGFloat = 22

  let panel: HudPanel
  let blur = NSVisualEffectView()
  let card = NSView()
  let iconView = NSImageView()
  let iconText = NSTextField(labelWithString: "")
  let title = NSTextField(labelWithString: "")
  let subtitle = NSTextField(labelWithString: "")
  let badge = NSTextField(labelWithString: "")
  let badgeBox = NSView()
  var hideWork: DispatchWorkItem?
  var generation = 0

  init() {
    panel = HudPanel(
      contentRect: NSRect(x: 0, y: 0, width: minWidth, height: height),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = .screenSaver
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.becomesKeyOnlyIfNeeded = true
    panel.isFloatingPanel = true
    panel.animationBehavior = .none
    panel.appearance = NSAppearance(named: .darkAqua)
    panel.alphaValue = 0

    let root = NSView(frame: NSRect(x: 0, y: 0, width: minWidth, height: height))
    root.wantsLayer = true
    panel.contentView = root

    card.frame = root.bounds
    card.autoresizingMask = [.width, .height]
    card.wantsLayer = true
    root.addSubview(card)

    blur.frame = card.bounds
    blur.autoresizingMask = [.width, .height]
    blur.material = .hudWindow
    blur.blendingMode = .behindWindow
    blur.state = .active
    blur.wantsLayer = true
    blur.layer?.cornerRadius = radius
    blur.layer?.cornerCurve = .continuous
    blur.layer?.masksToBounds = true
    card.addSubview(blur)

    // A darker wash under the content so white text stays readable over bright slides.
    let wash = NSView(frame: card.bounds)
    wash.autoresizingMask = [.width, .height]
    wash.wantsLayer = true
    wash.layer?.backgroundColor = NSColor(white: 0.05, alpha: 0.56).cgColor
    wash.layer?.cornerRadius = radius
    wash.layer?.cornerCurve = .continuous
    wash.layer?.borderWidth = 1
    wash.layer?.borderColor = NSColor(white: 1, alpha: 0.12).cgColor
    card.addSubview(wash)

    iconView.imageScaling = .scaleProportionallyUpOrDown
    card.addSubview(iconView)
    iconText.font = .systemFont(ofSize: 34)
    iconText.alignment = .center
    card.addSubview(iconText)

    for (label, size, weight, color) in [
      (title, CGFloat(18), NSFont.Weight.semibold, NSColor.white),
      (subtitle, CGFloat(12.5), NSFont.Weight.medium, NSColor(white: 1, alpha: 0.62)),
    ] {
      label.font = .systemFont(ofSize: size, weight: weight)
      label.textColor = color
      label.alignment = .center
      label.lineBreakMode = .byTruncatingTail
      label.maximumNumberOfLines = 1
      card.addSubview(label)
    }

    badgeBox.wantsLayer = true
    badgeBox.layer?.cornerCurve = .continuous
    card.addSubview(badgeBox)
    badge.font = .systemFont(ofSize: 10.5, weight: .bold)
    badge.alignment = .center
    badgeBox.addSubview(badge)
  }

  func show(title t: String, subtitle s: String, icon: String, tone toneName: String) {
    let tone = tones[toneName] ?? tones["ok"]!
    generation += 1
    let gen = generation
    hideWork?.cancel()

    title.stringValue = t
    subtitle.stringValue = s
    subtitle.isHidden = s.isEmpty

    // Width follows the title so long Korean labels aren't cut off.
    let textWidth = max(title.intrinsicContentSize.width, subtitle.intrinsicContentSize.width)
    let width = min(maxWidth, max(minWidth, ceil(textWidth) + 64))

    let iconSize: CGFloat = 38
    let iconRect = NSRect(x: (width - iconSize) / 2, y: height - 20 - iconSize, width: iconSize, height: iconSize)
    if let name = symbols[icon],
      let img = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: 30, weight: .semibold))
    {
      iconView.image = img
      iconView.contentTintColor = tone.accent
      iconView.frame = iconRect
      iconView.isHidden = false
      iconText.isHidden = true
    } else {
      iconText.stringValue = icon
      iconText.textColor = tone.accent
      iconText.sizeToFit()
      iconText.frame = NSRect(
        x: 0, y: iconRect.midY - iconText.frame.height / 2, width: width, height: iconText.frame.height)
      iconText.isHidden = false
      iconView.isHidden = true
    }

    let titleH = title.intrinsicContentSize.height
    let subH = subtitle.intrinsicContentSize.height
    let titleY: CGFloat = s.isEmpty ? 26 : 38
    title.frame = NSRect(x: 16, y: titleY, width: width - 32, height: titleH)
    subtitle.frame = NSRect(x: 16, y: 18, width: width - 32, height: subH)

    if let b = tone.badge {
      badge.stringValue = b
      badge.textColor = tone.accent
      let bs = badge.intrinsicContentSize
      let bw = ceil(bs.width) + 14
      let bh: CGFloat = 18
      badgeBox.frame = NSRect(x: width - bw - 10, y: height - bh - 10, width: bw, height: bh)
      badgeBox.layer?.cornerRadius = bh / 2
      badgeBox.layer?.backgroundColor = tone.accent.withAlphaComponent(0.2).cgColor
      badge.frame = NSRect(x: 0, y: (bh - bs.height) / 2, width: bw, height: bs.height)
      badgeBox.isHidden = false
    } else {
      badgeBox.isHidden = true
    }

    // Main screen (the one with the menu bar), lower third, like the system volume HUD.
    let screen = NSScreen.screens.first ?? NSScreen.main!
    let f = screen.frame
    let frame = NSRect(
      x: round(f.midX - width / 2), y: round(f.minY + f.height * 0.2), width: width, height: height)
    panel.setFrame(frame, display: true)
    panel.invalidateShadow()

    let wasVisible = panel.isVisible && panel.alphaValue > 0.01
    panel.orderFrontRegardless()  // shows without activating this app
    pop(from: wasVisible ? 0.97 : 0.88, width: width)
    NSAnimationContext.runAnimationGroup { ctx in
      ctx.duration = (wasVisible ? 0.06 : 0.15) * slow
      ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
      panel.animator().alphaValue = 1
    }

    if debug {
      let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "?"
      log("shown title=\(t) tone=\(toneName) frontmost=\(front) hudActive=\(NSApp.isActive) key=\(panel.isKeyWindow)")
    }

    let work = DispatchWorkItem { [weak self] in self?.hide(gen) }
    hideWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.9 * slow, execute: work)
  }

  /** Scale the card up to 1 around its centre (the layer's anchor is its corner). */
  func pop(from scale: CGFloat, width: CGFloat) {
    guard let layer = card.layer else { return }
    let cx = width / 2
    let cy = height / 2
    var start = CATransform3DMakeTranslation(cx, cy, 0)
    start = CATransform3DScale(start, scale, scale, 1)
    start = CATransform3DTranslate(start, -cx, -cy, 0)
    let anim = CABasicAnimation(keyPath: "transform")
    anim.fromValue = NSValue(caTransform3D: start)
    anim.toValue = NSValue(caTransform3D: CATransform3DIdentity)
    anim.duration = 0.18 * slow
    anim.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1.15)
    layer.removeAnimation(forKey: "pop")
    layer.add(anim, forKey: "pop")
  }

  func hide(_ gen: Int) {
    guard gen == generation else { return }
    NSAnimationContext.runAnimationGroup({ ctx in
      ctx.duration = 0.25 * slow
      ctx.timingFunction = CAMediaTimingFunction(name: .easeIn)
      panel.animator().alphaValue = 0
    }) { [weak self] in
      guard let self, gen == self.generation else { return }
      self.panel.orderOut(nil)
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)  // no Dock icon, no menu bar
let hud = Hud()

func handle(_ line: String) {
  guard let data = line.data(using: .utf8),
    let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let type = obj["type"] as? String
  else {
    if !line.trimmingCharacters(in: .whitespaces).isEmpty { log("bad command: \(line.prefix(200))") }
    return
  }
  if debug { log("recv \(line)") }
  switch type {
  case "show":
    hud.show(
      title: String((obj["title"] as? String ?? "").prefix(60)),
      subtitle: String((obj["subtitle"] as? String ?? "").prefix(80)),
      icon: String((obj["icon"] as? String ?? "").prefix(4)),
      tone: obj["tone"] as? String ?? "ok")
  case "quit":
    exit(0)
  default:
    log("unknown command: \(type)")
  }
}

signal(SIGPIPE, SIG_IGN)
Thread {
  while let line = readLine(strippingNewline: true) {
    DispatchQueue.main.async { handle(line) }
  }
  DispatchQueue.main.async { exit(0) }  // stdin closed: the bridge is gone
}.start()

if debug { log("ready") }
app.run()
