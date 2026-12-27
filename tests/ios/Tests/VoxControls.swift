import XCTest

final class VoxControls: XCTestCase {
    func testVoxEmptyStateAndDisclosure() {
        let app = XCUIApplication(bundleIdentifier: "net.xrapa.hrapanet")
        app.launch()
        XCTAssertTrue(app.buttons["Сегодня"].waitForExistence(timeout: 30))
        app.buttons["Сегодня"].tap()
        let choice = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Как я помогаю")).firstMatch
        for _ in 0..<12 {
            if choice.exists && choice.isHittable && choice.frame.midY > 115 && choice.frame.midY < app.frame.maxY - 100 { break }
            app.swipeUp()
        }
        XCTAssertTrue(choice.exists && choice.isHittable, app.debugDescription)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "после первой ночи")).firstMatch.exists)
        let before = XCTAttachment(screenshot: app.screenshot())
        before.name = "Vox_empty_collapsed"
        before.lifetime = .keepAlways
        add(before)
        choice.tap()
        let description = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "не диагноз")).firstMatch
        XCTAssertTrue(description.waitForExistence(timeout: 10), app.debugDescription)
        for _ in 0..<8 {
            if description.isHittable && description.frame.midY < app.frame.maxY - 100 { break }
            app.swipeUp()
        }
        let after = XCTAttachment(screenshot: app.screenshot())
        after.name = "Vox_empty_expanded"
        after.lifetime = .keepAlways
        add(after)
        XCTAssertFalse(app.buttons["Открыть запись ночи"].exists)
        choice.tap()
    }
}
