import XCTest

/// Everything a person can do in the app, in the simulator, against a
/// stand-in for the tunnel that behaves like the core (FakeTunnel). The
/// tunnel itself is tested on Linux, through the real core, by
/// test/e2e/mobile-lifecycle.sh; this is the half above it: what the app
/// shows, asks and does. In German, so the translations are exercised too.
final class WaveUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = false
    }

    /// Starts the app as a fresh install unless `fresh` is false, with the
    /// stand-in tunnel, and past the disclosure.
    private func launch(_ extra: [String] = [], fresh: Bool = true, acceptDisclosure: Bool = true) {
        app = XCUIApplication()
        app.launchArguments = ["-UITestFakeTunnel", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]
            + (fresh ? ["-UITestReset"] : []) + extra
        app.launch()
        if acceptDisclosure, app.buttons["disclosure.continue"].waitForExistence(timeout: 3) {
            app.buttons["disclosure.continue"].firstMatch.tap()
        }
        if acceptDisclosure { selectTab("Einstellungen") }
    }

    private func selectTab(_ label: String) {
        let tab = app.tabBars.buttons[label]
        if tab.waitForExistence(timeout: 3) {
            // The tab bar lies under the keyboard while one is open: a tap
            // there lands on a key and types into the field instead.
            if tab.isSelected { return }
            dismissKeyboard()
            tab.tap()
        } else if app.buttons[label].firstMatch.exists { app.buttons[label].firstMatch.tap() }
    }

    /// The top edge of the keyboard, or nil while none is on screen.
    private func keyboardTop() -> CGFloat? {
        let keyboard = app.keyboards.firstMatch
        return keyboard.exists ? keyboard.frame.minY : nil
    }

    /// Closes the keyboard through its own return key, so nothing but the
    /// keyboard is touched. Does nothing when none is open.
    private func dismissKeyboard() {
        guard app.keyboards.firstMatch.exists else { return }
        let names = ["Return", "return", "Fertig", "Done", "Go", "Los", "Suchen", "Search"]
        let key = app.keyboards.buttons.matching(NSPredicate(format: "label IN %@", names)).firstMatch
        if key.exists { key.tap() }
        _ = app.keyboards.firstMatch.waitForNonExistence(timeout: 2)
    }

    /// The part of the screen an element may be tapped in: below the floating
    /// navigation bar, above the tab bar and above the keyboard, whichever of
    /// them are there. An element under the keyboard can still report itself
    /// hittable, and a tap on it lands on a key.
    private func clearBand() -> (top: CGFloat?, bottom: CGFloat?) {
        let navigation = app.navigationBars.firstMatch
        let tabs = app.tabBars.firstMatch
        let top = navigation.exists ? navigation.frame.maxY + 12 : nil
        let candidates: [CGFloat?] = [tabs.exists ? tabs.frame.minY : nil, keyboardTop()]
        let edges = candidates.compactMap { $0 }
        let bottom = edges.min().map { $0 - 12 }
        return (top, bottom)
    }

    /// The element with this identifier, by the type it really is. SwiftUI
    /// hands a control's identifier to the container around it as well, and
    /// a query over any type picks that container -- which cannot be tapped.
    /// Looked up again on every call, so a wait and a tap see the same thing.
    private func element(_ identifier: String) -> XCUIElement {
        let types: [XCUIElement.ElementType] = [.button, .textField, .switch, .link, .staticText, .cell]
        for type in types {
            let candidate = app.descendants(matching: type).matching(identifier: identifier).firstMatch
            if candidate.exists { return candidate }
        }
        return app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// Waits for an element to exist, then hands back its typed form.
    private func appear(_ identifier: String, timeout: TimeInterval = 8) -> XCUIElement? {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let found = element(identifier)
            if found.exists { return found }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return nil
    }

    /// Scrolls until the element exists, is hittable and sits clear of the
    /// floating navigation bar, the tab bar and the keyboard, or fails. The direction comes
    /// from where the element is: one that is half under the navigation bar
    /// is in the tree but not hittable, and swiping up then pushes it out of
    /// the lazily built list for good. One that has left the tree after a swipe
    /// is looked for in the other direction.
    @discardableResult
    private func reveal(_ identifier: String, timeout: TimeInterval = 8, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        if identifier.hasPrefix("join.") || identifier.hasPrefix("device.") || identifier == "autoConnect" { selectTab("Einstellungen") }
        if identifier.hasPrefix("service.") { selectTab("Dienste") }
        if identifier.hasPrefix("wave.web.") || identifier.hasPrefix("wave.add.") || identifier.hasPrefix("wave.leave.") { selectTab("Einstellungen") }
        let target = element(identifier)
        var seen = false
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if target.exists {
                seen = true
                let (top, bottom) = clearBand()
                let middle = target.frame.midY
                let tooHigh = top.map { middle < $0 } ?? false
                let tooLow = bottom.map { middle > $0 } ?? false
                if target.isHittable && !tooHigh && !tooLow { return target }
                // A short drag, not a full swipe: a row is easily thrown past
                // the clear part of a screen that is only a few rows high.
                // Both ends stay above the keyboard: a press on it types.
                let towardsTop = tooHigh
                let (low, high) = dragRows()
                let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: towardsTop ? high : low))
                let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: towardsTop ? low : high))
                start.press(forDuration: 0.05, thenDragTo: end)
            } else {
                _ = target.waitForExistence(timeout: 0.5)
                if !target.exists { if seen { app.swipeDown() } else { app.swipeUp() } }
            }
        }
        XCTFail("\(identifier) never appeared", file: file, line: line)
        return target
    }

    /// The two heights (as screen fractions) a short drag runs between: the
    /// usual 0.4 and 0.65, pulled up above the keyboard when one is open.
    private func dragRows() -> (low: CGFloat, high: CGFloat) {
        let ceiling = keyboardTop().map { ($0 - app.frame.minY) / app.frame.height - 0.05 } ?? 1
        let low = min(0.65, ceiling)
        return (low, min(0.4, low - 0.2))
    }

    /// Scrolls back up until the element is there: the list only builds the
    /// rows on screen, so one scrolled past is not in the tree at all.
    private func revealAbove(_ identifier: String, swipes: Int = 6) -> Bool {
        for _ in 0 ..< swipes {
            if element(identifier).exists { return true }
            app.swipeDown()
        }
        return element(identifier).exists
    }

    /// Looks above and then below: after a tap the list may sit on either
    /// side of the row that changed.
    private func findAnywhere(_ identifier: String) -> Bool {
        if appear(identifier, timeout: 2) != nil { return true }
        if revealAbove(identifier, swipes: 4) { return true }
        for _ in 0 ..< 8 {
            app.swipeUp()
            if element(identifier).exists { return true }
        }
        return false
    }

    /// Taps the switch itself, not its label: a tap on the row's text does
    /// not toggle it.
    private func tapSwitch(_ identifier: String) {
        _ = reveal(identifier)
        for _ in 0 ..< 6 {
            let row = element(identifier)
            let inner = row.switches.firstMatch
            let hasInnerSwitch = inner.exists
            let target = hasInnerSwitch ? inner : row
            let band = clearBand()
            let top = band.top ?? app.frame.minY + 60
            let bottom = band.bottom ?? app.frame.maxY - 40
            let frame = target.frame
            // A partly covered SwiftUI switch can be "hittable" while its
            // tap lands on the floating Disconnect button in the navigation bar.
            if frame.minY >= top && frame.maxY <= bottom && target.isHittable {
                target.coordinate(withNormalizedOffset: CGVector(dx: hasInnerSwitch ? 0.5 : 0.9, dy: 0.5)).tap()
                return
            }
            let down = frame.minY < top
            let (low, high) = dragRows()
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? high : low))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? low : high))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTFail("\(identifier) is covered by navigation or the tab bar")
    }

    /// Empties a text field with the keyboard's own delete key, as many times
    /// as it holds characters, so it does not depend on the language of the
    /// edit menu ("Select All" / "Alles auswählen"). The tap goes to the right
    /// edge: the delete key only removes what lies before the caret.
    private func clear(_ field: XCUIElement) {
        for _ in 0 ..< 3 {
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
            let text = field.value as? String ?? ""
            if text.isEmpty || text == field.placeholderValue { return }
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: text.count))
        }
    }

    /// Waits until the label of the element contains the text. Reads the
    /// label only: no scrolling, no hit test, so an element under the keyboard
    /// or the navigation bar counts as long as it is in the tree.
    private func labelContains(_ identifier: String, _ text: String, timeout: TimeInterval = 8) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if element(identifier).label.contains(text) { return true }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return element(identifier).label.contains(text)
    }

    private func snapshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func join(_ address: String) {
        let field = reveal("join.address")
        field.tap()
        field.typeText(address)
        reveal("join.login").tap()
    }

    func testProductWordmarkInSettings() {
        launch()
        XCTAssertTrue(app.images["wavemesh"].firstMatch.waitForExistence(timeout: 3))
        snapshot("wordmark settings")
    }

    func testTaskNavigationSearchAndServiceDetails() {
        launch()
        join("wave.example.org")
        XCTAssertNotNil(appear("wave.self.ops.example.org"))
        selectTab("Dienste")
        XCTAssertTrue(reveal("service.details.grafana").exists)
        snapshot("services")
        reveal("service.details.grafana").tap()
        XCTAssertTrue(app.navigationBars["Dienstdetails"].waitForExistence(timeout: 3))
        XCTAssertEqual(app.state, .runningForeground, "Details also opened the browser")
        snapshot("service details")
        if app.buttons["service.detail.close"].exists { app.buttons["service.detail.close"].tap() }
        selectTab("Geräte")
        snapshot("devices")
        selectTab("Diagnose")
        XCTAssertTrue(reveal("wave.check.ops.example.org").exists)
        snapshot("diagnostics")
        selectTab("Einstellungen")
        XCTAssertTrue(reveal("autoConnect", timeout: 35).exists)
        snapshot("settings")
    }

    func testDirectorySearchShowsEmptyResults() {
        launch()
        join("wave.example.org")
        XCTAssertNotNil(appear("wave.self.ops.example.org"))
        selectTab("Dienste")
        snapshot("services")
        let search = app.searchFields.firstMatch
        if !search.exists { app.swipeDown() }
        XCTAssertTrue(search.waitForExistence(timeout: 3))
        search.tap()
        search.typeText("unmatched-service")
        XCTAssertTrue(app.staticTexts["Keine passenden Dienste."].waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["service.details.grafana"].exists)
        snapshot("empty search")
    }

    // MARK: -

    func testTheDisclosureComesFirstAndOnlyOnce() {
        launch(acceptDisclosure: false)
        XCTAssertTrue(app.buttons["disclosure.continue"].waitForExistence(timeout: 3))
        snapshot("1 disclosure")
        app.buttons["disclosure.continue"].firstMatch.tap()
        XCTAssertTrue(reveal("join.address").exists)
        snapshot("2 empty")
        app.terminate()
        launch(fresh: false, acceptDisclosure: false)
        XCTAssertFalse(app.buttons["disclosure.continue"].waitForExistence(timeout: 2), "the disclosure came back")
    }

    func testJoiningStartsTheTunnelAndShowsTheWave() {
        launch()
        join("wave.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        XCTAssertTrue(element("tunnel.disconnect").exists, "the tunnel did not start by itself")
        XCTAssertTrue(element("wave.self.ops.example.org").label.contains(".ops.example.org"))
        snapshot("3 joined")
    }

    func testTheDeviceNameIsShownAsTheWaveWillCallIt() {
        launch()
        let field = reveal("device.name")
        clear(field)
        field.typeText("Möllenbeck Büro")
        // The preview is only read, so it need not be on screen. It is a footer
        // that can lie under the open keyboard: it is in the tree with the
        // right label, but never passes the clear-band check of `reveal`.
        XCTAssertTrue(labelContains("device.preview", "moellenbeck-buero"), element("device.preview").label)
        app.swipeDown()
        join("wave.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        XCTAssertTrue(element("wave.self.ops.example.org").label.contains("moellenbeck-buero."),
                      element("wave.self.ops.example.org").label)
    }

    func testTheWavesDomainInsteadOfItsControlServerIsExplained() {
        launch()
        join("ops.example.org")
        let failure = appear("failure") ?? element("failure")
        XCTAssertTrue(failure.exists)
        XCTAssertTrue(failure.label.contains("nicht die Domain deines Waves"), failure.label)
        snapshot("4 wrong address")
    }

    func testAWaitingLoginCanBeCancelled() {
        launch()
        join("slow.example.org")
        XCTAssertTrue((appear("login.waiting", timeout: 8) != nil))
        snapshot("5 waiting for approval")
        reveal("login.cancel").tap()
        XCTAssertTrue(element("login.waiting").waitForNonExistence(timeout: 5))
        XCTAssertFalse(element("failure").exists, "a cancel the person chose was reported as an error")
        XCTAssertFalse(element("wave.toggle.slow.example.org").exists)
    }

    func testAWaveIsPausedAndResumedWithoutLeaving() {
        launch()
        join("wave.example.org")
        XCTAssertNotNil(appear("wave.toggle.ops.example.org"))
        tapSwitch("wave.toggle.ops.example.org")
        XCTAssertTrue((appear("wave.paused.ops.example.org", timeout: 5) != nil))
        snapshot("6 paused")
        tapSwitch("wave.toggle.ops.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 5) != nil))
    }

    func testLeavingAsksFirst() {
        launch()
        join("wave.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        reveal("wave.leave.ops.example.org").tap()
        XCTAssertTrue(app.buttons["leave.confirm"].waitForExistence(timeout: 3), "leaving did not ask")
        snapshot("7 leave?")
        app.buttons["leave.confirm"].firstMatch.tap()
        XCTAssertTrue(element("wave.toggle.ops.example.org").waitForNonExistence(timeout: 5))
    }

    func testARemovedWaveSaysSoAndOffersANewLogin() {
        launch(["-UITestRemovedWave"])
        XCTAssertNotNil(appear("tunnel.connect"))
        element("tunnel.connect").tap()
        XCTAssertTrue((appear("wave.removed.ops.example.org", timeout: 8) != nil))
        snapshot("8 removed")
        reveal("wave.loginAgain.ops.example.org").tap()
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        XCTAssertFalse(element("wave.removed.ops.example.org").exists)
    }

    func testAnotherVPNIsAskedAboutBeforeConnecting() {
        launch(["-UITestOtherVPN"])
        XCTAssertNotNil(appear("tunnel.connect"))
        element("tunnel.connect").tap()
        XCTAssertTrue(app.buttons["takeover.confirm"].waitForExistence(timeout: 3), "connected over another VPN without asking")
        snapshot("9 another VPN")
        app.buttons["takeover.confirm"].firstMatch.tap()
        XCTAssertTrue((appear("tunnel.disconnect", timeout: 5) != nil))
    }

    func testDisconnectingKeepsTheWavesOnScreen() {
        launch()
        join("wave.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        XCTAssertNotNil(appear("tunnel.disconnect"))
        element("tunnel.disconnect").tap()
        XCTAssertTrue((appear("tunnelOff", timeout: 5) != nil))
        XCTAssertTrue(element("wave.toggle.ops.example.org").exists, "the wave vanished with the tunnel")
        snapshot("10 tunnel off")
    }

    func testServicesAndTheWebInterfaceAreOneTapAway() {
        launch()
        join("wave.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        XCTAssertTrue(reveal("service.grafana").exists)
        XCTAssertTrue(reveal("wave.web.ops.example.org").exists)
        snapshot("11 services and web")
    }

    func testTheLogSaysWhatHappened() {
        launch()
        join("wave.example.org")
        XCTAssertTrue((appear("wave.self.ops.example.org", timeout: 8) != nil))
        reveal("log").tap()
        let text = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "join wave.example.org")).firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 5), "the join is not in the log")
        snapshot("12 log")
    }

    /// Half a megabyte of log once drew as a black page, and sharing it as
    /// text sent nothing. Now it is drawn line by line and shared as a file.
    func testALongLogIsReadableAndSharedAsAFile() {
        launch(["-UITestLongLog"])
        reveal("log").tap()
        let last = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "line 6000 of a long day")).firstMatch
        XCTAssertTrue(last.waitForExistence(timeout: 5), "the end of a long log is not shown")
        snapshot("13 long log")
        let share = app.buttons["log.share"]
        XCTAssertTrue(share.waitForExistence(timeout: 2))
        share.tap()
        // The share sheet offers a document, which is what a messenger takes.
        let sheet = app.otherElements["ActivityListView"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 5), "the share sheet did not open")
        snapshot("14 share log")
    }

    func testConnectingAutomaticallyIsAChoiceThatIsKept() {
        launch()
        XCTAssertEqual(reveal("autoConnect").value as? String, "1")
        tapSwitch("autoConnect")
        XCTAssertEqual(element("autoConnect").value as? String, "0")
        app.terminate()
        launch(fresh: false)
        XCTAssertEqual(reveal("autoConnect").value as? String, "0", "the choice was not kept")
    }

    /// A fresh start forgets the last test's choices -- the other tests rely
    /// on starting from the defaults.
    func testAFreshStartBeginsFromTheDefaults() {
        launch()
        tapSwitch("autoConnect")
        XCTAssertEqual(element("autoConnect").value as? String, "0")
        app.terminate()
        launch()
        XCTAssertEqual(reveal("autoConnect").value as? String, "1", "a fresh start kept the last choice")
    }

    /// One server, two projects: the second wave is added at the same server,
    /// listed beside the first under its own name, and paused on its own.
    /// A QR code from the web interface opens the app with its server -- and
    /// asks before anything joins. iOS starts the app afresh for the link,
    /// the way it does right after installing; the question has to survive
    /// the disclosure that comes first.
    func testAQRCodeLinkAsksBeforeJoining() {
        launch()
        app.open(URL(string: "wavemesh://join?server=https%3A%2F%2Fwave.example.org")!)
        let disclosure = app.buttons["disclosure.continue"]
        if disclosure.waitForExistence(timeout: 5) { disclosure.tap() }
        let confirm = app.buttons["invite.confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 8), "the link did not ask")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "wave.example.org")).firstMatch.exists,
                      "the question does not name the server")
        XCTAssertNil(appear("wave.self.ops.example.org", timeout: 1), "something joined before the answer")
        snapshot("16 invite")
    }

    /// "Check connection" says in sentences what works -- and opens a real
    /// connection to every service (here a stand-in that answers).
    func testCheckingAWaveSaysWhatWorks() {
        launch()
        join("wave.example.org")
        XCTAssertNotNil(appear("wave.self.ops.example.org"))
        reveal("wave.check.ops.example.org").tap()
        XCTAssertNotNil(appear("check.control"), "the check page did not open")
        XCTAssertNotNil(appear("check.relay"))
        let service = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "23 ms")).firstMatch
        XCTAssertTrue(service.waitForExistence(timeout: 8), "the service was not checked")
        snapshot("17 check connection")
    }

    /// Whether a wave has a relay is said per wave: without one, a peer that
    /// can only be reached through it shows "not reached" and nothing else.
    func testEachWaveSaysWhetherItHasARelay() {
        launch()
        join("wave.example.org")
        XCTAssertNotNil(appear("wave.relay.ops.example.org"), "the first wave does not show its relay")
        reveal("wave.add.ops.example.org").tap()
        XCTAssertTrue(reveal("wave.self.project-b.example.org", timeout: 12).exists, "the second wave did not appear")
        reveal("wave.leave.project-b.example.org")
        XCTAssertTrue(element("wave.noRelay.project-b.example.org").exists, "a wave without a relay does not say so")
        snapshot("15 relay per wave")
    }

    func testASecondWaveAtTheSameServerStaysApart() {
        launch()
        join("wave.example.org")
        XCTAssertNotNil(appear("wave.self.ops.example.org"))
        reveal("wave.add.ops.example.org").tap()
        XCTAssertTrue(reveal("wave.self.project-b.example.org", timeout: 12).exists, "the second wave did not appear")
        snapshot("13 two waves at one server")
        // Paused while it is on screen: the list builds only what is visible,
        // and a switch scrolled to and back is easy to miss.
        tapSwitch("wave.toggle.project-b.example.org")
        XCTAssertTrue(findAnywhere("wave.paused.project-b.example.org"), "the second wave did not pause")
        XCTAssertTrue(revealAbove("wave.self.ops.example.org"), "pausing the second paused the first")
    }
}
