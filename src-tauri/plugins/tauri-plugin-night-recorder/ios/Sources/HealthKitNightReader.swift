import Foundation
import HealthKit
import UIKit

struct HealthKitNightArgs: Decodable {
    let startMs: Double
    let endMs: Double
    let confirmed: Bool
    let includeBreathingDisturbances: Bool?

    func valid(now: Date = Date()) -> Bool {
        confirmed && startMs.isFinite && endMs.isFinite &&
        startMs > 0 && endMs > startMs && endMs - startMs <= 86_400_000 &&
        endMs <= now.timeIntervalSince1970 * 1000 + 300_000
    }
}

// All state lives on the main queue. No persistent store, observer query,
// background delivery, write authorization, upload or clinical inference.
final class HealthKitNightReader {
    private static let limit = 5000
    private lazy var store = HKHealthStore()
    private var active: UUID?
    private var queries: [HKQuery] = []
    private var backgroundObserver: NSObjectProtocol?
    private var queryDeadline: DispatchWorkItem?
    private var reply: (([String: Any?]) -> Void)?
    private var rows: [[String: Any]] = []
    private var failed: [String] = []
    private var truncated = false
    private var outstanding = 0

    static var available: Bool {
        #if targetEnvironment(simulator)
        return false
        #else
        // Optional opt-in build marker. Free/unentitled base QA builds must
        // never instantiate HKHealthStore or request authorization.
        guard Bundle.main.object(forInfoDictionaryKey: "XrapaHealthKitEnabled") as? Bool == true,
              let purpose = Bundle.main.object(forInfoDictionaryKey: "NSHealthShareUsageDescription") as? String,
              !purpose.isEmpty else { return false }
        return HKHealthStore.isHealthDataAvailable()
        #endif
    }

    private static func result(_ state: String, rows: [[String: Any]] = [],
                               failed: [String] = [], truncated: Bool = false) -> [String: Any?] {
        ["state": state, "samples": rows, "failedKinds": failed, "truncated": truncated]
    }

    func read(_ args: HealthKitNightArgs, completion: @escaping ([String: Any?]) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard Self.available else { completion(Self.result("unavailable")); return }
        guard args.valid(), UIApplication.shared.applicationState == .active,
              UIApplication.shared.isProtectedDataAvailable, active == nil else {
            completion(Self.result("error")); return
        }
        let id = UUID()
        active = id; reply = completion; rows = []; failed = []; truncated = false
        backgroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.finish(id, state: "error", discardResults: true) }

        var types: [(String, HKSampleType, HKUnit?)] = []
        func addQuantity(_ kind: String, _ identifier: HKQuantityTypeIdentifier, _ unit: HKUnit) {
            if let type = HKObjectType.quantityType(forIdentifier: identifier) { types.append((kind, type, unit)) }
        }
        let perMinute = HKUnit.count().unitDivided(by: .minute())
        addQuantity("heartRate", .heartRate, perMinute)
        addQuantity("spo2", .oxygenSaturation, .percent())
        addQuantity("respiratoryRate", .respiratoryRate, perMinute)
        if let type = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
            types.append(("sleepStage", type, nil))
        }
        if #available(iOS 18.0, *), args.includeBreathingDisturbances == true {
            addQuantity("breathingDisturbances", .appleSleepingBreathingDisturbances, .count())
        }
        let readTypes = Set<HKObjectType>(types.map { $0.1 })
        guard !readTypes.isEmpty else { finish(id, state: "unavailable"); return }

        // This is called only from a confirmed user action. The callback's
        // success indicates completion, NOT authorization to read each type.
        store.requestAuthorization(toShare: [], read: readTypes) { [weak self] success, _ in
            DispatchQueue.main.async {
                guard let self = self, self.active == id else { return }
                guard success, UIApplication.shared.applicationState == .active,
                      UIApplication.shared.isProtectedDataAvailable else {
                    self.finish(id, state: "error", discardResults: true); return
                }
                self.query(id, args: args, types: types)
            }
        }
    }

    private func query(_ id: UUID, args: HealthKitNightArgs, types: [(String, HKSampleType, HKUnit?)]) {
        outstanding = types.count
        let start = Date(timeIntervalSince1970: args.startMs / 1000)
        let end = Date(timeIntervalSince1970: args.endMs / 1000)
        let timeout = DispatchWorkItem { [weak self] in self?.finish(id, state: "error", discardResults: true) }
        queryDeadline = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: timeout)

        for (kind, type, unit) in types {
            // Sleep categories may span the selected boundary and are clipped.
            // Never prorate quantities (in particular Apple's nightly disturbances).
            let predicate = HKQuery.predicateForSamples(withStart: start, end: end,
                options: kind == "sleepStage" ? [] : [.strictStartDate, .strictEndDate])
            let query = HKSampleQuery(sampleType: type, predicate: predicate, limit: Self.limit + 1,
                sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
            ) { [weak self] _, samples, error in
                DispatchQueue.main.async {
                    guard let self = self, self.active == id else { return }
                    guard UIApplication.shared.applicationState == .active else {
                        self.finish(id, state: "error", discardResults: true); return
                    }
                    if let error = error as NSError? {
                        // HealthKit deliberately makes no-data and denied read
                        // indistinguishable. Do not infer permission state.
                        if error.domain != HKErrorDomain || error.code != HKError.Code.errorNoData.rawValue {
                            self.failed.append(kind)
                        }
                    } else {
                        let returned = samples ?? []
                        if returned.count > Self.limit { self.truncated = true }
                        for sample in returned.prefix(Self.limit) {
                            if let row = Self.normalize(sample, kind: kind, unit: unit, args: args) {
                                self.rows.append(row)
                            } else if !self.failed.contains(kind) {
                                self.failed.append(kind)
                            }
                        }
                    }
                    self.outstanding -= 1
                    if self.outstanding == 0 { self.resolveCompleted(id) }
                }
            }
            queries.append(query)
            store.execute(query)
        }
    }

    private static func normalize(_ sample: HKSample, kind: String, unit: HKUnit?, args: HealthKitNightArgs) -> [String: Any]? {
        let observedStart = sample.startDate.timeIntervalSince1970 * 1000
        let observedEnd = sample.endDate.timeIntervalSince1970 * 1000
        guard observedStart.isFinite, observedEnd.isFinite, observedStart <= observedEnd else { return nil }
        let start = kind == "sleepStage" ? max(args.startMs, observedStart) : observedStart
        let end = kind == "sleepStage" ? min(args.endMs, observedEnd) : observedEnd
        guard start >= args.startMs, end <= args.endMs, start <= end else { return nil }
        let value: Any
        if kind == "sleepStage", let category = sample as? HKCategorySample {
            if category.value == HKCategoryValueSleepAnalysis.inBed.rawValue { value = "inBed" }
            else if category.value == HKCategoryValueSleepAnalysis.awake.rawValue { value = "awake" }
            else if category.value == HKCategoryValueSleepAnalysis.asleep.rawValue { value = "asleep" }
            else if #available(iOS 16.0, *) {
                switch category.value {
                case HKCategoryValueSleepAnalysis.asleepCore.rawValue: value = "core"
                case HKCategoryValueSleepAnalysis.asleepDeep.rawValue: value = "deep"
                case HKCategoryValueSleepAnalysis.asleepREM.rawValue: value = "rem"
                default: return nil
                }
            } else { return nil }
        } else if let quantity = sample as? HKQuantitySample, let unit = unit,
                  quantity.quantity.is(compatibleWith: unit) {
            let amount = quantity.quantity.doubleValue(for: unit) * (kind == "spo2" ? 100 : 1)
            guard amount.isFinite else { return nil }
            switch kind {
            case "heartRate": guard amount > 0 && amount <= 300 else { return nil }
            case "spo2": guard amount >= 0 && amount <= 100 else { return nil }
            case "respiratoryRate": guard amount > 0 && amount <= 120 else { return nil }
            case "breathingDisturbances": guard amount >= 0 && amount <= 1_000_000 else { return nil }
            default: return nil
            }
            value = amount
        } else { return nil }

        // Only coarse provenance; never device name, UUID, source bundle ID,
        // metadata or HealthKit object identifiers.
        let product = sample.sourceRevision.productType
        let origin = product.map { $0.hasPrefix("Watch") ? "watch" : "other" } ?? "unknown"
        var row: [String: Any] = [
            "kind": kind, "startMs": start, "endMs": end, "value": value,
            "source": "apple-health", "origin": origin
        ]
        if start != observedStart || end != observedEnd { row["clipped"] = true }
        return row
    }

    private func resolveCompleted(_ id: UUID) {
        let state = rows.isEmpty
            ? (failed.isEmpty ? "empty_or_denied" : "error")
            : (failed.isEmpty && !truncated ? "available" : "partial")
        finish(id, state: state)
    }

    private func finish(_ id: UUID, state: String, discardResults: Bool = false) {
        guard active == id else { return }
        active = nil
        queryDeadline?.cancel(); queryDeadline = nil
        if let observer = backgroundObserver { NotificationCenter.default.removeObserver(observer) }
        backgroundObserver = nil
        queries.forEach { store.stop($0) }; queries.removeAll()
        let completion = reply; reply = nil
        let result = Self.result(state, rows: discardResults ? [] : rows,
                                 failed: discardResults ? [] : failed, truncated: !discardResults && truncated)
        rows.removeAll(); failed.removeAll(); outstanding = 0; truncated = false
        completion?(result)
    }
}
