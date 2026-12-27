import XCTest
@testable import tauri_plugin_night_recorder

final class NightRecorderTests: XCTestCase {
    func testCanonicalWavAndPartialDuration() throws {
        let payload = Data([0, 0, 255, 127, 0, 128, 255, 255])
        let wav = try NightWav.encode(payload)
        XCTAssertEqual(wav.count, 52)
        XCTAssertEqual(wav.prefix(44), Data([
            82,73,70,70,44,0,0,0,87,65,86,69,102,109,116,32,
            16,0,0,0,1,0,1,0,128,62,0,0,0,125,0,0,2,0,16,0,100,97,116,97,8,0,0,0
        ]))
        XCTAssertEqual(wav.suffix(8), payload)
        XCTAssertEqual(try NightWav.frameCount(wav), 4)
        XCTAssertEqual(NightWav.milliseconds(16_000), 1_000)
        var corrupt = wav; corrupt[22] = 2
        XCTAssertThrowsError(try NightWav.frameCount(corrupt))
        XCTAssertThrowsError(try NightWav.encode(Data([0])))
        XCTAssertThrowsError(try NightWav.encode(Data()))
        XCTAssertThrowsError(try NightWav.frameCount(Data()))
    }

    func testRecoverCommittedPrefixAndKeepFinalPartial() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let id = UUID().uuidString.lowercased()
        let store = try NightStore(root: root)
        try store.create(id)
        XCTAssertThrowsError(try store.create(UUID().uuidString.lowercased()))
        try store.commit(id, index: 0, pcm: Data(repeating: 0, count: NightWav.payloadLimit))
        try store.commit(id, index: 1, pcm: Data(repeating: 0, count: 32_000))
        let interrupted = try store.recover(id)
        XCTAssertEqual(interrupted.state, "error")
        XCTAssertEqual(interrupted.chunks, 2)
        XCTAssertEqual(NightWav.milliseconds(interrupted.frames), 61_000)
        XCTAssertNotNil(interrupted.error)
        XCTAssertEqual(try store.read(id, index: 1).1, 16_000)
        XCTAssertThrowsError(try store.read(id, index: -1))
        XCTAssertThrowsError(try store.read(id, index: NightWav.chunkLimit))
        XCTAssertThrowsError(try store.discard("../"))
        XCTAssertEqual(try store.pendingIDs(), [id])
        try store.discard(id)
        XCTAssertTrue(try store.pendingIDs().isEmpty)
    }

    func testCleanStopAndCorruptGap() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let id = UUID().uuidString.lowercased()
        let store = try NightStore(root: root)
        try store.create(id)
        try store.commit(id, index: 0, pcm: Data(repeating: 0, count: NightWav.payloadLimit))
        try store.writeManifest(id, NightManifest(state: "stopped", error: nil))
        XCTAssertEqual(try store.recover(id).state, "stopped")
        try store.commit(id, index: 2, pcm: Data(repeating: 0, count: 32_000))
        let recovered = try store.recover(id)
        XCTAssertEqual(recovered.state, "error")
        XCTAssertEqual(recovered.chunks, 1)
        XCTAssertEqual(recovered.frames, NightWav.framesPerChunk)
        // Recovery is nondestructive: no valid files are deleted by the scan.
        XCTAssertEqual(try store.read(id, index: 2).1, 16_000)
    }

    func testIdleSnapshotExplicitNullSessionID() throws {
        let json = try JSONSerialization.data(withJSONObject: NightSnapshot.idle.result)
        let value = try XCTUnwrap(try JSONSerialization.jsonObject(with: json) as? [String: Any])
        XCTAssertTrue(value["sessionId"] is NSNull)
        XCTAssertEqual(value["state"] as? String, "idle")
        XCTAssertEqual(value["durationMs"] as? Int, 0)
    }
}
