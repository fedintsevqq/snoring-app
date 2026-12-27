import XCTest

/// Dedicated simulator only. Existing 61.3 s synthetic restored recording is
/// the target; all scenarios are read-only. No mic, deletion or export writes.
final class HistoryControls: XCTestCase {
    private let duration = "00:01:01"
    private let bundle = "net.xrapa.hrapanet"
    private enum FixtureError: Error { case ambiguous }

    private func containing(_ query: XCUIElementQuery, _ text: String) -> XCUIElement {
        query.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func fixture(_ app: XCUIApplication) -> XCUIElement {
        containing(app.buttons, duration)
    }

    private func show(_ app: XCUIApplication, _ element: XCUIElement) -> Bool {
        let safeTop = app.frame.minY + 110
        let safeBottom = app.frame.maxY - 105
        for _ in 0..<15 {
            if element.exists && element.isHittable &&
                element.frame.midY >= safeTop && element.frame.midY <= safeBottom { return true }
            if element.exists && element.frame.midY < safeTop { app.swipeDown() }
            else { app.swipeUp() }
        }
        return element.exists && element.isHittable
    }

    private func history() throws -> XCUIApplication {
        let app = XCUIApplication(bundleIdentifier: bundle)
        app.launch()
        let history = app.buttons["История"].firstMatch
        XCTAssertTrue(history.waitForExistence(timeout: 30))
        history.tap()
        guard fixture(app).waitForExistence(timeout: 12) else {
            print("HISTORY AX TREE: \(app.debugDescription)")
            throw XCTSkip("Dedicated 61.3-second synthetic fixture is missing")
        }
        guard app.buttons.matching(NSPredicate(format: "label CONTAINS %@", duration)).count == 1 else {
            XCTFail("Synthetic fixture identification is ambiguous")
            throw FixtureError.ambiguous
        }
        return app
    }

    private func csv(_ app: XCUIApplication, count: Int) -> XCUIElement {
        containing(app.buttons, "CSV · \(count)")
    }

    private func searchField(_ app: XCUIApplication) throws -> XCUIElement {
        // HTML type=search can be exposed as SearchField or TextField by WKWebView.
        let candidates = [app.searchFields.firstMatch,
                          containing(app.textFields, "Поиск"),
                          containing(app.textFields, "Например")]
        for control in candidates where control.exists {
            return control
        }
        XCTFail("History search has no accessible editable field: \(app.debugDescription)")
        throw XCTSkip("Search role unavailable")
    }

    private func enter(_ text: String, in field: XCUIElement) {
        field.tap()
        if let value = field.value as? String, !value.isEmpty,
           !value.contains("Например"), !value.contains("Поиск") {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        field.typeText(text)
        field.typeText("\n") // native search Enter dismisses the keyboard
    }

    func testSearchEmptyResetAndCSVDisabled() throws {
        let app = try history()
        let baseline = app.buttons.matching(NSPredicate(format: "label == %@", "Открыть запись")).count
        XCTAssertGreaterThan(baseline, 0)
        XCTAssertTrue(csv(app, count: baseline).exists)
        let search = try searchField(app)
        XCTAssertTrue(show(app, search))
        enter("27 декабря", in: search)
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 8), "Today's synthetic night must match its localized date")
        enter("qa-impossible-9f4a7e", in: search)
        XCTAssertTrue(app.staticTexts["По этим фильтрам записей нет"].waitForExistence(timeout: 8))
        XCTAssertFalse(fixture(app).exists)
        let emptyCSV = csv(app, count: 0)
        XCTAssertTrue(emptyCSV.waitForExistence(timeout: 8))
        XCTAssertFalse(emptyCSV.isEnabled, "CSV must be disabled for an empty filtered result")
        let reset = app.buttons["Сбросить"]
        XCTAssertTrue(show(app, reset))
        reset.tap()
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 10))
        XCTAssertTrue(csv(app, count: baseline).isEnabled)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "Открыть запись")).count, baseline)
        XCTAssertFalse(reset.isEnabled)
        // Exercise the dedicated no-results recovery action independently of reset.
        XCTAssertTrue(show(app, search))
        enter("qa-impossible-9f4a7e", in: search)
        let all = app.buttons["Показать все ночи"]
        XCTAssertTrue(show(app, all))
        all.tap()
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 10))
        XCTAssertTrue(csv(app, count: baseline).isEnabled)
    }

    /// Picker behavior differs between WKWebView/iOS versions. Only use
    /// actual AX controls/options visible at runtime; unsupported native picker
    /// presentation is explicitly pending, never a passing test.
    private func choose(_ app: XCUIApplication, name: String, selected: String, option: String) throws {
        let predicate = NSPredicate(format: "label == %@ OR value == %@ OR label == %@", name, selected, selected)
        let candidates = app.descendants(matching: .any).matching(predicate).allElementsBoundByIndex
        guard let control = candidates.first(where: { element in
            element.elementType == .button || element.elementType == .popUpButton ||
            element.elementType == .picker || element.elementType == .other
        }), show(app, control) else {
            print("PENDING native select AX: \(name)\n\(app.debugDescription)")
            throw XCTSkip("Native select AX control unavailable: \(name)")
        }
        print("SELECT AX role=\(control.elementType), label=\(control.label), value=\(String(describing: control.value))")
        control.tap()
        let wheel = app.pickerWheels.firstMatch
        if wheel.waitForExistence(timeout: 2) {
            wheel.adjust(toPickerWheelValue: option)
            XCTAssertEqual(wheel.value as? String, option)
            for label in ["Готово", "Done"] {
                let button = app.buttons[label].firstMatch
                if button.exists && button.isHittable { button.tap(); break }
            }
            return
        }
        let optionPredicate = NSPredicate(format: "label == %@", option)
        let presented = app.descendants(matching: .any).matching(optionPredicate).allElementsBoundByIndex
        guard let item = presented.first(where: { $0.isHittable &&
            ($0.elementType == .button || $0.elementType == .cell ||
             $0.elementType == .staticText || $0.elementType == .menuItem)
        }) else {
            print("PENDING native select picker options: \(name)\n\(app.debugDescription)")
            throw XCTSkip("Native picker options are not exposed in this iOS accessibility tree")
        }
        item.tap()
    }

    func testNativePeriodFilter() throws {
        let app = try history()
        try choose(app, name: "Период", selected: "За всё время", option: "7 дней")
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 8), "Today's fixture remains inside 7-day period")
        let reset = app.buttons["Сбросить"]
        XCTAssertTrue(reset.isEnabled, "Changing period must activate Reset")
        XCTAssertTrue(show(app, reset))
        reset.tap()
        XCTAssertFalse(reset.isEnabled)
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 8))
    }

    func testNativeStatusFilter() throws {
        let app = try history()
        try choose(app, name: "Состояние записи", selected: "Любое", option: "Восстановлены")
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 8))
        XCTAssertTrue(csv(app, count: 1).waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Восстановлена"].exists)
        try choose(app, name: "Состояние записи", selected: "Восстановлены", option: "Сохранены")
        let excluded = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: fixture(app))
        XCTAssertEqual(XCTWaiter.wait(for: [excluded], timeout: 8), .completed, "Ready filter excludes interrupted fixture")
        let reset = app.buttons["Сбросить"]
        XCTAssertTrue(show(app, reset))
        reset.tap()
        XCTAssertTrue(fixture(app).waitForExistence(timeout: 8))
    }

    private func openFixture(_ app: XCUIApplication, label: String) throws {
        let marker = fixture(app)
        guard app.buttons.matching(NSPredicate(format: "label CONTAINS %@", duration)).count == 1,
              show(app, marker) else {
            XCTFail("Synthetic fixture row is missing or ambiguous")
            throw FixtureError.ambiguous
        }
        if label == "duration" {
            // WKWebView combines the date and duration into the night-info Button.
            marker.tap()
        } else {
            let buttons = app.buttons.matching(NSPredicate(format: "label == %@", label)).allElementsBoundByIndex
            let nearest = buttons.min { abs($0.frame.midY - marker.frame.midY) < abs($1.frame.midY - marker.frame.midY) }
            guard let selected = nearest, abs(selected.frame.midY - marker.frame.midY) < 100 else {
                XCTFail("Could not safely associate \(label) with synthetic fixture")
                throw FixtureError.ambiguous
            }
            XCTAssertTrue(show(app, selected))
            selected.tap()
        }
        // Build 11 exposes the total duration as its own StaticText. Never
        // touch playback controls until we prove the exact synthetic fixture.
        guard app.staticTexts[duration].firstMatch.waitForExistence(timeout: 15),
              app.buttons["Воспроизвести"].waitForExistence(timeout: 15) else {
            XCTFail("Wrong or unavailable recording; expected exact detail duration \(duration). \(app.debugDescription)")
            throw FixtureError.ambiguous
        }
    }

    func testThreeFixtureOpenControls() throws {
        let app = try history()
        for label in ["Открыть запись", "duration", "Прослушать"] {
            try openFixture(app, label: label)
            let close = app.buttons["Закрыть"].firstMatch
            XCTAssertTrue(show(app, close))
            close.tap()
            XCTAssertTrue(fixture(app).waitForExistence(timeout: 10))
        }
    }

    func testPositionSliderAndPeakPlayback() throws {
        let app = try history()
        try openFixture(app, label: "Открыть запись")
        let slider = app.sliders["Позиция воспроизведения"].firstMatch
        XCTAssertTrue(show(app, slider))
        let before = String(describing: slider.value)
        slider.adjust(toNormalizedSliderPosition: 0.5)
        XCTAssertNotEqual(String(describing: slider.value), before)
        let midTime = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@ OR label CONTAINS %@ OR label CONTAINS %@", "+00:00:29", "+00:00:30", "+00:00:31", "+00:00:32")).firstMatch
        XCTAssertTrue(midTime.waitForExistence(timeout: 4), "Slider must seek to about 30 s")
        // Smoke.swift observed WKWebView aria-pressed as XCUI switch.
        let peaks = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Пик звука ·")).allElementsBoundByIndex
        guard let peak = peaks.first(where: { $0.elementType == .switch || $0.elementType == .button }) else {
            XCTFail("No accessible synthetic peak: \(app.debugDescription)")
            return
        }
        XCTAssertTrue(show(app, peak))
        XCTAssertTrue(peak.label.contains("dBFS"))
        peak.tap()
        XCTAssertTrue(app.buttons["Пауза"].waitForExistence(timeout: 4))
        XCTAssertTrue(app.buttons["Воспроизвести"].waitForExistence(timeout: 14), "Peak clip must stop at boundary")
    }

    func testNativePlaybackGain() throws {
        let app = try history()
        try openFixture(app, label: "Открыть запись")
        try choose(app, name: "Усиление прослушивания", selected: "Обычная · 1×", option: "Усилить · 2×")
        let gain = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR value == %@", "Усиление прослушивания", "Усилить · 2×")).allElementsBoundByIndex
        XCTAssertTrue(gain.contains { ($0.value as? String) == "Усилить · 2×" || $0.label == "Усилить · 2×" }, "Gain must change to 2×")
        try choose(app, name: "Усиление прослушивания", selected: "Усилить · 2×", option: "Обычная · 1×")
        XCTAssertFalse(app.buttons["Пауза"].exists, "Changing gain must not automatically start playback")
    }
}
