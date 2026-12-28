import UIKit
import WebKit

/// Keep the floating web navigation out of a docked native software keyboard.
/// UIKit owns the screen-coordinate keyboard geometry; no WebKit viewport
/// offset guessing, focus/field content reads, native IPC, or permissions.
@MainActor final class NativeKeyboardDock {
    private weak var webview: WKWebView?
    private var observers: [NSObjectProtocol] = []
    private var state = VisibilityState()

    enum VisibilityEvent: Equatable { case willShow, frameWillChange, frameDidChange, willHide, didHide, resume }
    enum GeometryEvidence: Equatable { case docked, accessory, clear, ambiguous }

    /// A frame notification can be converted in a different orientation
    /// from the one in which it was produced. On iPhone, ambiguity alone
    /// must not revoke a previously confirmed software-keyboard session.
    struct VisibilityState {
        private(set) var visible = false
        private(set) var hiding = false

        @discardableResult
        mutating func apply(_ event: VisibilityEvent, geometry: GeometryEvidence, isPhone: Bool) -> Bool {
            switch event {
            case .didHide:
                visible = false
                hiding = false
            case .willHide:
                hiding = true
            case .resume:
                // Reconcile a missed hide while this scene was inactive.
                visible = geometry == .docked
                hiding = false
            case .willShow:
                hiding = false
                fallthrough
            case .frameWillChange, .frameDidChange:
                if geometry == .docked {
                    visible = true
                    if event == .frameDidChange { hiding = false }
                } else if event == .frameDidChange &&
                    (!isPhone || hiding || geometry == .accessory || geometry == .clear) {
                    visible = false
                    hiding = false
                }
            }
            return visible
        }
    }

    init(webview: WKWebView) {
        self.webview = webview
        let center = NotificationCenter.default
        for name in [UIResponder.keyboardWillShowNotification,
                     UIResponder.keyboardDidShowNotification,
                     UIResponder.keyboardWillChangeFrameNotification,
                     UIResponder.keyboardDidChangeFrameNotification,
                     UIResponder.keyboardWillHideNotification,
                     UIResponder.keyboardDidHideNotification,
                     UIScene.didActivateNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
                // UIKit notifications above are delivered on the main queue.
                DispatchQueue.main.async { self?.receive(notification) }
            })
        }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    /// Use the owning window's bounds, not a WebView that may already have
    /// resized/panned. A small hardware-keyboard accessory or floating iPad
    /// keyboard is not a full-edge docked obstruction.
    static func isDocked(_ frame: CGRect, in bounds: CGRect) -> Bool {
        guard [frame.minX, frame.minY, frame.width, frame.height,
               bounds.minX, bounds.minY, bounds.width, bounds.height].allSatisfy({ $0.isFinite }),
              frame.width > 0, frame.height > 0, bounds.width > 0, bounds.height > 0 else { return false }
        let overlap = frame.intersection(bounds)
        guard !overlap.isNull else { return false }
        let bottom = overlap.height > 80 &&
            overlap.width >= bounds.width * 0.75 && overlap.maxY >= bounds.maxY - 2
        // During rotation UIKit can retain a portrait software keyboard as
        // a full-height obstruction at either landscape side. A bottom-only
        // classifier would restore the dock over the focused field/accessory.
        let landscapeSide = bounds.width > bounds.height && overlap.width > 80 &&
            overlap.height >= bounds.height * 0.75 &&
            (overlap.minX <= bounds.minX + 2 || overlap.maxX >= bounds.maxX - 2)
        return bottom || landscapeSide
    }

    /// Only clear evidence in the owning window's current coordinate space
    /// may restore an iPhone dock without an explicit hide notification.
    /// A narrow, stale portrait frame outside a landscape window is ambiguous.
    static func geometry(_ frame: CGRect, in bounds: CGRect, guide: CGRect?) -> GeometryEvidence {
        if isDocked(frame, in: bounds) { return .docked }
        // Use the guide only when the notification is ambiguous: an explicit
        // current-coordinate dismissal/accessory cannot be vetoed by a guide
        // still holding the previous animation's frame.
        let fallback: GeometryEvidence = (guide.map { isDocked($0, in: bounds) } ?? false) ? .docked : .ambiguous
        guard [frame.minX, frame.minY, frame.width, frame.height,
               bounds.minX, bounds.minY, bounds.width, bounds.height].allSatisfy({ $0.isFinite }),
              frame.width > 0, frame.height > 0, bounds.width > 0, bounds.height > 0 else { return fallback }
        let coverage = min(frame.maxX, bounds.maxX) - max(frame.minX, bounds.minX)
        guard coverage >= bounds.width * 0.75 else { return fallback }
        if frame.minY >= bounds.maxY { return .clear }
        // A full-width hardware input accessory at the bottom, not an
        // arbitrary sliver clipped from a software keyboard during rotation.
        if frame.height <= 80 && frame.maxY >= bounds.maxY - 2 &&
            frame.minY >= bounds.maxY - 80 { return .accessory }
        return fallback
    }

    private func receive(_ notification: Notification) {
        guard let webview = webview, let window = webview.window,
              let scene = window.windowScene else { return }
        let screen = scene.screen
        let isPhone = window.traitCollection.userInterfaceIdiom == .phone
        if notification.name == UIScene.didActivateNotification {
            guard isPhone, let activatedScene = notification.object as? UIScene,
                  activatedScene === scene else { return }
            window.layoutIfNeeded()
            let docked = Self.isDocked(window.keyboardLayoutGuide.layoutFrame, in: window.bounds)
            publish(state.apply(.resume, geometry: docked ? .docked : .clear, isPhone: true), in: webview)
            return
        }
        if let sourceScreen = notification.object as? UIScreen, sourceScreen !== screen { return }
        if (notification.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? NSNumber)?.boolValue == false { return }
        if notification.name == UIResponder.keyboardDidHideNotification {
            publish(state.apply(.didHide, geometry: .clear, isPhone: isPhone), in: webview)
            return
        }
        if notification.name == UIResponder.keyboardWillHideNotification {
            state.apply(.willHide, geometry: .ambiguous, isPhone: isPhone)
            return
        }
        guard let frame = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let completed = notification.name == UIResponder.keyboardDidChangeFrameNotification ||
            notification.name == UIResponder.keyboardDidShowNotification
        let converted = window.convert(frame, from: screen.coordinateSpace)
        // UIKit's layout guide provides a second independent, window-local
        // obstruction measurement after a completed iPhone keyboard change.
        // Keep iPad floating-keyboard behavior wholly frame-based.
        // A pending explicit hide must not be vetoed by a stale guide frame.
        let guide: CGRect? = isPhone && completed && !state.hiding ? window.keyboardLayoutGuide.layoutFrame : nil
        let evidence = Self.geometry(converted, in: window.bounds, guide: guide)
        let event: VisibilityEvent = completed ? .frameDidChange :
            (notification.name == UIResponder.keyboardWillShowNotification ? .willShow : .frameWillChange)
        let visible = state.apply(event, geometry: evidence, isPhone: isPhone)
        if visible || completed { publish(visible, in: webview) }
    }

    private func publish(_ visible: Bool, in webview: WKWebView) {
        // Static UI strings only. Do not query or interpolate any page data.
        let script = visible
            ? "document.documentElement.setAttribute('data-native-ios-keyboard', 'true')"
            : "document.documentElement.removeAttribute('data-native-ios-keyboard')"
        webview.evaluateJavaScript(script) { _, error in
            if error != nil { NSLog("XrapaNet: native keyboard dock UI update unavailable") }
        }
    }
}
