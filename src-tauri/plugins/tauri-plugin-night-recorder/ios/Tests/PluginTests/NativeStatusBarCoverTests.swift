import UIKit
import XCTest
@testable import tauri_plugin_night_recorder

final class NativeStatusBarCoverTests: XCTestCase {
    @MainActor
    func testNativeSiblingDoesNotChangeWebviewFrameOrFocusHandling() throws {
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let webview = UIView(frame: host.bounds)
        host.addSubview(webview)
        let frame = webview.frame
        let cover = try XCTUnwrap(NativeStatusBarCover.install(above: webview))
        XCTAssertTrue(host.subviews.last === cover)
        XCTAssertEqual(webview.frame, frame)
        XCTAssertFalse(cover.translatesAutoresizingMaskIntoConstraints)
        XCTAssertFalse(cover.isUserInteractionEnabled)
        XCTAssertFalse(cover.isAccessibilityElement)
        XCTAssertTrue(cover.accessibilityElementsHidden)
        XCTAssertTrue(cover.isOpaque)
    }

    @MainActor
    func testTopOnlyUsesNativeSafeAreaLayoutGuideAndTracksHostSize() throws {
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let webview = UIView(frame: host.bounds)
        host.addSubview(webview)
        let cover = try XCTUnwrap(NativeStatusBarCover.install(above: webview))
        let constraints = host.constraints.filter { ($0.firstItem as? UIView) === cover }
        XCTAssertEqual(constraints.count, 4)
        XCTAssertTrue(constraints.allSatisfy(\.isActive))
        XCTAssertTrue(constraints.contains {
            $0.firstAttribute == .top && $0.secondAttribute == .top && ($0.secondItem as? UIView) === host
        })
        XCTAssertTrue(constraints.contains {
            $0.firstAttribute == .bottom && $0.secondAttribute == .top &&
                ($0.secondItem as? UILayoutGuide) === host.safeAreaLayoutGuide
        })
        host.layoutIfNeeded()
        XCTAssertEqual(cover.frame.height, host.safeAreaInsets.top, accuracy: 0.1)
        XCTAssertEqual(cover.frame.width, 390, accuracy: 0.1)
        host.frame.size = CGSize(width: 844, height: 390)
        host.setNeedsLayout()
        host.layoutIfNeeded()
        XCTAssertEqual(cover.frame.width, 844, accuracy: 0.1)
        XCTAssertEqual(cover.frame.height, host.safeAreaInsets.top, accuracy: 0.1)
    }

    @MainActor
    func testRepeatedHookReusesSingleCoverAndRefreshesOpaqueNativeColor() throws {
        let host = UIView()
        host.backgroundColor = .black
        let webview = UIView()
        host.addSubview(webview)
        let cover = try XCTUnwrap(NativeStatusBarCover.install(above: webview))
        XCTAssertEqual(cover.backgroundColor, .black)
        host.backgroundColor = .darkGray
        XCTAssertTrue(NativeStatusBarCover.install(above: webview) === cover)
        XCTAssertEqual(cover.backgroundColor, .darkGray)
        XCTAssertEqual(host.subviews.filter { $0 is NativeStatusBarCover }.count, 1)
    }

    @MainActor
    func testTransparentColorsUseOpaqueFallbackAndDetachedViewsFailSafely() throws {
        let webview = UIView()
        XCTAssertNil(NativeStatusBarCover.install(above: webview))
        let host = UIView()
        host.backgroundColor = .clear
        webview.backgroundColor = .clear
        host.addSubview(webview)
        let cover = try XCTUnwrap(NativeStatusBarCover.install(above: webview))
        XCTAssertEqual(cover.backgroundColor?.cgColor.alpha ?? 0, 1, accuracy: 0.01)
    }
}
