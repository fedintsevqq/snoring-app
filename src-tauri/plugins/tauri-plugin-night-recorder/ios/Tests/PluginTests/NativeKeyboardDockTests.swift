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

    @MainActor func testPhoneRetainsDockedSessionAcrossAmbiguousLandscapeFrames() {
        var state = NativeKeyboardDock.VisibilityState()
        let portrait = CGRect(x: 0, y: 0, width: 390, height: 844)
        let landscape = CGRect(x: 0, y: 0, width: 844, height: 390)
        let portraitDock = CGRect(x: 0, y: 470, width: 390, height: 374)
        let stalePortraitFrame = NativeKeyboardDock.geometry(portraitDock, in: landscape)
        XCTAssertEqual(stalePortraitFrame, .ambiguous)
        XCTAssertTrue(state.apply(.willShow, geometry: NativeKeyboardDock.geometry(portraitDock, in: portrait), isPhone: true))
        XCTAssertTrue(state.apply(.frameWillChange, geometry: stalePortraitFrame, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: stalePortraitFrame, isPhone: true))
        // Do not assume the runtime's screen-coordinate end frame is exact:
        // the window-local layout guide can independently confirm obstruction.
        let landscapeDock = CGRect(x: 0, y: 210, width: 844, height: 180)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(landscapeDock, in: landscape), .docked)
        XCTAssertTrue(state.apply(.frameDidChange, geometry: stalePortraitFrame, isPhone: true, guide: .docked))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: NativeKeyboardDock.geometry(portraitDock, in: portrait), isPhone: true))
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        assertSettledDismissal(&state)
    }

    @MainActor func testPhoneRestoresForAccessoryClearFrameEvenWithoutDidHide() {
        var state = NativeKeyboardDock.VisibilityState()
        let bounds = CGRect(x: 0, y: 0, width: 844, height: 390)
        let accessory = CGRect(x: 0, y: 346, width: 844, height: 44)
        let clear = CGRect(x: 0, y: 390, width: 844, height: 180)
        XCTAssertEqual(NativeKeyboardDock.geometry(accessory, in: bounds), .accessory)
        XCTAssertEqual(NativeKeyboardDock.geometry(clear, in: bounds), .clear)
        let staleGuide = CGRect(x: 0, y: 210, width: 844, height: 180)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(staleGuide, in: bounds), .docked)
        XCTAssertEqual(NativeKeyboardDock.geometry(accessory, in: bounds), .accessory)
        XCTAssertEqual(NativeKeyboardDock.geometry(clear, in: bounds), .clear)
        XCTAssertEqual(NativeKeyboardDock.geometry(.zero, in: bounds), .ambiguous)
        XCTAssertEqual(NativeKeyboardDock.geometry(CGRect(x: CGFloat.nan, y: 0, width: 844, height: 180), in: bounds), .ambiguous)
        // Hardware keyboard accessory alone is not a software keyboard.
        XCTAssertFalse(state.apply(.frameDidChange, geometry: .accessory, isPhone: true))
        XCTAssertFalse(state.apply(.frameDidChange, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameWillChange, geometry: .accessory, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .accessory, isPhone: true))
        assertSettledDismissal(&state)
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true))
        assertSettledDismissal(&state)
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.frameWillChange, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .ambiguous, isPhone: true))
        assertSettledDismissal(&state)
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.resume, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.resume, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.settle, geometry: .docked, isPhone: true))
        assertSettledDismissal(&state)
    }

    @MainActor private func assertSettledDismissal(
        _ state: inout NativeKeyboardDock.VisibilityState,
        file: StaticString = #filePath, line: UInt = #line
    ) {
        XCTAssertTrue(state.pendingDismissal, file: file, line: line)
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true), file: file, line: line)
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true), file: file, line: line)
        XCTAssertFalse(state.apply(.settle, geometry: .clear, isPhone: true), file: file, line: line)
    }

    @MainActor func testClearFrameDuringRotationCannotReopenDock() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.geometryTransition, geometry: .ambiguous, isPhone: true))
        // In the native RED screenshot the keyboard remains visible on
        // the right edge; the old reducer revoked the dock on a clear frame.
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true))
        XCTAssertFalse(state.pendingDismissal)
        for _ in 0..<5 {
            XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
        }
        // Explicit dismissal on the same active scene still restores it.
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        assertSettledDismissal(&state)
    }

    @MainActor func testResumeClearGuideRetainsKeyboardUntilNewEvidence() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.sceneSuspend, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.resume, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.settle, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .docked, isPhone: true))
        XCTAssertFalse(state.pendingDismissal)
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        assertSettledDismissal(&state)
    }

    @MainActor func testInactiveHideWithNoReturningKeyboardAndCancelledDismissal() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.sceneSuspend, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.resume, geometry: .clear, isPhone: true))
        assertSettledDismissal(&state)
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .docked, isPhone: true))
        XCTAssertFalse(state.pendingDismissal)
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
    }

    @MainActor func testResumeWithoutAnyHideNotificationRequiresSettledGuide() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.sceneSuspend, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.apply(.resume, geometry: .clear, isPhone: true))
        assertSettledDismissal(&state)
    }

    @MainActor func testGuideEvidenceDistinguishesSafeAreaAndTransientGeometry() {
        let bounds = CGRect(x: 0, y: 0, width: 844, height: 390)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(CGRect(x: 536, y: 0, width: 308, height: 390), in: bounds), .docked)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(CGRect(x: 0, y: 356, width: 844, height: 34), in: bounds), .clear)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(.zero, in: bounds), .ambiguous)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(CGRect(x: 300, y: 50, width: 308, height: 250), in: bounds), .ambiguous)
    }

    @MainActor func testCompletedClearOrAccessoryWithStaleDockedGuideRetainsDismissalOrigin() {
        let cases: [NativeKeyboardDock.GeometryEvidence] = [.clear, .accessory]
        for evidence in cases {
            var state = NativeKeyboardDock.VisibilityState()
            XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
            XCTAssertTrue(state.apply(.frameDidChange, geometry: evidence, isPhone: true, guide: .docked))
            XCTAssertEqual(state.dismissalOrigin, .frame)
            XCTAssertTrue(state.apply(.settle, geometry: .docked, isPhone: true))
            XCTAssertEqual(state.dismissalOrigin, .frame)
            assertSettledDismissal(&state)
        }
    }

    @MainActor func testProtectedRotationDidHideWithoutWillHideSettlesNormally() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.geometryTransition, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(state.transitionProtected)
        XCTAssertFalse(state.hiding)
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        XCTAssertEqual(state.dismissalOrigin, .explicitHide)
        // Another bounds change cannot erase an explicit dismissal, nor can
        // a docked guide sample immediately following the hide.
        XCTAssertTrue(state.apply(.geometryTransition, geometry: .ambiguous, isPhone: true))
        XCTAssertEqual(state.dismissalOrigin, .explicitHide)
        XCTAssertTrue(state.apply(.settle, geometry: .docked, isPhone: true))
        XCTAssertEqual(state.dismissalOrigin, .explicitHide)
        assertSettledDismissal(&state)
    }

    @MainActor func testRenewedWillShowCancelsExplicitDismissal() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        XCTAssertEqual(state.dismissalOrigin, .explicitHide)
        XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertNil(state.dismissalOrigin)
        for _ in 0..<5 {
            XCTAssertTrue(state.apply(.settle, geometry: .clear, isPhone: true))
        }
    }

    @MainActor func testMonotonicCadenceRejectsCollapsedDelayedCallbacks() {
        XCTAssertTrue(NativeKeyboardDock.canSample(after: nil, at: 20))
        // Simulates a main queue blocked far beyond all old deadlines.
        // Only the first delivery at t=20 is accepted. Same-timestamp and
        // closely spaced deliveries must never count as additional samples.
        XCTAssertFalse(NativeKeyboardDock.canSample(after: 20, at: 20))
        XCTAssertFalse(NativeKeyboardDock.canSample(after: 20, at: 20.1))
        XCTAssertTrue(NativeKeyboardDock.canSample(after: 20, at: 20.31))
        XCTAssertFalse(NativeKeyboardDock.canSample(after: 20.31, at: 20.31))
        XCTAssertTrue(NativeKeyboardDock.canSample(after: 20.31, at: 20.62))
        XCTAssertFalse(NativeKeyboardDock.canSample(after: 20, at: 19))
        XCTAssertFalse(NativeKeyboardDock.canSample(after: 20, at: .nan))
    }

    @MainActor func testGuideClearRequiresCurrentWindowCoverageAndBottomIntersection() {
        let bounds = CGRect(x: 0, y: 0, width: 844, height: 390)
        let stale: [CGRect] = [
            CGRect(x: 2000, y: 500, width: 1, height: 1),
            CGRect(x: 0, y: 356, width: 1, height: 34),
            CGRect(x: 800, y: 356, width: 844, height: 34),
            CGRect(x: 0, y: 500, width: 844, height: 1),
            CGRect(x: 0, y: 390, width: 844, height: 1),
            CGRect(x: 0, y: 391, width: 844, height: 0),
            CGRect(x: 0, y: 310, width: 844, height: 1),
        ]
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true))
        for frame in stale {
            let evidence = NativeKeyboardDock.guideEvidence(frame, in: bounds)
            XCTAssertEqual(evidence, .ambiguous)
            XCTAssertTrue(state.apply(.settle, geometry: evidence, isPhone: true))
        }
        XCTAssertEqual(state.dismissalOrigin, .explicitHide)
        let anchored = CGRect(x: 0, y: 356, width: 844, height: 34)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(anchored, in: bounds), .clear)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(CGRect(x: 0, y: 390, width: 844, height: 0), in: bounds), .clear)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(CGRect(x: 211, y: 356, width: 633, height: 34), in: bounds), .clear)
        let translated = CGRect(x: 50, y: 20, width: 844, height: 390)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(CGRect(x: 50, y: 376, width: 844, height: 34), in: translated), .clear)
        assertSettledDismissal(&state)
    }

    @MainActor func testReconciliationBudgetCannotResetOnGeometryRebasesOrSpacingRetries() {
        var budget = NativeKeyboardDock.ReconciliationBudget(startUptime: 20)
        // Every callback consumes the same budget, even if a bounds rebase
        // or spacing retry means no guide sample was accepted.
        for index in 0..<NativeKeyboardDock.ReconciliationBudget.maximumAttempts {
            XCTAssertTrue(budget.consume(at: 20 + Double(index) * 0.01))
        }
        XCTAssertEqual(budget.remainingAttempts, 0)
        XCTAssertFalse(budget.canSchedule(at: 20.2))
        XCTAssertFalse(budget.consume(at: 20.2))

        var delayed = NativeKeyboardDock.ReconciliationBudget(startUptime: 20)
        XCTAssertTrue(delayed.consume(at: 20.1))
        XCTAssertTrue(delayed.consume(at: 23.9))
        XCTAssertGreaterThan(delayed.remainingAttempts, 0)
        XCTAssertFalse(delayed.withinDeadline(at: 24.01))
        XCTAssertFalse(delayed.consume(at: 24.01))
        XCTAssertFalse(delayed.consume(at: 19))
        XCTAssertFalse(delayed.consume(at: .nan))
    }

    @MainActor func testObservedR9RawDidHideZeroGuideRecoversOnlyAfterThirdSettledSample() {
        // Exact R9 trace relative to 02:44:04 local: completed raw clear +
        // duplicate didHide, then five CGRect.zero guide observations.
        let bounds = CGRect(x: 0, y: 0, width: 390, height: 844)
        let raw = CGRect(x: 0, y: 844, width: 390, height: 376)
        let valid = NativeKeyboardDock.isValidatedRawDismissalFrame(raw, in: bounds)
        XCTAssertTrue(valid)
        XCTAssertEqual(NativeKeyboardDock.guideEvidence(.zero, in: bounds), .ambiguous)
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameWillChange, geometry: .clear, isPhone: true, now: 0.250))
        XCTAssertTrue(state.apply(.willHide, geometry: .ambiguous, isPhone: true, now: 0.251))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: valid, now: 0.787))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 0.787))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: valid, now: 0.791))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 0.792))
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 0.943))
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 1.257))
        XCTAssertFalse(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 1.572))
        XCTAssertFalse(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 1.886))
        XCTAssertFalse(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 2.200))
    }

    @MainActor func testZeroGuideAloneOrMissingHideProofNeverRestoresDock() {
        for hasRawProof in [false, true] {
            var state = NativeKeyboardDock.VisibilityState()
            XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
            XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: hasRawProof, now: 10))
            if !hasRawProof {
                XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 10.1))
            }
            // In one case only explicit hide, in the other only validated raw
            // completed clear. Neither is sufficient with an unavailable guide.
            for now in [10.4, 10.8, 11.2, 11.6, 12.0] {
                XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
            }
        }
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 10))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 10.1))
        // Nonzero ambiguous guide is not the observed unavailable zero guide.
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: false, now: 10.4))
        for now in [10.8, 11.2, 11.6] {
            XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
        }
    }

    @MainActor func testRawDismissalFrameStrictCurrentBoundsValidation() {
        let bounds = CGRect(x: 0, y: 0, width: 390, height: 844)
        let valid = CGRect(x: 0, y: 844, width: 390, height: 376)
        XCTAssertTrue(NativeKeyboardDock.isValidatedRawDismissalFrame(valid, in: bounds))
        XCTAssertTrue(NativeKeyboardDock.isValidatedRawDismissalFrame(CGRect(x: 97.5, y: 845, width: 292.5, height: 376), in: bounds))
        for frame in [
            CGRect(x: 0, y: 1288, width: 390, height: 376),
            CGRect(x: 0, y: 843, width: 390, height: 376),
            CGRect(x: 0, y: 844, width: 1, height: 376),
            CGRect(x: 500, y: 844, width: 390, height: 376),
            CGRect(x: 0, y: 844, width: 390, height: 44),
            CGRect(x: 0, y: 844, width: 390, height: 900),
            CGRect(x: 0, y: 844, width: 844, height: 376),
            CGRect(x: 390, y: 844, width: -390, height: 376),
            CGRect(x: CGFloat.nan, y: 844, width: 390, height: 376),
            .zero
        ] {
            XCTAssertFalse(NativeKeyboardDock.isValidatedRawDismissalFrame(frame, in: bounds))
        }
        let translated = CGRect(x: 50, y: 20, width: 844, height: 390)
        XCTAssertTrue(NativeKeyboardDock.isValidatedRawDismissalFrame(CGRect(x: 50, y: 410, width: 844, height: 180), in: translated))
    }

    @MainActor func testRotationInactiveAndPositiveEvidenceInvalidateRawHideProof() {
        let invalidations: [NativeKeyboardDock.VisibilityEvent] = [.geometryTransition, .sceneSuspend, .resume, .willShow, .frameDidChange, .settle]
        for event in invalidations {
            var state = NativeKeyboardDock.VisibilityState()
            XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
            XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 20))
            XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 20.1))
            let evidence: NativeKeyboardDock.GeometryEvidence = [.willShow, .frameDidChange, .settle].contains(event) ? .docked : .ambiguous
            XCTAssertTrue(state.apply(event, geometry: evidence, isPhone: true, now: 20.2))
            if event == .sceneSuspend {
                XCTAssertTrue(state.apply(.resume, geometry: .ambiguous, isPhone: true, now: 20.3))
            }
            for now in [20.5, 20.9, 21.3] {
                XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
            }
        }
        var protected = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(protected.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(protected.apply(.geometryTransition, geometry: .ambiguous, isPhone: true))
        XCTAssertTrue(protected.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 30))
        XCTAssertTrue(protected.apply(.didHide, geometry: .clear, isPhone: true, now: 30.1))
        for now in [30.4, 30.8, 31.2] {
            XCTAssertTrue(protected.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
        }
    }

    @MainActor func testStaleRawProofAndRenewedWillHideCannotPairWithOldEvidence() {
        var stale = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(stale.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(stale.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 1))
        XCTAssertTrue(stale.apply(.didHide, geometry: .clear, isPhone: true, now: 6))
        for now in [6.3, 6.7, 7.1] {
            XCTAssertTrue(stale.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
        }
        var renewed = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(renewed.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(renewed.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 10))
        XCTAssertTrue(renewed.apply(.didHide, geometry: .clear, isPhone: true, now: 10.1))
        XCTAssertTrue(renewed.apply(.willHide, geometry: .ambiguous, isPhone: true, now: 10.2))
        XCTAssertTrue(renewed.apply(.didHide, geometry: .clear, isPhone: true, now: 10.3))
        for now in [10.6, 11.0, 11.4] {
            XCTAssertTrue(renewed.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
        }
        var newFrame = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(newFrame.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(newFrame.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 20))
        XCTAssertTrue(newFrame.apply(.didHide, geometry: .clear, isPhone: true, now: 20.1))
        XCTAssertTrue(newFrame.apply(.frameWillChange, geometry: .clear, isPhone: true, now: 20.2))
        XCTAssertTrue(newFrame.apply(.didHide, geometry: .clear, isPhone: true, now: 20.3))
        for now in [20.6, 21.0, 21.4] {
            XCTAssertTrue(newFrame.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
        }
    }

    @MainActor func testExplicitHideBeforeRawCompletionCanPairWithinActiveStableWindow() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 40))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 40.1))
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 40.4))
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 40.8))
        XCTAssertFalse(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 41.2))
    }

    @MainActor func testAbortedGenerationCannotLendRawOrHideProofToLaterDismissal() {
        // Missing scene notifications do not preserve proof after a callback
        // itself detects detached/inactive window or an exhausted deadline.
        for rawFirst in [true, false] {
            var state = NativeKeyboardDock.VisibilityState()
            XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
            if rawFirst {
                XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 10))
            } else {
                XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 10))
            }
            state.reconciliationEnded(aborted: true)
            XCTAssertFalse(state.pendingDismissal)
            if rawFirst {
                XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 10.1))
            } else {
                XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 10.1))
            }
            for now in [10.4, 10.8, 11.2] {
                XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
            }
        }
    }

    @MainActor func testMissingFrameNewEventCancelsPriorProofAndPartialSamples() {
        for _ in [NativeKeyboardDock.VisibilityEvent.willShow, .frameWillChange] {
            var state = NativeKeyboardDock.VisibilityState()
            XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
            XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 20))
            XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 20.1))
            XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 20.4))
            XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 20.8))
            // receive() cancels the current generation before returning on
            // either malformed notification. Source guard checks that wiring.
            state.reconciliationEnded(aborted: true)
            XCTAssertFalse(state.pendingDismissal)
            XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 21.2))
            XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 21.3))
            for now in [21.6, 22.0, 22.4] {
                XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
            }
        }
    }

    @MainActor func testNormalEndRetiresProofAndSamplesButKeepsOrdinaryDismissalCandidate() {
        var state = NativeKeyboardDock.VisibilityState()
        XCTAssertTrue(state.apply(.willShow, geometry: .docked, isPhone: true))
        XCTAssertTrue(state.apply(.frameDidChange, geometry: .clear, isPhone: true, validatedRawClear: true, now: 30))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 30.1))
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 30.4))
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 30.8))
        state.reconciliationEnded(aborted: false)
        XCTAssertEqual(state.dismissalOrigin, .explicitHide)
        XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: 31.2))
        XCTAssertTrue(state.apply(.didHide, geometry: .clear, isPhone: true, now: 31.3))
        for now in [31.6, 32.0, 32.4] {
            XCTAssertTrue(state.apply(.settle, geometry: .ambiguous, isPhone: true, zeroGuide: true, now: now))
        }
        // A future real anchored guide can still confirm ordinary absence.
        assertSettledDismissal(&state)
    }

    @MainActor func testIPadFloatingFrameStillRestoresDock() {
        var state = NativeKeyboardDock.VisibilityState()
        let bounds = CGRect(x: 0, y: 0, width: 1024, height: 1366)
        let docked = CGRect(x: 0, y: 950, width: 1024, height: 416)
        let floating = CGRect(x: 325, y: 800, width: 320, height: 290)
        XCTAssertTrue(state.apply(.frameWillChange, geometry: NativeKeyboardDock.geometry(docked, in: bounds), isPhone: false))
        XCTAssertTrue(state.apply(.frameWillChange, geometry: .ambiguous, isPhone: false))
        XCTAssertFalse(state.apply(.frameDidChange, geometry: NativeKeyboardDock.geometry(floating, in: bounds), isPhone: false))
    }
}
