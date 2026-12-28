import UIKit

/// Wry hosts the WKWebView as a full-size child of a native UIView. WebKit
/// may paint its internally panned layout underneath the status clock even
/// when CSS visual-viewport coordinates appear correct. This native sibling
/// occupies only UIKit's top unsafe area, regardless of WebKit pan/keyboard.
/// It neither changes the webview frame nor consumes gestures/accessibility.
@MainActor
final class NativeStatusBarCover: UIView {
    // Same fallback as the iOS Tauri window background, used only if neither
    // host nor webview provides an opaque color. Wry sets both from config.
    private static let nightBackground = UIColor(red: 11 / 255, green: 13 / 255,
                                                  blue: 22 / 255, alpha: 1)

    static func install(above webview: UIView) -> NativeStatusBarCover? {
        guard let host = webview.superview else { return nil }
        if let existing = host.subviews.compactMap({ $0 as? NativeStatusBarCover }).first {
            existing.backgroundColor = opaqueBackground(host: host, webview: webview)
            host.bringSubviewToFront(existing)
            return existing
        }
        let cover = NativeStatusBarCover(frame: .zero)
        cover.translatesAutoresizingMaskIntoConstraints = false
        cover.backgroundColor = opaqueBackground(host: host, webview: webview)
        cover.isOpaque = true
        cover.isUserInteractionEnabled = false
        cover.isAccessibilityElement = false
        cover.accessibilityElementsHidden = true
        host.insertSubview(cover, aboveSubview: webview)
        NSLayoutConstraint.activate([
            cover.topAnchor.constraint(equalTo: host.topAnchor),
            cover.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            cover.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            cover.bottomAnchor.constraint(equalTo: host.safeAreaLayoutGuide.topAnchor)
        ])
        // If the host is already safe-area clipped this naturally resolves to
        // zero height. Rotation and container changes follow the layout guide.
        return cover
    }

    private static func opaqueBackground(host: UIView, webview: UIView) -> UIColor {
        for candidate in [host.backgroundColor, webview.backgroundColor] {
            if let color = candidate,
               color.resolvedColor(with: host.traitCollection).cgColor.alpha >= 1 {
                // Preserve UIKit dynamic colors, including appearance changes.
                return color
            }
        }
        return nightBackground
    }
}
