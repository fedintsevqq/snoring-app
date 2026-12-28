import UIKit
import WebKit

/// Keep the floating web navigation out of a docked native software keyboard.
/// UIKit owns the screen-coordinate keyboard geometry; no WebKit viewport
/// offset guessing, focus/field content reads, native IPC, or permissions.
@MainActor final class NativeKeyboardDock {
    private weak var webview: WKWebView?
    private var observers: [NSObjectProtocol] = []

    init(webview: WKWebView) {
        self.webview = webview
        let center = NotificationCenter.default
        for name in [UIResponder.keyboardWillShowNotification,
                     UIResponder.keyboardWillChangeFrameNotification,
                     UIResponder.keyboardDidChangeFrameNotification,
                     UIResponder.keyboardDidHideNotification] {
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

    private func receive(_ notification: Notification) {
        guard let webview = webview, let window = webview.window,
              let screen = window.windowScene?.screen else { return }
        if let sourceScreen = notification.object as? UIScreen, sourceScreen !== screen { return }
        if (notification.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? NSNumber)?.boolValue == false { return }
        if notification.name == UIResponder.keyboardDidHideNotification {
            publish(false, in: webview)
            return
        }
        guard let frame = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let docked = Self.isDocked(window.convert(frame, from: screen.coordinateSpace), in: window.bounds)
        // Hide before the opening transition. Restore only once the keyboard
        // has moved away; a will-change frame must not expose the dock early.
        if docked || notification.name == UIResponder.keyboardDidChangeFrameNotification {
            publish(docked, in: webview)
        }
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
