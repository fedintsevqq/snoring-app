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
    @MainActor func testLandscapeDockedSideKeyboardButNotFloatingOrAccessory() {
        let landscape = CGRect(x: 0, y: 0, width: 844, height: 390)
        // Reproduced on the native iPhone 16e simulator during rotation:
        // the software keyboard occupies the full-height right edge.
        XCTAssertTrue(NativeKeyboardDock.isDocked(CGRect(x: 536, y: 0, width: 308, height: 390), in: landscape))
        XCTAssertTrue(NativeKeyboardDock.isDocked(CGRect(x: 0, y: 0, width: 308, height: 390), in: landscape))
        XCTAssertTrue(NativeKeyboardDock.isDocked(CGRect(x: 746, y: 20, width: 120, height: 350), in: landscape))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 800, y: 0, width: 44, height: 390), in: landscape))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 844, y: 0, width: 308, height: 390), in: landscape))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 300, y: 0, width: 308, height: 390), in: landscape))
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 536, y: 50, width: 308, height: 250), in: landscape))
        let portrait = CGRect(x: 0, y: 0, width: 390, height: 844)
        XCTAssertFalse(NativeKeyboardDock.isDocked(CGRect(x: 200, y: 0, width: 190, height: 844), in: portrait))
    }
}
