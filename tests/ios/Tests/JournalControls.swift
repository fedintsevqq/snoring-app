import XCTest

/// Exercises only the unique restored synthetic 61.3 s night. No recording,
/// deletion, imported patient data, or other night's editor is used.
final class JournalControls: XCTestCase {
    private let bundle = "net.xrapa.hrapanet"
    private let fixtureDuration = "00:01:01"
    private let recoveredLabel = "восстановленная запись"

    private let factors = [
        "Алкоголь", "Кофеин", "Поздний ужин", "Заложенность носа",
        "Никотин / курение", "Интенсивный спорт вечером",
        "Кто-то замечал паузы дыхания", "Пробуждение с удушьем / всхрапыванием",
        "Сильная дневная сонливость", "Головная боль утром",
    ]
    private let devices = [
        "Назальная полоска / расширитель", "Капа, подобранная стоматологом / врачом",
        "Подбородочный ремешок / бандаж", "CPAP/PAP или другое назначенное устройство",
        "Позиционное устройство / подушка", "Другое",
    ]
    private let editLabels = ["Добавить заметку", "Изменить"]
    private let fixtureError = "Aborting: could not uniquely bind the restored 00:01:01 synthetic night to its own edit button."

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func require(_ condition: @autoclosure () -> Bool, _ message: String) throws {
        guard condition() else {
            XCTFail(message)
            throw NSError(domain: "JournalControls", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: message])
        }
    }

    private func screenshot(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name + "_synthetic_61s"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func launch() throws -> XCUIApplication {
        let app = XCUIApplication(bundleIdentifier: bundle)
        app.launch()
        let history = app.buttons["История"]
        try require(history.waitForExistence(timeout: 30), "Native history tab is not available")
        history.tap()
        let diary = app.buttons["Дневник"]
        try require(diary.waitForExistence(timeout: 10), "Diary segment is not available")
        diary.tap()
        return app
    }

    private func visible(_ app: XCUIApplication, _ item: XCUIElement) -> Bool {
        guard item.exists && item.isHittable else { return false }
        let screen = app.frame
        let keyboard = app.keyboards.firstMatch
        let bottom = keyboard.exists ? min(screen.maxY - 45, keyboard.frame.minY - 12) : screen.maxY - 45
        return item.frame.midY > screen.minY + 110 && item.frame.midY < bottom
            && item.frame.minX >= screen.minX && item.frame.maxX <= screen.maxX
    }

    private func show(_ app: XCUIApplication, _ item: XCUIElement, label: String) throws {
        // Both directions matter after re-opening and after the keyboard pans WKWebView.
        for _ in 0..<18 {
            if visible(app, item) { return }
            if item.exists && item.frame.midY < app.frame.minY + 110 {
                app.swipeDown()
            } else {
                app.swipeUp()
            }
        }
        try require(visible(app, item), "Could not reveal control: \(label)")
    }

    private func failFixture(_ app: XCUIApplication, reason: String) throws {
        // Log the AX tree only on binding failure, before any edit control is tapped.
        print("SYNTHETIC_FIXTURE_BINDING_FAILURE: \(reason)\n\(app.debugDescription)")
        try require(false, "\(fixtureError) Reason: \(reason)")
    }

    private func openFixture(_ app: XCUIApplication) throws {
        // WKWebView may expose duration and restored status as separate StaticText nodes.
        // A unique duration marker is necessary but not sufficient; prove the status and
        // edit control belong to the same row before opening any journal.
        let markers = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", fixtureDuration))
        guard markers.firstMatch.waitForExistence(timeout: 10), markers.count == 1 else {
            try failFixture(app, reason: "Expected exactly one duration marker \(fixtureDuration); found \(markers.count)")
            return
        }
        let fixture = markers.firstMatch
        let edit = app.buttons.matching(NSPredicate(format: "label IN %@", editLabels))
        let statusPredicate = NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@",
                                          recoveredLabel, "запись сохранена")
        let recoveredPredicate = NSPredicate(format: "label CONTAINS[c] %@", recoveredLabel)
        let durationPredicate = NSPredicate(format: "label MATCHES %@", ".*[0-9]{2}:[0-9]{2}:[0-9]{2}.*")

        // Prefer a semantic AX ancestor containing a single duration marker, independently
        // verified restored-status node and a single edit control. A common enclosing
        // ancestor of several nights is rejected. Never fall back to the first edit button.
        let scopedRows = app.otherElements.containing(.staticText, identifier: fixture.label)
        for row in scopedRows.allElementsBoundByIndex {
            let rowDurations = row.staticTexts.matching(durationPredicate)
            let rowStatuses = row.staticTexts.matching(statusPredicate)
            let rowRestored = row.staticTexts.matching(recoveredPredicate)
            let scopedEdit = row.buttons.matching(NSPredicate(format: "label IN %@", editLabels))
            if rowDurations.count == 1, rowStatuses.count == 1, rowRestored.count == 1,
               scopedEdit.count == 1, rowDurations.firstMatch.label.contains(fixtureDuration) {
                let target = scopedEdit.firstMatch
                try show(app, target, label: "synthetic row edit")
                target.tap()
                try require(app.buttons["Сохранить заметку"].waitForExistence(timeout: 10), "Diary editor did not open")
                return
            }
        }

        // UIKit can flatten <article>. Bind the status to the duration by unique proximity
        // within their metadata line (possibly wrapped once), then choose the single
        // nearby edit whose distance to every *other* night's metadata is larger.
        let statuses = app.staticTexts.matching(statusPredicate)
        let durations = app.staticTexts.matching(durationPredicate)
        for _ in 0..<12 {
            let frame = fixture.frame
            if frame.width > 0 && frame.height > 0 {
                let nearStatuses = statuses.allElementsBoundByIndex.filter { item in
                    let r = item.frame
                    return r.width > 0 && r.height > 0 && abs(r.midY - frame.midY) <= 36
                }
                if nearStatuses.count == 1,
                   nearStatuses[0].label.localizedCaseInsensitiveContains(recoveredLabel) {
                    let status = nearStatuses[0]
                    let statusFrame = status.frame
                    let anchor = frame.union(statusFrame)
                    // Check that the chosen restored-status node is closer to this duration
                    // than to another night. The split nodes must identify one row only.
                    let otherDurations = durations.allElementsBoundByIndex.filter {
                        $0.label != fixture.label && $0.frame.width > 0 && $0.frame.height > 0
                    }
                    let ownStatusDistance = abs(statusFrame.midY - frame.midY)
                    if otherDurations.allSatisfy({ abs(statusFrame.midY - $0.frame.midY) > ownStatusDistance }) {
                        let nearby = edit.allElementsBoundByIndex.filter { button in
                            let b = button.frame
                            return b.midY >= anchor.minY - 34 && b.midY <= anchor.maxY + 105
                                && b.width > 0 && b.height > 0
                        }
                        if nearby.count == 1, visible(app, nearby[0]) {
                            let target = nearby[0]
                            let otherStatuses = statuses.allElementsBoundByIndex.filter {
                                $0.frame != statusFrame && $0.frame.width > 0 && $0.frame.height > 0
                            }
                            let ownDistance = abs(target.frame.midY - anchor.midY)
                            guard (otherStatuses + otherDurations).allSatisfy({
                                abs(target.frame.midY - $0.frame.midY) > ownDistance
                            }) else {
                                try failFixture(app, reason: "Candidate edit is not uniquely closest to the synthetic row")
                                return
                            }
                            target.tap()
                            try require(app.buttons["Сохранить заметку"].waitForExistence(timeout: 10), "Diary editor did not open")
                            return
                        }
                    }
                }
            }
            if frame.midY < app.frame.minY + 120 { app.swipeDown() } else { app.swipeUp() }
        }
        try failFixture(app, reason: "Could not establish unique same-row duration, restored status and edit control")
    }

    private func switchState(_ element: XCUIElement) throws -> Bool {
        let v = element.value as? String
        try require(v == "0" || v == "1", "Unexpected accessibility Switch state for \(element.label): \(v ?? "nil")")
        return v == "1"
    }

    private func setSwitch(_ app: XCUIApplication, _ name: String, _ expected: Bool) throws {
        // WKWebView maps aria-pressed journal buttons to Switch (proved by Smoke).
        let control = app.switches[name]
        try show(app, control, label: name)
        try require(control.isEnabled, "Switch disabled: \(name)")
        if try switchState(control) != expected { control.tap() }
        try require(trySwitchEquals(control, expected), "Switch state did not change: \(name)")
    }

    private func trySwitchEquals(_ element: XCUIElement, _ expected: Bool) -> Bool {
        (element.value as? String) == (expected ? "1" : "0")
    }

    private func save(_ app: XCUIApplication) throws {
        let control = app.buttons["Сохранить заметку"]
        try show(app, control, label: "Сохранить заметку")
        try require(control.isEnabled, "Expected valid fixture journal to be saveable")
        control.tap()
        let predicate = NSPredicate(format: "exists == false")
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: control)
        try require(XCTWaiter.wait(for: [expectation], timeout: 10) == .completed,
                    "Save did not dismiss the diary editor")
    }

    private func checkPersistedSwitches(_ app: XCUIApplication, _ labels: [String], _ selected: Set<String>) throws {
        for label in labels {
            let control = app.switches[label]
            try show(app, control, label: label)
            try require(trySwitchEquals(control, selected.contains(label)), "Persisted switch mismatch: \(label)")
        }
    }

    private func exerciseSwitches(_ labels: [String], selected: Set<String>, caseName: String) throws {
        var app = try launch()
        try openFixture(app)
        for label in labels {
            // Exercise both states even when a prior run already saved the desired state.
            try setSwitch(app, label, true)
            try setSwitch(app, label, false)
            try setSwitch(app, label, selected.contains(label))
        }
        screenshot(app, caseName + "_changed")
        try save(app)
        app.terminate()
        app = try launch()
        try openFixture(app)
        try checkPersistedSwitches(app, labels, selected)
        screenshot(app, caseName + "_persisted")
    }

    func testAllTenFactorSwitchesSaveAndRelaunch() throws {
        // Fixed data makes repeated runs deterministic; keep the previously tested alcohol flag on.
        try exerciseSwitches(factors, selected: Set(factors.enumerated().filter { $0.offset % 2 == 0 }.map { $0.element }), caseName: "all_ten_factors")
    }

    func testAllSixDeviceSwitchesSaveAndRelaunch() throws {
        try exerciseSwitches(devices, selected: Set(devices.enumerated().filter { $0.offset % 2 == 0 }.map { $0.element }), caseName: "all_six_devices")
    }

    private func textControl(_ app: XCUIApplication, _ label: String) throws -> XCUIElement {
        let field = app.textFields[label]
        let area = app.textViews[label]
        for _ in 0..<18 {
            if field.exists { try show(app, field, label: label); return field }
            if area.exists { try show(app, area, label: label); return area }
            app.swipeUp()
        }
        try require(false, "Text control missing: \(label)")
        return field // Unreachable: fail rather than typing into a different control.
    }

    private func valueOf(_ control: XCUIElement) -> String {
        let value = control.value as? String ?? ""
        // WKWebView versions may expose placeholder text through value
        // without assigning a separate placeholderValue accessibility property.
        let emptyTime = control.label.contains(" — время ") && value == "ЧЧ:ММ"
        return value == control.placeholderValue || emptyTime ? "" : value
    }

    private func replaceText(_ app: XCUIApplication, label: String, value: String, expected: String? = nil) throws {
        let control = try textControl(app, label)
        let before = valueOf(control)
        try require(before.count <= 1000, "Unexpected long fixture value at \(label)")
        control.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.82)).tap()
        if !before.isEmpty {
            control.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: before.count))
        }
        if !value.isEmpty { control.typeText(value) }
        try require(valueOf(control) == (expected ?? value), "Input not updated at \(label)")
    }

    private func finishKeyboard(_ app: XCUIApplication) {
        let keys = app.keyboards.buttons.matching(NSPredicate(format: "label IN %@", ["Done", "Готово", "Hide keyboard", "Скрыть клавиатуру"]))
        if keys.count == 1 && keys.firstMatch.isHittable { keys.firstMatch.tap() }
        // Numeric keyboard may have no Done key. Avoid arbitrary coordinates or tap
        // on a destructive control; scrolling to the save button must prove hittability.
    }

    func testMorningEveningPrimaryVitalsValidationAndPersistence() throws {
        var app = try launch()
        try openFixture(app)
        // Paired timestamps have their own synthetic text-entry/clear scenario below.
        // This scenario verifies primary values, validation and persistence.
        try replaceText(app, label: "Утро — SYS", value: "59")
        let saveButton = app.buttons["Сохранить заметку"]
        try require(saveButton.exists && !saveButton.isEnabled, "Below-range SYS must disable save")
        try replaceText(app, label: "Утро — SYS", value: "120")
        try replaceText(app, label: "Утро — DIA", value: "80")
        try replaceText(app, label: "Утро — ЧСС", value: "65")
        try replaceText(app, label: "Вечер — SYS", value: "124")
        try replaceText(app, label: "Вечер — DIA", value: "82")
        try replaceText(app, label: "Вечер — ЧСС", value: "68")
        finishKeyboard(app)
        try save(app)
        app.terminate()
        app = try launch()
        try openFixture(app)
        for (label, expected) in [("Утро — SYS", "120"), ("Утро — DIA", "80"), ("Утро — ЧСС", "65"),
                                  ("Вечер — SYS", "124"), ("Вечер — DIA", "82"), ("Вечер — ЧСС", "68")] {
            let control = try textControl(app, label)
            try require(valueOf(control) == expected, "Stored synthetic value mismatch: \(label)")
        }
        screenshot(app, "primary_vitals_persisted")
    }

    private func verifyEmptyTime(_ control: XCUIElement, label: String) throws {
        let rawValue = control.value as? String ?? ""
        try require(control.placeholderValue == "ЧЧ:ММ" || rawValue == "ЧЧ:ММ",
                    "Expected the explicit empty time placeholder at \(label)")
        try require(valueOf(control).isEmpty,
                    "Optional time unexpectedly contains a value at \(label): \(rawValue)")
    }

    private func clearTime(_ app: XCUIApplication, period: String, measurement: String) throws {
        let label = "\(period) — время \(measurement) замера"
        let control = try textControl(app, label)
        let clear = app.buttons["\(period) — очистить время \(measurement) замера"]
        if !valueOf(control).isEmpty {
            try show(app, clear, label: clear.label)
            try require(clear.isEnabled, "Explicit clear control is disabled for \(label)")
            clear.tap()
            let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: clear)
            try require(XCTWaiter.wait(for: [gone], timeout: 5) == .completed,
                        "Clear action did not remove the selected value at \(label)")
        }
        try verifyEmptyTime(control, label: label)
        try require(!clear.exists, "Empty field should not have a clear action: \(label)")
    }

    func testOptionalTimeTextEntryAndClearOnSyntheticFixture() throws {
        let app = try launch()
        try openFixture(app)
        // The fixture is uniquely bound by duration/restored status before any edit.
        // This exercise never saves the temporary synthetic paired measurements.
        let save = app.buttons["Сохранить заметку"]
        for period in ["Утро", "Вечер"] {
            for metric in ["SYS 2", "DIA 2"] {
                let control = try textControl(app, "\(period) — \(metric)")
                try require(control.isEnabled, "Secondary measurement not available")
            }
            try clearTime(app, period: period, measurement: "первого")
            try clearTime(app, period: period, measurement: "второго")
            let firstLabel = "\(period) — время первого замера"
            let secondLabel = "\(period) — время второго замера"
            let first = try textControl(app, firstLabel)
            let second = try textControl(app, secondLabel)
            try require(first.isEnabled && second.isEnabled, "Optional text times unavailable")
            try require(first.frame.maxX <= second.frame.minX, "Time controls overlap: \(period)")
            screenshot(app, "\(period)_empty_time_placeholders")

            try replaceText(app, label: "\(period) — SYS", value: "120")
            try replaceText(app, label: "\(period) — DIA", value: "80")
            try replaceText(app, label: "\(period) — SYS 2", value: "124")
            try replaceText(app, label: "\(period) — DIA 2", value: "82")
            // The numeric keyboard needs only digits; the app inserts the colon.
            let prefix = period == "Утро" ? "07" : "22"
            try replaceText(app, label: firstLabel, value: prefix + "30", expected: prefix + ":30")
            try replaceText(app, label: secondLabel, value: prefix + "33", expected: prefix + ":33")
            try require(save.exists && !save.isEnabled,
                        "Invalid three-minute interval must disable save: \(period)")
            try replaceText(app, label: secondLabel, value: prefix + "31", expected: prefix + ":31")
            try require(valueOf(first) == prefix + ":30" && valueOf(second) == prefix + ":31",
                        "Selected times differ from the explicit input: \(period)")
            finishKeyboard(app)
            screenshot(app, "\(period)_selected_time_values")
        }
        try require(save.isEnabled, "Valid paired measurements in both periods must enable save")
        for period in ["Утро", "Вечер"] {
            try clearTime(app, period: period, measurement: "второго")
            let first = try textControl(app, "\(period) — время первого замера")
            try require(!valueOf(first).isEmpty, "Clearing second measurement changed the first")
            try require(!save.isEnabled, "Missing paired time must disable save")
            try clearTime(app, period: period, measurement: "первого")
            finishKeyboard(app)
            screenshot(app, "\(period)_cleared_time_placeholders")
        }
        // Discard the unsaved editor by terminating the fixture app. No user
        // recording or diary data is selected, written, exported or deleted.
        app.terminate()
    }

    func testJournalNotesAndRestRatingSaveAndReopen() throws {
        var app = try launch()
        try openFixture(app)
        let remediesLabel = "Что пробовали в эту ночь"
        let noteLabel = "Заметка для себя"
        let remedies = "QA synthetic fixture: example only"
        let note = "QA synthetic fixture 61s: not real data"
        try replaceText(app, label: remediesLabel, value: remedies)
        try replaceText(app, label: noteLabel, value: note)
        finishKeyboard(app)
        let slider = app.sliders.matching(NSPredicate(format: "label CONTAINS[c] %@", "Насколько отдохнули")).firstMatch
        try show(app, slider, label: "Насколько отдохнули")
        slider.adjust(toNormalizedSliderPosition: 0.0)
        try require(app.staticTexts["Совсем нет"].exists, "Minimum rest rating not shown")
        slider.adjust(toNormalizedSliderPosition: 1.0)
        try require(app.staticTexts["Отлично"].exists, "Maximum rest rating not shown")
        try save(app)
        app.terminate()
        app = try launch()
        try openFixture(app)
        let storedRemedies = try textControl(app, remediesLabel)
        try require(valueOf(storedRemedies) == remedies, "Synthetic remedies text not persisted")
        let storedNote = try textControl(app, noteLabel)
        try require(valueOf(storedNote) == note, "Synthetic diary note not persisted")
        let rating = app.staticTexts["Отлично"]
        try show(app, rating, label: "Stored rating")
        try require(rating.exists, "Rest rating not persisted")
        screenshot(app, "stored_notes_and_rating")
    }

    private func pickerControl(_ app: XCUIApplication, label: String) throws -> XCUIElement {
        let choices = [app.otherElements[label], app.popUpButtons[label], app.buttons[label]]
        for _ in 0..<18 {
            for control in choices where control.exists {
                try show(app, control, label: label)
                return control
            }
            app.swipeUp()
        }
        try require(false, "Missing native select: \(label)")
        return choices[0]
    }

    private func selectValue(_ app: XCUIApplication, label: String, option: String) throws {
        let control = try pickerControl(app, label: label)
        if (control.value as? String) == option { return }
        control.tap()
        let wheel = app.pickerWheels.firstMatch
        if wheel.waitForExistence(timeout: 1), app.pickerWheels.count == 1 {
            wheel.adjust(toPickerWheelValue: option)
            let done = app.buttons.matching(NSPredicate(format: "label IN %@", ["Done", "Готово"]))
            if done.count == 1 && done.firstMatch.isHittable { done.firstMatch.tap() }
        } else {
            // Native iOS select menus can expose choices as Button or StaticText.
            // Do not use screen coordinates or tap the underlying form option.
            let button = app.buttons[option]
            if button.waitForExistence(timeout: 3), button.isHittable { button.tap() }
            else {
                let menuText = app.staticTexts[option]
                try require(menuText.waitForExistence(timeout: 3) && menuText.isHittable,
                            "Native picker option unavailable: \(label) / \(option)")
                menuText.tap()
            }
        }
        let updated = try pickerControl(app, label: label)
        try require((updated.value as? String) == option,
                    "Cannot verify native picker value: \(label) / \(option)")
    }

    func testPositionAndMedicationPickerValues() throws {
        var app = try launch()
        try openFixture(app)
        for period in ["Утро", "Вечер"] {
            let label = "\(period) — приём назначенных врачом препаратов"
            for option in ["Без отметки", "Да", "Нет", "Без отметки"] {
                try selectValue(app, label: label, option: option)
            }
        }
        let position = "В какой позе чаще спали?"
        for option in ["Не знаю", "На боку", "На спине", "На животе", "На боку"] {
            try selectValue(app, label: position, option: option)
        }
        try save(app)
        app.terminate()
        app = try launch()
        try openFixture(app)
        for period in ["Утро", "Вечер"] {
            let medication = try pickerControl(app, label: "\(period) — приём назначенных врачом препаратов")
            try require((medication.value as? String) == "Без отметки", "Medication selection was not persisted")
        }
        let storedPosition = try pickerControl(app, label: position)
        try require((storedPosition.value as? String) == "На боку", "Position selection was not persisted")
        screenshot(app, "picker_selections_persisted")
        // Native select presentation is SDK-dependent; until this case really runs successfully,
        // do not report the picker choices as SIM PASS.
    }

    func testDirtyCancelDoesNotOverwriteStoredFactor() throws {
        let app = try launch()
        try openFixture(app)
        let control = app.switches["Алкоголь"]
        try show(app, control, label: "Алкоголь")
        let baseline = try switchState(control)
        try setSwitch(app, "Алкоголь", !baseline)
        let cancel = app.buttons["Отмена"]
        try show(app, cancel, label: "Отмена")
        cancel.tap()
        // Bottom Cancel explicitly discards the draft; never click a Save action here.
        let saveButton = app.buttons["Сохранить заметку"]
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: saveButton)
        try require(XCTWaiter.wait(for: [closed], timeout: 10) == .completed, "Cancel did not dismiss journal")
        try openFixture(app)
        try show(app, control, label: "Алкоголь")
        try require(trySwitchEquals(control, baseline), "Cancelled switch change leaked into saved diary")
        screenshot(app, "dirty_cancel_baseline_unchanged")
    }
}
