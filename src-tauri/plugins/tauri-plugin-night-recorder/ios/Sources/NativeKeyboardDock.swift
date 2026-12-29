import UIKit
import WebKit

/// Keep the floating web navigation out of a docked native software keyboard.
/// UIKit owns the screen-coordinate keyboard geometry; no WebKit viewport
/// offset guessing, focus/field content reads, native IPC, or permissions.
@MainActor final class NativeKeyboardDock {
    private weak var webview: WKWebView?
    private var observers: [NSObjectProtocol] = []
    private var state = VisibilityState()
    private var lastBounds: CGRect?
    private weak var lastWindow: UIWindow?
    private var reconciliationGeneration: UInt64 = 0
    // Opt-in native QA telemetry: geometry and reducer state only, never page data.
    private let traceEnabled = ProcessInfo.processInfo.arguments.contains("--qa-keyboard-dock-trace")

    enum VisibilityEvent: Equatable {
        case willShow, frameWillChange, frameDidChange, willHide, didHide
        case sceneSuspend, resume, geometryTransition, settle
    }
    enum GeometryEvidence: Equatable { case docked, accessory, clear, ambiguous }

    /// A single frame/guide sample can be stale during rotation or scene
    /// activation. On iPhone, retain the last confirmed obstruction during
    /// transitions. Restore only after a stable dismissal candidate has
    /// three consecutive non-docked guide samples; docked evidence or a
    /// cancelled dismissal restarts that confirmation.
    enum DismissalOrigin: Equatable { case frame, explicitHide, resume }

    struct VisibilityState {
        private(set) var visible = false
        private(set) var hiding = false
        private(set) var sceneActive = true
        private(set) var transitionProtected = false
        private(set) var dismissalOrigin: DismissalOrigin?
        var pendingDismissal: Bool { dismissalOrigin != nil }
        private var deferredHide = false
        private var nonDockedSamples = 0
        private var rawClearUptime: TimeInterval?
        private var explicitHideUptime: TimeInterval?

        private mutating func clearRawHideProof() {
            rawClearUptime = nil
            explicitHideUptime = nil
        }

        private func canSettleWithZeroGuide(at now: TimeInterval?) -> Bool {
            guard visible, sceneActive, !transitionProtected, dismissalOrigin == .explicitHide,
                  let raw = rawClearUptime, let hide = explicitHideUptime, let now,
                  raw.isFinite, hide.isFinite, now.isFinite,
                  now >= max(raw, hide) else { return false }
            // Both native notifications and the observation must belong to
            // the same bounded reconciliation time window (not a stale hide).
            return now - min(raw, hide) <= ReconciliationBudget.maximumDuration
        }

        private mutating func clearCandidate() {
            hiding = false
            dismissalOrigin = nil
            nonDockedSamples = 0
            clearRawHideProof()
        }

        /// A stopped generation cannot lend its raw/hide proof or samples
        /// to a later reconciliation. Keep ordinary dismissal provenance
        /// when all samples were observed; an interrupted run is untrusted.
        mutating func reconciliationEnded(aborted: Bool) {
            if aborted {
                deferredHide = false
                clearCandidate()
            } else {
                nonDockedSamples = 0
                clearRawHideProof()
            }
        }

        @discardableResult
        mutating func apply(_ event: VisibilityEvent, geometry: GeometryEvidence, isPhone: Bool,
                            guide: GeometryEvidence? = nil, validatedRawClear: Bool = false,
                            zeroGuide: Bool = false, now: TimeInterval? = nil) -> Bool {
            switch event {
            case .sceneSuspend:
                sceneActive = false
                transitionProtected = visible
                deferredHide = false
                clearCandidate()
            case .geometryTransition:
                transitionProtected = visible
                nonDockedSamples = 0
                clearRawHideProof()
                // A real didHide before rotation is still dismissal evidence.
                if dismissalOrigin != .explicitHide { clearCandidate() }
            case .resume:
                sceneActive = true
                clearRawHideProof()
                // Activation can precede keyboard layout. A clear guide here
                // is not proof of dismissal; only positive evidence is final.
                if geometry == .docked {
                    visible = true
                    transitionProtected = false
                    clearCandidate()
                } else if deferredHide || (visible && transitionProtected) {
                    // A missed hide may also occur while no notification is
                    // delivered. Confirm absence only over settled samples.
                    dismissalOrigin = .resume
                    nonDockedSamples = 0
                }
                deferredHide = false
            case .didHide:
                if !isPhone {
                    visible = false
                    clearCandidate()
                } else if !sceneActive {
                    // The OS hides a background scene's keyboard; it may
                    // reappear when the scene activates with the field focused.
                    deferredHide = true
                    clearRawHideProof()
                } else {
                    // Even a protected rotation can deliver a real didHide
                    // without willHide. Retain the candidate; settle it later.
                    dismissalOrigin = .explicitHide
                    hiding = true
                    nonDockedSamples = 0
                    if !transitionProtected, let now, now.isFinite {
                        explicitHideUptime = now
                    } else { clearRawHideProof() }
                }
            case .willHide:
                if sceneActive {
                    hiding = true
                    // A renewed willHide starts a new native hide sequence.
                    clearRawHideProof()
                }
            case .settle:
                guard sceneActive, isPhone else { return visible }
                if geometry == .docked {
                    visible = true
                    transitionProtected = false
                    nonDockedSamples = 0
                    clearRawHideProof()
                } else if pendingDismissal &&
                    (geometry != .ambiguous || (zeroGuide && canSettleWithZeroGuide(at: now))) {
                    nonDockedSamples += 1
                    if nonDockedSamples >= 3 {
                        visible = false
                        transitionProtected = false
                        clearCandidate()
                    }
                } else {
                    nonDockedSamples = 0
                    // Invalid nonzero geometry is not the observed unavailable
                    // CGRect.zero guide and must not extend old proof.
                    if geometry == .ambiguous && !zeroGuide { clearRawHideProof() }
                }
            case .willShow:
                guard sceneActive else { return visible }
                clearCandidate()
                deferredHide = false
                fallthrough
            case .frameWillChange, .frameDidChange:
                guard sceneActive else { return visible }
                if isPhone && event == .frameDidChange && geometry == .clear &&
                    validatedRawClear && !transitionProtected && guide != .docked,
                    let now, now.isFinite {
                    rawClearUptime = now
                } else if event == .frameWillChange || geometry != .clear || event == .frameDidChange {
                    // A new frame animation must produce its own completed proof.
                    clearRawHideProof()
                }
                if geometry == .docked {
                    visible = true
                    if event == .frameDidChange {
                        transitionProtected = false
                        // A completed docked frame cancels an interactive
                        // dismissal. An explicit didHide remains provenance
                        // until a renewed willShow or settled absence.
                        if dismissalOrigin != .explicitHide { clearCandidate() }
                        else { nonDockedSamples = 0 }
                    }
                } else if event == .frameDidChange {
                    if !isPhone {
                        visible = false
                        clearCandidate()
                    } else {
                        // The converted frame and guide are independent
                        // observations. Stale positive guide evidence may
                        // hold the dock hidden but never erase a clear
                        // completed frame's dismissal candidate.
                        if (visible || guide == .docked) &&
                            (hiding || (!transitionProtected &&
                              (geometry == .accessory || geometry == .clear))) {
                            if dismissalOrigin == nil { dismissalOrigin = .frame }
                            nonDockedSamples = 0
                        }
                        if guide == .docked {
                            visible = true
                            transitionProtected = false
                            nonDockedSamples = 0
                        }
                    }
                }
            }
            return visible
        }
    }

    init(webview: WKWebView) {
        self.webview = webview
        let center = NotificationCenter.default
        for name in [UIResponder.keyboardWillShowNotification,
                     UIResponder.keyboardDidShowNotification,
                     UIResponder.keyboardWillChangeFrameNotification,
                     UIResponder.keyboardDidChangeFrameNotification,
                     UIResponder.keyboardWillHideNotification,
                     UIResponder.keyboardDidHideNotification,
                     UIScene.willDeactivateNotification,
                     UIScene.didActivateNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
                // UIKit notifications above are delivered on the main queue.
                DispatchQueue.main.async { self?.receive(notification) }
            })
        }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    /// Use the owning window's bounds, not a WebView that may already have
    /// resized/panned. A small hardware-keyboard accessory or floating iPad
    /// keyboard is not a full-edge docked obstruction.
    static func isDocked(_ frame: CGRect, in bounds: CGRect) -> Bool {
        guard [frame.minX, frame.minY, frame.width, frame.height,
               bounds.minX, bounds.minY, bounds.width, bounds.height].allSatisfy({ $0.isFinite }),
              frame.width > 0, frame.height > 0, bounds.width > 0, bounds.height > 0 else { return false }
        let overlap = frame.intersection(bounds)
        guard !overlap.isNull else { return false }
        let bottom = overlap.height > 80 &&
            overlap.width >= bounds.width * 0.75 && overlap.maxY >= bounds.maxY - 2
        // During rotation UIKit can retain a portrait software keyboard as
        // a full-height obstruction at either landscape side. A bottom-only
        // classifier would restore the dock over the focused field/accessory.
        let landscapeSide = bounds.width > bounds.height && overlap.width > 80 &&
            overlap.height >= bounds.height * 0.75 &&
            (overlap.minX <= bounds.minX + 2 || overlap.maxX >= bounds.maxX - 2)
        return bottom || landscapeSide
    }

    /// Only clear evidence in the owning window's current coordinate space
    /// may restore an iPhone dock without an explicit hide notification.
    /// A narrow, stale portrait frame outside a landscape window is ambiguous.
    static func geometry(_ frame: CGRect, in bounds: CGRect) -> GeometryEvidence {
        if isDocked(frame, in: bounds) { return .docked }
        // Classify only the notification frame. The guide is a separate
        // observation; it must not overwrite dismissal provenance.
        let fallback: GeometryEvidence = .ambiguous
        guard [frame.minX, frame.minY, frame.width, frame.height,
               bounds.minX, bounds.minY, bounds.width, bounds.height].allSatisfy({ $0.isFinite }),
              frame.width > 0, frame.height > 0, bounds.width > 0, bounds.height > 0 else { return fallback }
        let coverage = min(frame.maxX, bounds.maxX) - max(frame.minX, bounds.minX)
        guard coverage >= bounds.width * 0.75 else { return fallback }
        if frame.minY >= bounds.maxY { return .clear }
        // A full-width hardware input accessory at the bottom, not an
        // arbitrary sliver clipped from a software keyboard during rotation.
        if frame.height <= 80 && frame.maxY >= bounds.maxY - 2 &&
            frame.minY >= bounds.maxY - 80 { return .accessory }
        return fallback
    }

    /// Strictly validate the raw completed software-keyboard dismissal frame.
    /// A stale far-off frame is not proof even if the broad classifier says
    /// clear. The actual R9 trace had a full-width frame starting at maxY.
    static func isValidatedRawDismissalFrame(_ frame: CGRect, in bounds: CGRect) -> Bool {
        guard [frame.minX, frame.minY, frame.maxX, frame.maxY, frame.size.width, frame.size.height,
               bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, bounds.size.width, bounds.size.height].allSatisfy({ $0.isFinite }),
              bounds.size.width > 0, bounds.size.height > 0,
              frame.size.width > 0, frame.size.width <= bounds.width + 4,
              frame.size.height > 80, frame.size.height <= bounds.height else { return false }
        let coverage = min(frame.maxX, bounds.maxX) - max(frame.minX, bounds.minX)
        return coverage >= bounds.width * 0.75 &&
            frame.minY >= bounds.maxY && frame.minY <= bounds.maxY + 2
    }

    private func receive(_ notification: Notification) {
        guard let webview = webview, let window = webview.window,
              let scene = window.windowScene else {
            finishReconciliation(reconciliationGeneration)
            return
        }
        let screen = scene.screen
        let isPhone = window.traitCollection.userInterfaceIdiom == .phone
        let sceneEvent = notification.name == UIScene.willDeactivateNotification ||
            notification.name == UIScene.didActivateNotification
        if sceneEvent {
            guard isPhone, let activatedScene = notification.object as? UIScene,
                  activatedScene === scene else { return }
        } else {
            if let sourceScreen = notification.object as? UIScreen, sourceScreen !== screen { return }
            if (notification.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? NSNumber)?.boolValue == false { return }
        }
        if let previous = lastBounds, isPhone,
           previous != window.bounds || lastWindow !== window {
            state.apply(.geometryTransition, geometry: .ambiguous, isPhone: true)
            reconciliationGeneration &+= 1
            trace("bounds changed", window: window, frame: nil, guide: nil)
        }
        lastBounds = window.bounds
        lastWindow = window
        if isPhone && !window.keyboardLayoutGuide.followsUndockedKeyboard {
            // A side obstruction during rotation need not be docked at the
            // bottom. The guide must follow undocked geometry on iPhone.
            window.keyboardLayoutGuide.followsUndockedKeyboard = true
        }
        if sceneEvent {
            reconciliationGeneration &+= 1
            if notification.name == UIScene.willDeactivateNotification {
                state.apply(.sceneSuspend, geometry: .ambiguous, isPhone: true)
                trace("scene suspended", window: window, frame: nil, guide: nil)
                return
            }
            window.layoutIfNeeded()
            let guide = window.keyboardLayoutGuide.layoutFrame
            let evidence = Self.guideEvidence(guide, in: window.bounds)
            publish(state.apply(.resume, geometry: evidence, isPhone: true), in: webview)
            trace("scene resumed", window: window, frame: nil, guide: guide)
            scheduleReconciliation(in: webview, window: window)
            return
        }
        if notification.name == UIResponder.keyboardDidHideNotification {
            publish(state.apply(.didHide, geometry: .clear, isPhone: isPhone,
                                now: scene.activationState == .foregroundActive ? ProcessInfo.processInfo.systemUptime : nil), in: webview)
            trace("did hide", window: window, frame: nil, guide: traceEnabled ? window.keyboardLayoutGuide.layoutFrame : nil)
            if isPhone { scheduleReconciliation(in: webview, window: window) }
            return
        }
        if notification.name == UIResponder.keyboardWillHideNotification {
            reconciliationGeneration &+= 1
            state.apply(.willHide, geometry: .ambiguous, isPhone: isPhone)
            trace("will hide", window: window, frame: nil, guide: traceEnabled ? window.keyboardLayoutGuide.layoutFrame : nil)
            return
        }
        // A new show/change notification still supersedes prior evidence
        // when its frame is missing or malformed. Do not leave an old
        // dismissal chain running after a potentially renewed keyboard.
        guard let frame = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else {
            if isPhone { finishReconciliation(reconciliationGeneration) }
            return
        }
        let completed = notification.name == UIResponder.keyboardDidChangeFrameNotification ||
            notification.name == UIResponder.keyboardDidShowNotification
        let converted = window.convert(frame, from: screen.coordinateSpace)
        let guide: CGRect? = isPhone && completed && !state.hiding ? window.keyboardLayoutGuide.layoutFrame : nil
        let evidence = Self.geometry(converted, in: window.bounds)
        let guideEvidence = guide.map { Self.guideEvidence($0, in: window.bounds) }
        let event: VisibilityEvent = completed ? .frameDidChange :
            (notification.name == UIResponder.keyboardWillShowNotification ? .willShow : .frameWillChange)
        reconciliationGeneration &+= 1
        let validatedRawClear = isPhone && notification.name == UIResponder.keyboardDidChangeFrameNotification &&
            scene.activationState == .foregroundActive && Self.isValidatedRawDismissalFrame(converted, in: window.bounds)
        let visible = state.apply(event, geometry: evidence, isPhone: isPhone, guide: guideEvidence,
                                  validatedRawClear: validatedRawClear, now: ProcessInfo.processInfo.systemUptime)
        if visible || completed { publish(visible, in: webview) }
        trace("\(event)/\(evidence) validatedRawClear=\(validatedRawClear)", window: window, frame: converted, guide: guide)
        if isPhone && completed { scheduleReconciliation(in: webview, window: window) }
    }

    /// The keyboard guide's no-keyboard frame may be the bottom safe area.
    /// Invalid or intermediate geometry is unknown, not a dismissal sample.
    static func guideEvidence(_ frame: CGRect, in bounds: CGRect) -> GeometryEvidence {
        if isDocked(frame, in: bounds) { return .docked }
        guard [frame.minX, frame.minY, frame.width, frame.height,
               bounds.minX, bounds.minY, bounds.width, bounds.height].allSatisfy({ $0.isFinite }),
              frame.width > 0, frame.height >= 0, bounds.width > 0, bounds.height > 0 else { return .ambiguous }
        // Only substantial overlap in this window at its bottom is valid
        // clear/accessory evidence. Tiny, horizontally stale or off-window
        // guides must not count toward three dismissal confirmations.
        let horizontalCoverage = min(frame.maxX, bounds.maxX) - max(frame.minX, bounds.minX)
        guard horizontalCoverage >= bounds.width * 0.75,
              frame.minY >= bounds.maxY - 80, frame.height <= 80,
              frame.minY <= bounds.maxY,
              abs(frame.maxY - bounds.maxY) <= 2 else { return .ambiguous }
        if frame.height == 0 {
            return frame.minY >= bounds.maxY - 2 ? .clear : .ambiguous
        }
        let overlap = frame.intersection(bounds)
        guard !overlap.isNull, overlap.width > 0, overlap.height > 0,
              overlap.maxY >= bounds.maxY - 2 else { return .ambiguous }
        return .clear
    }

    /// Reconcile only the newest event and original window in the active scene.
    /// Each sample is chained from the preceding actual observation, rather
    /// than enqueued together. A delayed main queue cannot collapse the
    /// evidence interval. systemUptime provides a monotonic elapsed guard.
    private static let minimumSampleSpacing: TimeInterval = 0.30

    static func canSample(after previousUptime: TimeInterval?, at now: TimeInterval) -> Bool {
        guard now.isFinite else { return false }
        guard let previousUptime else { return true }
        return previousUptime.isFinite && now - previousUptime >= minimumSampleSpacing
    }

    /// One budget per notification generation, including geometry rebases
    /// and cadence retries. A stuck/oscillating layout cannot make an
    /// unbounded chain or resurrect a superseded generation.
    struct ReconciliationBudget {
        static let maximumAttempts = 10
        static let maximumDuration: TimeInterval = 4
        let startUptime: TimeInterval
        private(set) var remainingAttempts: Int

        init(startUptime: TimeInterval) {
            self.startUptime = startUptime
            remainingAttempts = Self.maximumAttempts
        }

        func withinDeadline(at now: TimeInterval) -> Bool {
            startUptime.isFinite && now.isFinite && now >= startUptime &&
                now - startUptime <= Self.maximumDuration
        }

        func canSchedule(at now: TimeInterval) -> Bool {
            remainingAttempts > 0 && withinDeadline(at: now)
        }

        mutating func consume(at now: TimeInterval) -> Bool {
            guard canSchedule(at: now) else { return false }
            remainingAttempts -= 1
            return true
        }
    }

    private func scheduleReconciliation(in webview: WKWebView, window: UIWindow) {
        reconciliationGeneration &+= 1
        let budget = ReconciliationBudget(startUptime: ProcessInfo.processInfo.systemUptime)
        reconcileNext(in: webview, window: window, generation: reconciliationGeneration,
                      bounds: window.bounds, remaining: 5, previousUptime: nil, budget: budget)
    }

    private func finishReconciliation(_ generation: UInt64, aborted: Bool = true) {
        if reconciliationGeneration == generation {
            state.reconciliationEnded(aborted: aborted)
            reconciliationGeneration &+= 1
        }
    }

    private func reconcileNext(in webview: WKWebView, window: UIWindow, generation: UInt64,
                               bounds: CGRect, remaining: Int, previousUptime: TimeInterval?,
                               budget: ReconciliationBudget) {
        guard reconciliationGeneration == generation else { return }
        guard remaining > 0 else {
            finishReconciliation(generation, aborted: false)
            return
        }
        guard budget.canSchedule(at: ProcessInfo.processInfo.systemUptime) else {
            finishReconciliation(generation)
            return
        }
        let delay = previousUptime == nil ? 0.15 : Self.minimumSampleSpacing
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self, weak webview, weak window] in
            guard let self, self.reconciliationGeneration == generation else { return }
            guard let webview, let window, webview.window === window,
                  window.windowScene?.activationState == .foregroundActive else {
                self.finishReconciliation(generation)
                return
            }
            var nextBudget = budget
            guard nextBudget.consume(at: ProcessInfo.processInfo.systemUptime) else {
                self.finishReconciliation(generation)
                return
            }
            if window.bounds != bounds {
                self.lastBounds = window.bounds
                self.state.apply(.geometryTransition, geometry: .ambiguous, isPhone: true)
                self.trace("bounds changed during settle", window: window, frame: nil, guide: nil)
                self.reconcileNext(in: webview, window: window, generation: generation,
                                   bounds: window.bounds, remaining: remaining,
                                   previousUptime: previousUptime, budget: nextBudget)
                return
            }
            window.layoutIfNeeded()
            guard self.reconciliationGeneration == generation else { return }
            guard webview.window === window,
                  window.windowScene?.activationState == .foregroundActive else {
                self.finishReconciliation(generation)
                return
            }
            let now = ProcessInfo.processInfo.systemUptime
            guard nextBudget.withinDeadline(at: now) else {
                self.finishReconciliation(generation)
                return
            }
            if window.bounds != bounds {
                self.lastBounds = window.bounds
                self.state.apply(.geometryTransition, geometry: .ambiguous, isPhone: true)
                self.reconcileNext(in: webview, window: window, generation: generation,
                                   bounds: window.bounds, remaining: remaining,
                                   previousUptime: previousUptime, budget: nextBudget)
                return
            }
            guard Self.canSample(after: previousUptime, at: now) else {
                self.reconcileNext(in: webview, window: window, generation: generation,
                                   bounds: bounds, remaining: remaining,
                                   previousUptime: previousUptime, budget: nextBudget)
                return
            }
            let guide = window.keyboardLayoutGuide.layoutFrame
            let evidence = Self.guideEvidence(guide, in: window.bounds)
            self.publish(self.state.apply(.settle, geometry: evidence, isPhone: true,
                                            zeroGuide: guide == .zero, now: now), in: webview)
            self.trace("settle", window: window, frame: nil, guide: guide)
            self.reconcileNext(in: webview, window: window, generation: generation,
                               bounds: bounds, remaining: remaining - 1,
                               previousUptime: now, budget: nextBudget)
        }
    }

    private func trace(_ event: String, window: UIWindow, frame: CGRect?, guide: CGRect?) {
        guard traceEnabled else { return }
        NSLog("XrapaNet keyboard QA: %@ bounds=%@ frame=%@ guide=%@ visible=%@ active=%@ pending=%@ protected=%@ origin=%@",
              event, NSCoder.string(for: window.bounds), frame.map { NSCoder.string(for: $0) } ?? "none",
              guide.map { NSCoder.string(for: $0) } ?? "none", String(state.visible),
              String(state.sceneActive), String(state.pendingDismissal), String(state.transitionProtected),
              state.dismissalOrigin.map { String(describing: $0) } ?? "none")
    }

    private func publish(_ visible: Bool, in webview: WKWebView) {
        // Static UI strings only. Do not query or interpolate any page data.
        let script = visible
            ? "document.documentElement.setAttribute('data-native-ios-keyboard', 'true')"
            : "document.documentElement.removeAttribute('data-native-ios-keyboard')"
        webview.evaluateJavaScript(script) { _, error in
            if error != nil { NSLog("XrapaNet: native keyboard dock UI update unavailable") }
        }
    }
}
