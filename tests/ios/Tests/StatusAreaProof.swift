import CoreGraphics
import ImageIO
import XCTest

/// Actual native proof for the calibrated iPhone 16e 390x844@3x profile.
/// No microphone, health read, audio, alarm, external link, export or mutation.
final class StatusAreaProof: XCTestCase {
    private var evidence: [(name: String, center: Int, clock: Int, icons: Int)] = []
    private var keyboardDockEvidence: [(name: String, hidden: Bool, restored: Bool)] = []

    override func setUpWithError() throws {
        continueAfterFailure = false
        #if !targetEnvironment(simulator)
        throw XCTSkip("Never run the synthetic native proof on a physical device")
        #else
        let env = ProcessInfo.processInfo.environment
        guard let name = env["SIMULATOR_DEVICE_NAME"], name.hasPrefix("Xrapa QA"),
              env["SIMULATOR_UDID"] != nil || env["SIMULATOR_DEVICE_UDID"] != nil else {
            throw XCTSkip("Dedicated Xrapa QA simulator identity unavailable; no native proof")
        }
        #endif
    }

    private func text(_ app: XCUIApplication, _ value: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", value)).firstMatch
    }

    private func control(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        let predicate = NSPredicate(format: "label == %@", label)
        let toggle = app.switches.matching(predicate).firstMatch
        if toggle.exists { return toggle }
        return app.buttons.matching(predicate).firstMatch
    }

    private func show(_ app: XCUIApplication, _ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), app.debugDescription)
        for _ in 0..<24 {
            if element.isHittable && element.frame.midY > app.frame.minY + 105 &&
                element.frame.midY < app.frame.maxY - 85 { return }
            let above = element.frame.midY < app.frame.minY + 105
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.53, dy: above ? 0.34 : 0.68))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset:
                    CGVector(dx: 0.53, dy: above ? 0.58 : 0.43)))
        }
        XCTFail("No visible, bounded interaction target: \(element.debugDescription)")
    }

    private func tap(_ app: XCUIApplication, _ element: XCUIElement) {
        show(app, element)
        XCTAssertTrue(element.isEnabled)
        element.tap()
    }

    private func verifyHistory(_ app: XCUIApplication) {
        app.buttons["История"].tap()
        let rows = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "00:01:01"))
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15))
        XCTAssertEqual(rows.count, 2, "Exact synthetic fixture not found")
        XCTAssertEqual(app.buttons.matching(identifier: "Открыть запись").count, 2)
        XCTAssertEqual(app.staticTexts.matching(identifier: "Восстановлена").count, 2)
    }

    private func bright(_ image: CGImage, _ region: CGRect) throws -> Int {
        let crop = try XCTUnwrap(image.cropping(to: region))
        let width = crop.width, height = crop.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let rendered = pixels.withUnsafeMutableBytes { storage -> Bool in
            guard let context = CGContext(data: storage.baseAddress, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: width * 4,
                                          space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                                            CGBitmapInfo.byteOrder32Big.rawValue) else { return false }
            context.draw(crop, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        XCTAssertTrue(rendered, "Screenshot pixel conversion failed")
        return stride(from: 0, to: pixels.count, by: 4).filter {
            min(pixels[$0], min(pixels[$0 + 1], pixels[$0 + 2])) > 150
        }.count
    }

    private func capture(_ app: XCUIApplication, _ name: String) throws {
        let screenshot = app.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(screenshot.pngRepresentation as CFData, nil))
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(image.width, 1170, "Uncalibrated profile; do not infer native pass")
        XCTAssertEqual(image.height, 2532, "Uncalibrated profile; do not infer native pass")
        let center = try bright(image, CGRect(x: 230, y: 20, width: 670, height: 100))
        // Positive controls: clock and system icons must actually be visible;
        // a blank/chromeless picture must never pass the zero-bright oracle.
        let clock = try bright(image, CGRect(x: 80, y: 45, width: 145, height: 50))
        let icons = try bright(image, CGRect(x: 970, y: 45, width: 150, height: 50))
        evidence.append((name, center, clock, icons))
        print("Native status proof \(name): center=\(center), clock=\(clock), icons=\(icons)")
    }

    private func submit(_ app: XCUIApplication, label: String, placeholder: String,
                        query: String, screenshot: String) throws {
        let field = app.textFields.matching(NSPredicate(format: "label == %@ OR placeholderValue == %@", label, placeholder)).firstMatch
        tap(app, field)
        field.typeText(query)
        XCTAssertTrue(String(describing: field.value ?? "").contains(query.split(separator: " ").last.map(String.init) ?? query))
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8))
        let search = keyboard.buttons.matching(NSPredicate(format: "identifier == %@ OR label IN %@", "Search", ["Search", "Поиск", "Найти"])).firstMatch
        // The Search button may exist before its native hit region settles.
        // Require two actual hit checks, never fall back to generic Return.
        var stable = 0
        for _ in 0..<25 {
            if search.exists && search.isHittable { stable += 1 } else { stable = 0 }
            if stable >= 2 { break }
            Thread.sleep(forTimeInterval: 0.2)
        }
        XCTAssertGreaterThanOrEqual(stable, 2, "Native Search action is not hittable")
        try capture(app, screenshot)
        // Absence from accessibility, not merely a transparent or covered dock.
        let tabLabels = ["Сегодня", "Запись", "История", "Динамика", "Настройки"]
        let hidden = tabLabels.allSatisfy { !app.buttons[$0].exists }
        search.tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        XCTAssertFalse(String(describing: field.value ?? "").contains(query))
        let restored = app.buttons["История"].waitForExistence(timeout: 5) &&
            tabLabels.allSatisfy { app.buttons[$0].exists }
        keyboardDockEvidence.append((screenshot, hidden, restored))
        print("Native keyboard dock proof \(screenshot): hidden=\(hidden), restored=\(restored)")
    }

    func testVoxStatusAreaVisualAndSearch() throws {
        let app = XCUIApplication(bundleIdentifier: "net.xrapa.hrapanet")
        app.launch()
        XCTAssertTrue(app.buttons["История"].waitForExistence(timeout: 30))
        XCTAssertEqual(app.frame.width, 390, accuracy: 1)
        XCTAssertEqual(app.frame.height, 844, accuracy: 1)
        verifyHistory(app)
        app.buttons["Сегодня"].tap()
        XCTAssertTrue(text(app, "ВОКС · ЛОКАЛЬНО").waitForExistence(timeout: 15))
        tap(app, control(app, "Посмотреть наблюдения"))
        tap(app, control(app, "Что было этой ночью?"))
        XCTAssertTrue(text(app, "Запись прервана или анализ неполный").waitForExistence(timeout: 8))
        try capture(app, "status-idle-before")
        try submit(app, label: "Задать вопрос о своей ночи", placeholder: "Например: что изменилось?",
                   query: "what changed", screenshot: "status-question-keyboard")
        XCTAssertTrue(text(app, "Для сравнения нужно не менее 7 сопоставимых прежних ночей").waitForExistence(timeout: 8))
        try capture(app, "status-question-idle")
        tap(app, control(app, "Медицинская справка: термины и источники"))
        try submit(app, label: "Найти медицинский термин", placeholder: "Например: чем отличаются HRV и PRV?",
                   query: "meaning of heart beat interval variability", screenshot: "status-glossary-keyboard")
        XCTAssertTrue(text(app, "Найдены подходящие темы").waitForExistence(timeout: 10))
        tap(app, control(app, "Читать: HRV, PRV и оптические часы"))
        XCTAssertTrue(text(app, "Это не диагноз и не медицинское назначение").exists)
        tap(app, control(app, "Источники и дата проверки"))
        XCTAssertTrue(text(app, "Проверено:").waitForExistence(timeout: 8))
        try capture(app, "status-glossary-idle")
        verifyHistory(app)
        // Defer visual assertions until after both interaction scenarios so
        // the first visual defect cannot hide the second or history evidence.
        XCTAssertEqual(evidence.count, 5)
        let failures = evidence.filter { $0.center != 0 || $0.clock < 200 || $0.icons < 200 }
        XCTAssertTrue(failures.isEmpty, "Status overlap or missing system chrome: \(failures)")
        XCTAssertEqual(keyboardDockEvidence.count, 2)
        let dockFailures = keyboardDockEvidence.filter { !$0.hidden || !$0.restored }
        XCTAssertTrue(dockFailures.isEmpty, "Keyboard navigation dock not hidden/restored: \(dockFailures)")
    }

    func testNativeKeyboardRotationAndBackground() throws {
        let app = XCUIApplication(bundleIdentifier: "net.xrapa.hrapanet")
        let device = XCUIDevice.shared
        device.orientation = .portrait
        defer { device.orientation = .portrait }
        app.launch()
        XCTAssertTrue(app.buttons["История"].waitForExistence(timeout: 30))
        verifyHistory(app)
        app.buttons["Сегодня"].tap()
        tap(app, control(app, "Посмотреть наблюдения"))
        let label = "Задать вопрос о своей ночи"
        let field = app.textFields.matching(NSPredicate(format: "label == %@ OR placeholderValue == %@", label, "Например: что изменилось?")).firstMatch
        let tabs = ["Сегодня", "Запись", "История", "Динамика", "Настройки"]
        let keyboard = app.keyboards.firstMatch
        var failedStages: [String] = []
        func checkDock(_ stage: String) {
            var stable = 0
            for _ in 0..<25 {
                let expected = keyboard.exists ? tabs.allSatisfy { !app.buttons[$0].exists } : tabs.allSatisfy { app.buttons[$0].exists }
                stable = expected ? stable + 1 : 0
                if stable >= 2 { break }
                Thread.sleep(forTimeInterval: 0.2)
            }
            let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); attachment.name = stage; attachment.lifetime = .keepAlways; add(attachment)
            print("Native lifecycle \(stage): keyboard=\(keyboard.exists), visible dock tabs=\(tabs.filter { app.buttons[$0].exists }.count), app size=\(app.frame.size)")
            if stable < 2 { failedStages.append(stage) }
        }
        tap(app, field)
        field.typeText("what changed")
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8))
        checkDock("portrait-focused")
        device.orientation = .landscapeLeft
        let wide = NSPredicate { _, _ in app.frame.width > app.frame.height }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: wide, object: nil)], timeout: 12), .completed)
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8), "Need real software keyboard retained during rotation; no landscape proof otherwise")
        checkDock("landscape-after-rotation")
        device.orientation = .portrait
        let tall = NSPredicate { _, _ in app.frame.height > app.frame.width }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: tall, object: nil)], timeout: 12), .completed)
        checkDock("portrait-after-rotation")
        if !keyboard.exists { tap(app, field) }
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8))
        checkDock("portrait-before-background")
        device.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.state == .runningBackgroundSuspended)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        checkDock("portrait-after-background")
        if !keyboard.exists { tap(app, field) }
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8))
        if !(String(describing: field.value ?? "").contains("what changed")) { field.typeText("what changed") }
        let search = keyboard.buttons.matching(NSPredicate(format: "identifier == %@ OR label IN %@", "Search", ["Search", "Поиск", "Найти"])).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 8))
        var stableSearch = 0
        for _ in 0..<25 {
            stableSearch = search.exists && search.isHittable ? stableSearch + 1 : 0
            if stableSearch >= 2 { break }
            Thread.sleep(forTimeInterval: 0.2)
        }
        XCTAssertGreaterThanOrEqual(stableSearch, 2, "Native Search action is not hittable")
        search.tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        checkDock("portrait-search-dismissed")
        XCTAssertTrue(text(app, "Для сравнения нужно не менее 7 сопоставимых прежних ночей").waitForExistence(timeout: 8))
        try capture(app, "status-lifecycle-final")
        XCTAssertEqual(evidence.count, 1)
        XCTAssertTrue(evidence.allSatisfy { $0.center == 0 && $0.clock >= 200 && $0.icons >= 200 })
        verifyHistory(app)
        XCTAssertTrue(failedStages.isEmpty, "Dock state failures: \(failedStages)")
    }
}
