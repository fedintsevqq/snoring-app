import XCTest

/// Fresh, dedicated hosted simulator only. Never starts recording or analysis.
final class HostedFixtureImport: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        #if !targetEnvironment(simulator)
        throw XCTSkip("Synthetic hosted simulator only")
        #else
        let env = ProcessInfo.processInfo.environment
        guard let name = env["SIMULATOR_DEVICE_NAME"], name.hasPrefix("Xrapa QA Hosted "),
              env["SIMULATOR_UDID"] != nil || env["SIMULATOR_DEVICE_UDID"] != nil else {
            throw XCTSkip("Missing dedicated hosted simulator identity")
        }
        #endif
    }

    private func importFixture(expectedRows: Int) {
        let app = XCUIApplication(bundleIdentifier: "net.xrapa.hrapanet")
        app.launch()
        let history = app.buttons["История"]
        XCTAssertTrue(history.waitForExistence(timeout: 30))
        history.tap()
        let rows = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "00:01:01"))
        XCTAssertEqual(app.buttons.matching(identifier: "Открыть запись").count, expectedRows - 1)
        XCTAssertEqual(rows.count, expectedRows - 1)
        app.buttons["Запись"].tap()
        let recover = app.buttons["Восстановить и сохранить"]
        XCTAssertTrue(recover.waitForExistence(timeout: 20), "Synthetic native prefix unavailable")
        for _ in 0..<12 where !recover.isHittable { app.swipeUp() }
        XCTAssertTrue(recover.isHittable && recover.isEnabled)
        recover.tap()
        let saved = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Запись сохранена в истории")).firstMatch
        XCTAssertTrue(saved.waitForExistence(timeout: 45), "Import failed; no analysis fallback")
        history.tap()
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15))
        XCTAssertEqual(rows.count, expectedRows)
        XCTAssertEqual(app.buttons.matching(identifier: "Открыть запись").count, expectedRows)
        XCTAssertEqual(app.staticTexts.matching(identifier: "Восстановлена").count, expectedRows)
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "synthetic-history-\(expectedRows)"
        attachment.lifetime = .keepAlways
        add(attachment)
        app.terminate()
    }

    func testImportFirst() { importFixture(expectedRows: 1) }
    func testImportSecond() { importFixture(expectedRows: 2) }
}
