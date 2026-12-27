import Foundation
import XCTest
@testable import tauri_plugin_night_recorder

final class NativeWakeSchedulerTests: XCTestCase {
    private let id = "f28c7770-9c36-4af0-9fa0-560095a3ca15"
    private func request(time: String = "07:30", days: [Int] = [1, 3, 0], confirmed: Bool = true, id: String? = nil) -> NativeWakeRequest {
        NativeWakeRequest(id: id ?? self.id, time: time, repeatDays: days, confirmed: confirmed)
    }

    func testInvalidRequestsFailClosed() throws {
        XCTAssertThrowsError(try request(confirmed: false).plan())
        for time in ["24:00", "07:60", "7:30", "07:3", "07:30\n", "garbage"] {
            XCTAssertThrowsError(try request(time: time).plan())
        }
        for days in [[], [0,0], [7], [-1], [0,1,2,3,4,5,6,6]] {
            XCTAssertThrowsError(try request(days: days).plan())
        }
        XCTAssertThrowsError(try request(id: "../other").plan())
        XCTAssertThrowsError(try request(id: "00000000-0000-0000-0000-000000000000").plan())
    }

    func testStableWeeklyIdentityAndWeekdays() throws {
        let plan = try request().plan()
        XCTAssertEqual(plan.days, [0,1,3])
        XCTAssertEqual(plan.reminders.map(\.calendarWeekday), [1,2,4])
        XCTAssertEqual(plan.reminders.map(\.identifier), ["xrapa.wake.\(id).d0", "xrapa.wake.\(id).d1", "xrapa.wake.\(id).d3"])
        XCTAssertEqual(plan, try request(days: [3,0,1], id: id.uppercased()).plan())
        XCTAssertEqual(plan.allReminderIdentifiers.count, 7)
        XCTAssertEqual(plan.reminders.map(\.hour), [7,7,7])
        XCTAssertEqual(plan.reminders.map(\.minute), [30,30,30])
        XCTAssertTrue(Set(plan.allReminderIdentifiers).isDisjoint(with: try request(id: "f28c7770-9c36-4af0-9fa0-560095a3ca16").plan().allReminderIdentifiers))
    }

    func testConflictAndIdempotence() throws {
        let a = try request().plan()
        XCTAssertEqual(a.existingReminderState([]), .idle)
        XCTAssertEqual(a.existingReminderState(a.reminders.reversed()), .reminderScheduled)
        XCTAssertEqual(a.existingReminderState([a.reminders[0]]), .conflict)
        XCTAssertEqual(a.existingReminderState(a.reminders + [a.reminders[0]]), .conflict)
        XCTAssertEqual(a.existingReminderState(try request(time: "08:10").plan().reminders), .conflict)
        XCTAssertEqual(a.existingReminderState(try request(days: [0,1,2]).plan().reminders), .conflict)
    }

    func testCapabilityDoesNotDowngradeAlarmKitOrEnableSimulator() {
        XCTAssertEqual(NativeWakePolicy.mode(majorVersion: 26, alarmKitEnabled: true, reminderEnabled: true, simulator: false), .alarmKit)
        XCTAssertEqual(NativeWakePolicy.mode(majorVersion: 26, alarmKitEnabled: false, reminderEnabled: true, simulator: false), .unavailable)
        XCTAssertEqual(NativeWakePolicy.mode(majorVersion: 25, alarmKitEnabled: true, reminderEnabled: true, simulator: false), .legacyReminder)
        XCTAssertEqual(NativeWakePolicy.mode(majorVersion: 15, alarmKitEnabled: false, reminderEnabled: false, simulator: false), .unavailable)
        XCTAssertEqual(NativeWakePolicy.mode(majorVersion: 14, alarmKitEnabled: true, reminderEnabled: true, simulator: false), .unavailable)
        XCTAssertEqual(NativeWakePolicy.mode(majorVersion: 26, alarmKitEnabled: true, reminderEnabled: true, simulator: true), .unavailable)
    }

    func testPermissionRequiresExplicitForegroundAndNoAutomaticPrompt() {
        for auth: NativeWakeAuthorization in [.notDetermined, .denied, .authorized, .insufficient, .unavailable] {
            XCTAssertEqual(NativeWakePolicy.canSchedule(confirmed: true, foreground: true, authorization: auth), auth == .authorized)
            XCTAssertEqual(NativeWakePolicy.canRequestPermission(confirmed: true, foreground: true, authorization: auth), auth == .notDetermined)
            XCTAssertFalse(NativeWakePolicy.canSchedule(confirmed: false, foreground: true, authorization: auth))
            XCTAssertFalse(NativeWakePolicy.canSchedule(confirmed: true, foreground: false, authorization: auth))
            XCTAssertFalse(NativeWakePolicy.canRequestPermission(confirmed: false, foreground: true, authorization: auth))
            XCTAssertFalse(NativeWakePolicy.canRequestPermission(confirmed: true, foreground: false, authorization: auth))
        }
    }

    func testLegacyReminderCannotBeAdvertisedAsNativeAlarm() {
        XCTAssertFalse(NativeWakeStatus(mode: .legacyReminder, authorization: .authorized, state: .reminderScheduled, pendingCount: 7).isNativeAlarmScheduled)
        XCTAssertTrue(NativeWakeStatus(mode: .alarmKit, authorization: .authorized, state: .scheduled, pendingCount: 1).isNativeAlarmScheduled)
        XCTAssertFalse(NativeWakeStatus(mode: .alarmKit, authorization: .denied, state: .permissionRequired, pendingCount: nil).isNativeAlarmScheduled)
    }

    func testBridgeStatusRequiresCompleteTripletOrEmpty() throws {
        let keys: Set<String> = ["id", "time", "repeatDays"]
        let empty = try NativeWakePolicy.decodeBridge("{}", NativeWakeStatusRequest.self, keys: keys)
        XCTAssertNil(try empty.plan())
        let complete = try NativeWakePolicy.decodeBridge("{\"id\":\"\(id)\",\"time\":\"07:30\",\"repeatDays\":[1,3,0]}", NativeWakeStatusRequest.self, keys: keys)
        XCTAssertEqual(try complete.plan(), try request().plan())
        for invalid in ["{\"id\":\"\(id)\"}", "{\"confirmed\":true}", "{\"id\":null}", "[]", "null", String(repeating: " ", count: 4097)+"{}"] {
            XCTAssertThrowsError(try NativeWakePolicy.decodeBridge(invalid, NativeWakeStatusRequest.self, keys: keys).plan())
        }
    }

    func testBridgeCancelUsesIDOnlyAndExplicitConfirmation() throws {
        let keys: Set<String> = ["id", "confirmed"]
        let valid = try NativeWakePolicy.decodeBridge("{\"id\":\"\(id)\",\"confirmed\":true}", NativeWakeCancelRequest.self, keys: keys)
        XCTAssertEqual(try valid.validatedID(), try request().plan().id)
        for invalid in ["{\"id\":\"\(id)\",\"confirmed\":false}", "{\"id\":\"\(id)\"}", "{\"id\":\"\(id)\",\"confirmed\":1}", "{\"id\":\"\(id)\",\"confirmed\":true,\"time\":\"07:30\"}"] {
            XCTAssertThrowsError(try NativeWakePolicy.decodeBridge(invalid, NativeWakeCancelRequest.self, keys: keys).validatedID())
        }
        XCTAssertThrowsError(try NativeWakePolicy.decodeBridge("{\"confirmed\":true}", NativeWakeListRequest.self, keys: []))
    }

    func testReminderEnumerationOnlyRecognizesOwnCanonicalIDs() throws {
        let plan = try request().plan()
        for identifier in plan.allReminderIdentifiers { XCTAssertEqual(NativeWakePlan.reminderID(identifier), plan.id) }
        for identifier in ["other.\(id).d0", "xrapa.wake.\(id).d9", "xrapa.wake.\(id).d01", "xrapa.wake.\(id.uppercased()).d0", "xrapa.wake.\(id).d0.extra"] {
            XCTAssertNil(NativeWakePlan.reminderID(identifier))
        }
        XCTAssertEqual(NativeWakePlan.reminderEntry(id: plan.id, reminders: plan.reminders.reversed()), plan.entry(state: .reminderScheduled))
        XCTAssertEqual(NativeWakePlan.reminderEntry(id: plan.id, reminders: plan.reminders + [plan.reminders[0]]), .conflict(plan.id))
        let mismatched = NativeWakePlan.Reminder(identifier: plan.reminders[0].identifier, calendarWeekday: 7, hour: 7, minute: 30)
        XCTAssertEqual(NativeWakePlan.reminderEntry(id: plan.id, reminders: [mismatched]), .conflict(plan.id))
    }

    func testEncodedListLooksLikeStableIPCContract() throws {
        let plan = try request().plan()
        let response = NativeWakeListResult(mode: .legacyReminder, authorization: .authorized, state: .reminderScheduled, pendingCount: 3,
            alarms: [plan.entry(state: .reminderScheduled)])
        let encoded = try JSONEncoder().encode(response)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertEqual(object["mode"] as? String, "legacyReminder")
        XCTAssertEqual(object["authorization"] as? String, "authorized")
        XCTAssertEqual(object["pendingCount"] as? Int, 3)
        let alarms = try XCTUnwrap(object["alarms"] as? [[String: Any]])
        XCTAssertEqual(alarms.first?["id"] as? String, id)
        XCTAssertEqual(alarms.first?["time"] as? String, "07:30")
        XCTAssertEqual(alarms.first?["repeatDays"] as? [Int], [0,1,3])
    }

}
