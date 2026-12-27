import Foundation

// Pure validated contract for the optional bridge. JavaScript weekday numbering
// (Sunday = 0) is explicit and independent of locale's firstWeekday.
struct NativeWakeRequest: Decodable {
    let id: String
    let time: String
    let repeatDays: [Int]
    let confirmed: Bool

    func plan() throws -> NativeWakePlan {
        guard confirmed else { throw NativeWakeError.confirmationRequired }
        let uuid = try NativeWakePolicy.validatedID(id)
        guard time.range(of: #"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"#, options: .regularExpression) != nil,
              repeatDays.count >= 1, repeatDays.count <= 7,
              repeatDays.allSatisfy({ (0...6).contains($0) }),
              Set(repeatDays).count == repeatDays.count else { throw NativeWakeError.invalidConfiguration }
        let fields = time.split(separator: ":")
        guard fields.count == 2, let hour = Int(fields[0]), let minute = Int(fields[1]) else {
            throw NativeWakeError.invalidConfiguration
        }
        return NativeWakePlan(id: uuid, hour: hour, minute: minute, days: repeatDays.sorted())
    }
}

enum NativeWakeError: String, Error, Equatable {
    case confirmationRequired, invalidConfiguration, unavailable, busy, foregroundRequired
}

// Read-only status can inspect capability alone or one complete configuration.
struct NativeWakeStatusRequest: Decodable {
    let id: String?
    let time: String?
    let repeatDays: [Int]?

    func plan() throws -> NativeWakePlan? {
        if id == nil, time == nil, repeatDays == nil { return nil }
        guard let id = id, let time = time, let days = repeatDays else { throw NativeWakeError.invalidConfiguration }
        return try NativeWakeRequest(id: id, time: time, repeatDays: days, confirmed: true).plan()
    }
}

struct NativeWakeConfirmation: Decodable { let confirmed: Bool }
struct NativeWakeCancelRequest: Decodable {
    let id: String
    let confirmed: Bool
    func validatedID() throws -> UUID {
        guard confirmed else { throw NativeWakeError.confirmationRequired }
        return try NativeWakePolicy.validatedID(id)
    }
}
struct NativeWakeListRequest: Decodable {}

struct NativeWakeAlarmEntry: Codable, Equatable {
    let id: String
    let time: String?
    let repeatDays: [Int]?
    let state: NativeWakeState

    static func conflict(_ id: UUID) -> Self {
        .init(id: id.uuidString.lowercased(), time: nil, repeatDays: nil, state: .conflict)
    }
}

struct NativeWakeListResult: Codable {
    let mode: NativeWakeMode
    let authorization: NativeWakeAuthorization
    let state: NativeWakeState
    let pendingCount: Int?
    let alarms: [NativeWakeAlarmEntry]
}

enum NativeWakeMode: String, Codable {
    case alarmKit, legacyReminder, unavailable
}

enum NativeWakeAuthorization: String, Codable {
    case notDetermined, authorized, denied, insufficient, unavailable
}

enum NativeWakeState: String, Codable {
    case idle, scheduled, reminderScheduled, conflict, failed, permissionRequired, cancelled, unavailable
}

struct NativeWakeStatus: Codable {
    let mode: NativeWakeMode
    let authorization: NativeWakeAuthorization
    let state: NativeWakeState
    let pendingCount: Int?

    // Legacy notifications are never represented as a native alarm.
    var isNativeAlarmScheduled: Bool { mode == .alarmKit && state == .scheduled }
}

struct NativeWakePlan: Equatable {
    let id: UUID
    let hour: Int
    let minute: Int
    let days: [Int]

    struct Reminder: Equatable {
        let identifier: String
        let calendarWeekday: Int
        let hour: Int
        let minute: Int
    }

    var reminderPrefix: String { "xrapa.wake." + id.uuidString.lowercased() + ".d" }
    var allReminderIdentifiers: [String] { Self.reminderIdentifiers(id) }
    static func reminderIdentifiers(_ id: UUID) -> [String] {
        (0...6).map { "xrapa.wake." + id.uuidString.lowercased() + ".d" + String($0) }
    }
    static func reminderID(_ identifier: String) -> UUID? {
        let fields = identifier.split(separator: ".", omittingEmptySubsequences: false)
        guard fields.count == 4, fields[0] == "xrapa", fields[1] == "wake",
              let uuid = try? NativeWakePolicy.validatedID(String(fields[2])),
              reminderIdentifiers(uuid).contains(identifier) else { return nil }
        return uuid
    }
    func entry(state: NativeWakeState) -> NativeWakeAlarmEntry {
        .init(id: id.uuidString.lowercased(), time: String(format: "%02d:%02d", hour, minute), repeatDays: days, state: state)
    }
    static func reminderEntry(id: UUID, reminders: [Reminder]) -> NativeWakeAlarmEntry {
        guard let first = reminders.first, (0...23).contains(first.hour), (0...59).contains(first.minute) else { return .conflict(id) }
        let days = reminders.map { $0.calendarWeekday - 1 }.sorted()
        guard days.allSatisfy({ (0...6).contains($0) }), Set(days).count == days.count else { return .conflict(id) }
        let plan = Self(id: id, hour: first.hour, minute: first.minute, days: days)
        return plan.existingReminderState(reminders) == .reminderScheduled ? plan.entry(state: .reminderScheduled) : .conflict(id)
    }
    var reminders: [Reminder] {
        days.map { Reminder(identifier: reminderPrefix + String($0), calendarWeekday: $0 + 1, hour: hour, minute: minute) }
    }

    // Match all known identifiers exactly; partial or changed schedule is a
    // conflict, never silently replaced or reported as scheduled.
    func existingReminderState(_ existing: [Reminder]) -> NativeWakeState {
        if existing.isEmpty { return .idle }
        return existing.count == reminders.count && Set(existing.map(\.identifier)) == Set(reminders.map(\.identifier)) && reminders.allSatisfy(existing.contains)
            ? .reminderScheduled : .conflict
    }
}

struct NativeWakePolicy {
    static func decodeBridge<T: Decodable>(_ raw: String, _ type: T.Type, keys: Set<String>) throws -> T {
        guard let data = raw.data(using: .utf8), data.count <= 4096,
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              Set(object.keys).isSubset(of: keys),
              !object.values.contains(where: { $0 is NSNull }) else { throw NativeWakeError.invalidConfiguration }
        return try JSONDecoder().decode(type, from: data)
    }

    static func validatedID(_ id: String) throws -> UUID {
        guard let uuid = UUID(uuidString: id), uuid.uuidString.lowercased() == id.lowercased(),
              id.count == 36, uuid.uuidString != "00000000-0000-0000-0000-000000000000" else {
            throw NativeWakeError.invalidConfiguration
        }
        return uuid
    }

    static func mode(majorVersion: Int, alarmKitEnabled: Bool, reminderEnabled: Bool, simulator: Bool) -> NativeWakeMode {
        if simulator { return .unavailable }
        if majorVersion >= 26 { return alarmKitEnabled ? .alarmKit : .unavailable }
        if majorVersion >= 15 && reminderEnabled { return .legacyReminder }
        return .unavailable
    }

    static func canSchedule(confirmed: Bool, foreground: Bool, authorization: NativeWakeAuthorization) -> Bool {
        confirmed && foreground && authorization == .authorized
    }

    static func canRequestPermission(confirmed: Bool, foreground: Bool, authorization: NativeWakeAuthorization) -> Bool {
        confirmed && foreground && authorization == .notDetermined
    }
}

#if os(iOS) && !targetEnvironment(macCatalyst)
import UIKit
import UserNotifications
#if canImport(AlarmKit)
import AlarmKit
import SwiftUI
#endif

// Optional module: feature markers are absent from ordinary builds. It never
// schedules on init or app launch.
@MainActor
final class IOSWakeScheduler {
    private var busy = false

    private var mode: NativeWakeMode {
        #if targetEnvironment(simulator)
        return .unavailable
        #else
        let bundle = Bundle.main
        let alarmEnabled: Bool
        #if canImport(AlarmKit)
        alarmEnabled = bundle.object(forInfoDictionaryKey: "XrapaAlarmKitEnabled") as? Bool == true &&
            (bundle.object(forInfoDictionaryKey: "NSAlarmKitUsageDescription") as? String)?.isEmpty == false
        #else
        alarmEnabled = false
        #endif
        return NativeWakePolicy.mode(majorVersion: ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
            alarmKitEnabled: alarmEnabled,
            reminderEnabled: bundle.object(forInfoDictionaryKey: "XrapaLegacyWakeReminderEnabled") as? Bool == true,
            simulator: false)
        #endif
    }

    private var foreground: Bool { UIApplication.shared.applicationState == .active }

    private func authorization(_ mode: NativeWakeMode) async -> NativeWakeAuthorization {
        #if canImport(AlarmKit)
        if mode == .alarmKit, #available(iOS 26.0, *) {
            switch AlarmManager.shared.authorizationState {
            case .authorized: return .authorized
            case .denied: return .denied
            case .notDetermined: return .notDetermined
            @unknown default: return .unavailable
            }
        }
        #endif
        if mode == .legacyReminder {
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            switch settings.authorizationStatus {
            case .authorized:
                return settings.alertSetting == .enabled && settings.soundSetting == .enabled ? .authorized : .insufficient
            case .notDetermined: return .notDetermined
            case .denied: return .denied
            case .provisional, .ephemeral: return .insufficient
            @unknown default: return .unavailable
            }
        }
        return .unavailable
    }

    private func report(_ mode: NativeWakeMode, _ auth: NativeWakeAuthorization, _ state: NativeWakeState, count: Int? = nil) -> NativeWakeStatus {
        NativeWakeStatus(mode: mode, authorization: auth, state: state, pendingCount: count)
    }

    // Status action does not request permissions or mutate system schedules.
    func status(_ plan: NativeWakePlan? = nil) async -> NativeWakeStatus {
        let selected = mode
        guard !busy else { return report(selected, .unavailable, .failed) }
        busy = true
        defer { busy = false }
        let auth = await authorization(selected)
        guard selected != .unavailable else { return report(selected, auth, .unavailable) }
        guard auth == .authorized else { return report(selected, auth, .permissionRequired) }
        guard let plan = plan else { return report(selected, auth, .idle) }
        do {
            #if canImport(AlarmKit)
            if selected == .alarmKit, #available(iOS 26.0, *) {
                return try alarmStatus(plan, auth)
            }
            #endif
            let existing = await existingReminders(plan)
            return report(selected, auth, plan.existingReminderState(existing), count: existing.count)
        } catch { return report(selected, auth, .failed) }
    }

    // Permission prompt is a separate, deliberately confirmed foreground action.
    func requestPermission(confirmed: Bool) async throws -> NativeWakeStatus {
        guard confirmed else { throw NativeWakeError.confirmationRequired }
        guard foreground else { throw NativeWakeError.foregroundRequired }
        guard !busy else { throw NativeWakeError.busy }
        busy = true
        defer { busy = false }
        let selected = mode
        let auth = await authorization(selected)
        guard NativeWakePolicy.canRequestPermission(confirmed: confirmed, foreground: foreground, authorization: auth) else {
            return report(selected, auth, selected == .unavailable ? .unavailable : auth == .authorized ? .idle : .permissionRequired)
        }
        #if canImport(AlarmKit)
        if selected == .alarmKit, #available(iOS 26.0, *) {
            _ = try await AlarmManager.shared.requestAuthorization()
        }
        #endif
        if selected == .legacyReminder {
            _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
        }
        let final = await authorization(selected)
        return report(selected, final, final == .authorized ? .idle : .permissionRequired)
    }

    // Only one user-approved schedule, never a heuristic wake window or automatic reschedule.
    func schedule(_ request: NativeWakeRequest) async throws -> NativeWakeStatus {
        let plan = try request.plan()
        guard foreground else { throw NativeWakeError.foregroundRequired }
        guard !busy else { throw NativeWakeError.busy }
        busy = true
        defer { busy = false }
        let selected = mode
        let auth = await authorization(selected)
        guard NativeWakePolicy.canSchedule(confirmed: request.confirmed, foreground: foreground, authorization: auth) else {
            return report(selected, auth, selected == .unavailable ? .unavailable : .permissionRequired)
        }
        #if canImport(AlarmKit)
        if selected == .alarmKit, #available(iOS 26.0, *) {
            return try await scheduleAlarm(plan)
        }
        #endif
        guard selected == .legacyReminder else { return report(selected, auth, .unavailable) }
        return try await scheduleReminders(plan)
    }

    func cancel(_ request: NativeWakeCancelRequest) async throws -> NativeWakeStatus {
        let id = try request.validatedID()
        guard foreground else { throw NativeWakeError.foregroundRequired }
        guard !busy else { throw NativeWakeError.busy }
        busy = true
        defer { busy = false }
        let selected = mode
        let auth = await authorization(selected)
        guard foreground else { throw NativeWakeError.foregroundRequired }
        #if canImport(AlarmKit)
        if selected == .alarmKit, #available(iOS 26.0, *) {
            let manager = AlarmManager.shared
            if try manager.alarms.contains(where: { $0.id == id }) { try manager.cancel(id: id) }
            let remains = try manager.alarms.filter { $0.id == id }.count
            return report(selected, auth, remains == 0 ? .cancelled : .failed, count: remains)
        }
        #endif
        guard selected == .legacyReminder else { return report(selected, auth, .unavailable) }
        let center = UNUserNotificationCenter.current()
        let identifiers = NativeWakePlan.reminderIdentifiers(id)
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
        let remains = await center.pendingNotificationRequests().filter { identifiers.contains($0.identifier) }.count
        return report(selected, auth, remains == 0 ? .cancelled : .failed, count: remains)
    }

    private func existingReminders(_ plan: NativeWakePlan) async -> [NativeWakePlan.Reminder] {
        let requests = await UNUserNotificationCenter.current().pendingNotificationRequests()
        return requests.filter { plan.allReminderIdentifiers.contains($0.identifier) }.map(Self.reminder)
    }

    private static func reminder(_ request: UNNotificationRequest) -> NativeWakePlan.Reminder {
        if let trigger = request.trigger as? UNCalendarNotificationTrigger, trigger.repeats {
            return .init(identifier: request.identifier, calendarWeekday: trigger.dateComponents.weekday ?? -1,
                hour: trigger.dateComponents.hour ?? -1, minute: trigger.dateComponents.minute ?? -1)
        }
        return .init(identifier: request.identifier, calendarWeekday: -1, hour: -1, minute: -1)
    }

    func list() async -> NativeWakeListResult {
        let selected = mode
        guard !busy else { return .init(mode: selected, authorization: .unavailable, state: .failed, pendingCount: nil, alarms: []) }
        busy = true
        defer { busy = false }
        let auth = await authorization(selected)
        func result(_ state: NativeWakeState, _ alarms: [NativeWakeAlarmEntry], count: Int?) -> NativeWakeListResult {
            .init(mode: selected, authorization: auth, state: state, pendingCount: count, alarms: alarms.sorted { $0.id < $1.id })
        }
        guard selected != .unavailable else { return result(.unavailable, [], count: nil) }
        guard auth == .authorized else { return result(.permissionRequired, [], count: nil) }
        // The serialized read cannot see a transient partial registration from this scheduler.
        do {
            #if canImport(AlarmKit)
            if selected == .alarmKit, #available(iOS 26.0, *) {
                let alarms = try AlarmManager.shared.alarms
                let entries = alarms.map(Self.alarmEntry)
                return result(entries.contains { $0.state == .conflict } ? .conflict : entries.isEmpty ? .idle : .scheduled, entries, count: alarms.count)
            }
            #endif
            let requests = await UNUserNotificationCenter.current().pendingNotificationRequests()
            var groups: [UUID: [NativeWakePlan.Reminder]] = [:]
            for request in requests {
                guard let id = NativeWakePlan.reminderID(request.identifier) else { continue }
                groups[id, default: []].append(Self.reminder(request))
            }
            let entries = groups.map { NativeWakePlan.reminderEntry(id: $0.key, reminders: $0.value) }
            return result(entries.contains { $0.state == .conflict } ? .conflict : entries.isEmpty ? .idle : .reminderScheduled,
                entries, count: groups.values.reduce(0) { $0 + $1.count })
        } catch { return result(.failed, [], count: nil) }

    }

    private func scheduleReminders(_ plan: NativeWakePlan) async throws -> NativeWakeStatus {
        let selected = NativeWakeMode.legacyReminder
        let center = UNUserNotificationCenter.current()
        let existing = await existingReminders(plan)
        let state = plan.existingReminderState(existing)
        if state != .idle { return report(selected, .authorized, state, count: existing.count) }
        var created: [String] = []
        do {
            for reminder in plan.reminders {
                let auth = await authorization(selected)
                guard foreground, auth == .authorized else { throw NativeWakeError.foregroundRequired }
                let content = UNMutableNotificationContent()
                content.title = "ХрапаНет: время пробуждения"
                content.body = "Напоминание, не гарантированный будильник."
                content.sound = .default
                var date = DateComponents()
                date.weekday = reminder.calendarWeekday
                date.hour = reminder.hour; date.minute = reminder.minute
                let trigger = UNCalendarNotificationTrigger(dateMatching: date, repeats: true)
                guard trigger.nextTriggerDate() != nil else { throw NativeWakeError.invalidConfiguration }
                try await center.add(UNNotificationRequest(identifier: reminder.identifier, content: content, trigger: trigger))
                created.append(reminder.identifier)
            }
            let actual = await existingReminders(plan)
            let auth = await authorization(selected)
            guard foreground, auth == .authorized, plan.existingReminderState(actual) == .reminderScheduled else {
                throw NativeWakeError.unavailable
            }
            return report(selected, auth, .reminderScheduled, count: actual.count)
        } catch {
            // Roll back only entries created in this attempt; never erase unrelated reminders.
            center.removePendingNotificationRequests(withIdentifiers: created)
            throw error
        }
    }

    #if canImport(AlarmKit)
    @available(iOS 26.0, *)
    private struct WakeMetadata: AlarmMetadata {}

    @available(iOS 26.0, *)
    private func systemSchedule(_ plan: NativeWakePlan) -> Alarm.Schedule {
        let weekday: [Locale.Weekday] = [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday]
        return .relative(.init(time: .init(hour: plan.hour, minute: plan.minute), repeats: .weekly(plan.days.map { weekday[$0] })))
    }

    @available(iOS 26.0, *)
    private static func alarmEntry(_ alarm: Alarm) -> NativeWakeAlarmEntry {
        let weekdays: [Locale.Weekday] = [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday]
        guard case let .relative(actual)? = alarm.schedule, case let .weekly(days) = actual.repeats,
              !days.isEmpty, days.count <= 7, Set(days).count == days.count,
              (0...23).contains(actual.time.hour), (0...59).contains(actual.time.minute) else { return .conflict(alarm.id) }
        let mapped = days.compactMap { weekdays.firstIndex(of: $0) }.sorted()
        guard mapped.count == days.count else { return .conflict(alarm.id) }
        return NativeWakePlan(id: alarm.id, hour: actual.time.hour, minute: actual.time.minute, days: mapped).entry(state: .scheduled)
    }

    @available(iOS 26.0, *)
    private func alarmStatus(_ plan: NativeWakePlan, _ auth: NativeWakeAuthorization) throws -> NativeWakeStatus {
        let alarms = try AlarmManager.shared.alarms.filter { $0.id == plan.id }
        guard !alarms.isEmpty else { return report(.alarmKit, auth, .idle, count: 0) }
        // Weekly order from the OS may differ; compare set and time rather than raw array order.
        guard alarms.count == 1, case let .relative(actual)? = alarms[0].schedule,
              case let .relative(expected) = systemSchedule(plan),
              case let .weekly(actualDays) = actual.repeats, case let .weekly(expectedDays) = expected.repeats,
              actual.time == expected.time, Set(actualDays) == Set(expectedDays) else {
            return report(.alarmKit, auth, .conflict, count: alarms.count)
        }
        return report(.alarmKit, auth, .scheduled, count: 1)
    }

    @available(iOS 26.0, *)
    private func scheduleAlarm(_ plan: NativeWakePlan) async throws -> NativeWakeStatus {
        let manager = AlarmManager.shared
        let previous = try alarmStatus(plan, .authorized)
        if previous.state != .idle { return previous }
        guard foreground, manager.authorizationState == .authorized else { throw NativeWakeError.foregroundRequired }
        let alert: AlarmPresentation.Alert
        if #available(iOS 26.1, *) {
            alert = .init(title: "ХрапаНет: пробуждение")
        } else {
            alert = .init(title: "ХрапаНет: пробуждение", stopButton: .init(text: "Остановить", textColor: .white, systemImageName: "stop.circle"))
        }
        let attributes = AlarmAttributes<WakeMetadata>(presentation: .init(alert: alert), metadata: WakeMetadata(), tintColor: .indigo)
        let configuration = AlarmManager.AlarmConfiguration<WakeMetadata>.alarm(schedule: systemSchedule(plan), attributes: attributes)
        let scheduled = try await manager.schedule(id: plan.id, configuration: configuration)
        guard scheduled.id == plan.id else { throw NativeWakeError.unavailable }
        let final = await authorization(.alarmKit)
        guard final == .authorized else { return report(.alarmKit, final, .permissionRequired) }
        return try alarmStatus(plan, final)
    }
    #endif
}
#endif
