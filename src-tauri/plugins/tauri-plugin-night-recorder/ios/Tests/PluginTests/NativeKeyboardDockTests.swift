import XCTest
import UIKit
@testable import tauri_plugin_night_recorder

final class NativeKeyboardDockTests: XCTestCase {
    @MainActor func testDockedKeyboardButNotHardwareAccessoryOrOffscreenFrame() {
        let window = CGRect(x: 0, y: 0, width: 390, height: 844)
        XCTAssertTrue(NativeKeyboardDock.isDocked(CGRect(x: 0, y: 470, width: 390, height: 374), in: window))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 0, y: 800, width: 390, height: 44), in: window))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 0, y: 844, width: 390, height: 374), in: window))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 0, y: 0, width: 0, height: 0), in: window))
    }

    @MainActor func testLandscapeAndTranslatedWindowGeometry() {
        let window = CGRect(x: 50, y: 20, width: 844, height: 390)
        XCTAssertTrue(NativeKeyboardDock.isDocked(CGRect(x: 50, y: 230, width: 844, height: 180), in: window))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 50, y: 100, width: 844, height: 180), in: window))
    }

    @MainActor func testFloatingAndNarrowKeyboardDoesNotRemoveDock() {
        let window = CGRect(x: 0, y: 0, width: 1024, height: 1366)
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 325, y: 800, width: 320, height: 290), in: window))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 325, y: 1076, width: 320, height: 290), in: window))
        XCTAssertTrue(NativeKeyboardDock.isDocked(CGRect(x: 0, y: 950, width: 1024, height: 416), in: window))
    }
}
