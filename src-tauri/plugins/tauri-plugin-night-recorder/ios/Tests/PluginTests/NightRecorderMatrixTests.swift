import Foundation
import XCTest
@testable import tauri_plugin_night_recorder

/// Synthetic, deterministic native contracts; every test has its own temporary root.
final class NightRecorderMatrixTests: XCTestCase {
    private func withStore(_ test: (NightStore, String, URL) throws -> Void) throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("night-matrix-" + UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try NightStore(root: root)
        let id = UUID().uuidString.lowercased()
        try store.create(id)
        try test(store, id, root)
    }
    private func pcm(_ count: Int) -> Data {
        Data((0..<count).map { UInt8(truncatingIfNeeded: $0 * 37 + 13) })
    }
    private func little(_ data: Data, _ offset: Int, _ bytes: Int) -> Int {
        (0..<bytes).reduce(0) { $0 | (Int(data[offset + $1]) << (8 * $1)) }
    }
    private func assertCanonical(_ payload: Data) throws {
        let wav = try NightWav.encode(payload)
        XCTAssertEqual(wav.count, 44 + payload.count)
        XCTAssertEqual(String(data: wav[0..<4], encoding: .ascii), "RIFF")
        XCTAssertEqual(little(wav, 4, 4), 36 + payload.count)
        XCTAssertEqual(String(data: wav[8..<12], encoding: .ascii), "WAVE")
        XCTAssertEqual(String(data: wav[12..<16], encoding: .ascii), "fmt ")
        XCTAssertEqual(little(wav, 16, 4), 16)
        XCTAssertEqual(little(wav, 20, 2), 1)
        XCTAssertEqual(little(wav, 22, 2), 1)
        XCTAssertEqual(little(wav, 24, 4), 16_000)
        XCTAssertEqual(little(wav, 28, 4), 32_000)
        XCTAssertEqual(little(wav, 32, 2), 2)
        XCTAssertEqual(little(wav, 34, 2), 16)
        XCTAssertEqual(String(data: wav[36..<40], encoding: .ascii), "data")
        XCTAssertEqual(little(wav, 40, 4), payload.count)
        XCTAssertEqual(Data(wav.dropFirst(44)), payload)
        XCTAssertEqual(try NightWav.frameCount(wav), payload.count / 2)
        XCTAssertEqual(try NightWav.frameCount(header: Data(wav.prefix(44)), fileSize: wav.count), payload.count / 2)
        XCTAssertEqual(NightWav.milliseconds(payload.count / 2), payload.count / 32)
    }
    private func rejectCorruptHeader(_ offset: Int) throws {
        var wav = try NightWav.encode(pcm(64))
        wav[offset] ^= 1
        XCTAssertThrowsError(try NightWav.frameCount(wav)) { XCTAssertEqual($0 as? NightFailure, .invalidWav) }
        XCTAssertThrowsError(try NightWav.frameCount(header: Data(wav.prefix(44)), fileSize: wav.count))
    }

    func testRoundtripOneSample() throws {
        try assertCanonical(pcm(2))
    }

    func testRoundtripBeforeMillisecond() throws {
        try assertCanonical(pcm(30))
    }

    func testRoundtripMillisecond() throws {
        try assertCanonical(pcm(32))
    }

    func testRoundtripAfterMillisecond() throws {
        try assertCanonical(pcm(34))
    }

    func testRoundtripBeforeSecond() throws {
        try assertCanonical(pcm(31998))
    }

    func testRoundtripSecond() throws {
        try assertCanonical(pcm(32000))
    }

    func testRoundtripAfterSecond() throws {
        try assertCanonical(pcm(32002))
    }

    func testRoundtripBeforeSegmentLimit() throws {
        try assertCanonical(pcm(1919998))
    }

    func testRoundtripFullSegment() throws {
        try assertCanonical(pcm(1920000))
    }

    func testRejectRIFFSignature() throws {
        try rejectCorruptHeader(0)
    }

    func testRejectRIFFLength() throws {
        try rejectCorruptHeader(4)
    }

    func testRejectWAVEIdentifier() throws {
        try rejectCorruptHeader(8)
    }

    func testRejectFormatIdentifier() throws {
        try rejectCorruptHeader(12)
    }

    func testRejectFormatLength() throws {
        try rejectCorruptHeader(16)
    }

    func testRejectPCMFormat() throws {
        try rejectCorruptHeader(20)
    }

    func testRejectChannelCount() throws {
        try rejectCorruptHeader(22)
    }

    func testRejectSampleRate() throws {
        try rejectCorruptHeader(24)
    }

    func testRejectByteRate() throws {
        try rejectCorruptHeader(28)
    }

    func testRejectBlockAlignment() throws {
        try rejectCorruptHeader(32)
    }

    func testRejectBitsPerSample() throws {
        try rejectCorruptHeader(34)
    }

    func testRejectDataIdentifier() throws {
        try rejectCorruptHeader(36)
    }

    func testRejectDataLength() throws {
        try rejectCorruptHeader(40)
    }

    func testRejectPCMEmpty() throws {
        XCTAssertThrowsError(try NightWav.encode(pcm(0))) { XCTAssertEqual($0 as? NightFailure, .invalidWav) }
    }

    func testRejectPCMOddSingleByte() throws {
        XCTAssertThrowsError(try NightWav.encode(pcm(1))) { XCTAssertEqual($0 as? NightFailure, .invalidWav) }
    }

    func testRejectPCMOddBeforeLimit() throws {
        XCTAssertThrowsError(try NightWav.encode(pcm(1919999))) { XCTAssertEqual($0 as? NightFailure, .invalidWav) }
    }

    func testRejectPCMOverSegmentLimit() throws {
        XCTAssertThrowsError(try NightWav.encode(pcm(1920002))) { XCTAssertEqual($0 as? NightFailure, .invalidWav) }
    }

    func testRejectTruncatedPayload() throws {
        let wav = try NightWav.encode(pcm(64))
        XCTAssertThrowsError(try NightWav.frameCount(Data(wav.dropLast(2))))
    }

    func testRejectTrailingBytes() throws {
        var wav = try NightWav.encode(pcm(64))
        wav.append(contentsOf: [0, 0])
        XCTAssertThrowsError(try NightWav.frameCount(wav))
    }

    func testRejectHeaderOnly() throws {
        let wav = try NightWav.encode(pcm(64))
        XCTAssertThrowsError(try NightWav.frameCount(Data(wav.prefix(44))))
    }

    func testRejectIDTraversal() throws {
        try withStore { store, id, _ in
            XCTAssertFalse(NightStore.validId("../outside"))
            XCTAssertThrowsError(try store.directory("../outside")) { XCTAssertEqual($0 as? NightFailure, .invalidId) }
            XCTAssertThrowsError(try store.discard("../outside"))
            XCTAssertEqual(try store.pendingIDs(), [id])
        }
    }

    func testRejectIDAbsolute() throws {
        try withStore { store, id, _ in
            XCTAssertFalse(NightStore.validId("/tmp/audio"))
            XCTAssertThrowsError(try store.directory("/tmp/audio")) { XCTAssertEqual($0 as? NightFailure, .invalidId) }
            XCTAssertThrowsError(try store.discard("/tmp/audio"))
            XCTAssertEqual(try store.pendingIDs(), [id])
        }
    }

    func testRejectIDUppercase() throws {
        try withStore { store, id, _ in
            XCTAssertFalse(NightStore.validId("ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB"))
            XCTAssertThrowsError(try store.directory("ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB")) { XCTAssertEqual($0 as? NightFailure, .invalidId) }
            XCTAssertThrowsError(try store.discard("ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB"))
            XCTAssertEqual(try store.pendingIDs(), [id])
        }
    }

    func testRejectIDUnhyphenated() throws {
        try withStore { store, id, _ in
            XCTAssertFalse(NightStore.validId("abcdefabcdefabcdefabcdefabcdefab"))
            XCTAssertThrowsError(try store.directory("abcdefabcdefabcdefabcdefabcdefab")) { XCTAssertEqual($0 as? NightFailure, .invalidId) }
            XCTAssertThrowsError(try store.discard("abcdefabcdefabcdefabcdefabcdefab"))
            XCTAssertEqual(try store.pendingIDs(), [id])
        }
    }

    func testRejectIDSuffix() throws {
        try withStore { store, id, _ in
            XCTAssertFalse(NightStore.validId("00000000-0000-0000-0000-000000000000.wav"))
            XCTAssertThrowsError(try store.directory("00000000-0000-0000-0000-000000000000.wav")) { XCTAssertEqual($0 as? NightFailure, .invalidId) }
            XCTAssertThrowsError(try store.discard("00000000-0000-0000-0000-000000000000.wav"))
            XCTAssertEqual(try store.pendingIDs(), [id])
        }
    }

    func testReadRejectsNegativeIndex() throws {
        try withStore { store, id, _ in
            XCTAssertThrowsError(try store.read(id, index: -1)) { XCTAssertEqual($0 as? NightFailure, .invalidIndex) }
        }
    }

    func testCommitRejectsLimitIndex() throws {
        try withStore { store, id, _ in
            XCTAssertThrowsError(try store.commit(id, index: NightWav.chunkLimit, pcm: pcm(64))) {
                XCTAssertEqual($0 as? NightFailure, .invalidIndex)
            }
            XCTAssertEqual(try store.recover(id).chunks, 0)
        }
    }

    func testDuplicateCommitPreservesOriginal() throws {
        try withStore { store, id, _ in
            let original = pcm(64)
            try store.commit(id, index: 0, pcm: original)
            XCTAssertThrowsError(try store.commit(id, index: 0, pcm: pcm(128))) {
                XCTAssertEqual($0 as? NightFailure, .invalidIndex)
            }
            XCTAssertEqual(Data(try store.read(id, index: 0).0.dropFirst(44)), original)
        }
    }

    func testInterruptedRecoveryIgnoresOrphanPartialAndIsIdempotent() throws {
        try withStore { store, id, _ in
            try store.commit(id, index: 0, pcm: pcm(64))
            let partial = try store.directory(id).appendingPathComponent("0001.part")
            try pcm(65).write(to: partial)
            let first = try store.recover(id)
            let second = try store.recover(id)
            XCTAssertEqual(first.state, "error")
            XCTAssertEqual(first.chunks, 1)
            XCTAssertEqual(first.frames, 32)
            XCTAssertEqual(second.chunks, first.chunks)
            XCTAssertEqual(second.error, first.error)
            XCTAssertTrue(FileManager.default.fileExists(atPath: partial.path))
        }
    }

    func testRecoveryRejectsChunkAfterShortNonfinalSegment() throws {
        try withStore { store, id, _ in
            try store.commit(id, index: 0, pcm: pcm(64))
            try store.commit(id, index: 1, pcm: pcm(128))
            try store.writeManifest(id, NightManifest(state: "stopped", error: nil))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.chunks, 1)
            XCTAssertEqual(recovered.frames, 32)
            XCTAssertEqual(try store.read(id, index: 1).1, 64)
        }
    }

    func testStoppedRecoveryRejectsCorruptLaterChunkWithoutDeletion() throws {
        try withStore { store, id, _ in
            try store.commit(id, index: 0, pcm: pcm(NightWav.payloadLimit))
            try store.commit(id, index: 1, pcm: pcm(64))
            let corrupt = try store.directory(id).appendingPathComponent("0001.wav")
            var bytes = try Data(contentsOf: corrupt); bytes[0] ^= 1; try bytes.write(to: corrupt)
            try store.writeManifest(id, NightManifest(state: "stopped", error: nil))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.chunks, 1)
            XCTAssertTrue(FileManager.default.fileExists(atPath: corrupt.path))
            XCTAssertThrowsError(try store.read(id, index: 1))
        }
    }

    func testRecoverWithMissingManifest() throws {
        try withStore { store, id, _ in
            try store.commit(id, index: 0, pcm: pcm(64))
            let manifest = try store.directory(id).appendingPathComponent("session.json")
            try FileManager.default.removeItem(at: manifest)
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.frames, 32)
        }
    }

    func testRecoverExplicitErrorWithoutInventingAudio() throws {
        try withStore { store, id, _ in
            try store.writeManifest(id, NightManifest(state: "error", error: "fixture error"))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.error, "fixture error")
            XCTAssertEqual(recovered.chunks, 0)
            XCTAssertEqual(recovered.frames, 0)
        }
    }

    func testCleanEmptyStopHasZeroDuration() throws {
        try withStore { store, id, _ in
            try store.writeManifest(id, NightManifest(state: "stopped", error: nil))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "stopped")
            XCTAssertNil(recovered.error)
            XCTAssertEqual(recovered.chunks, 0)
            XCTAssertEqual(NightWav.milliseconds(recovered.frames), 0)
        }
    }

    func testStorageExcludesPrivateDirectoriesFromBackup() throws {
        try withStore { store, id, root in
            let directory = try store.directory(id)
            XCTAssertEqual(directory.deletingLastPathComponent(), root)
            XCTAssertEqual(try root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
            XCTAssertEqual(try directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        }
    }

    func testReadRejectsSymlinkChunkAndPreservesTarget() throws {
        try withStore { store, id, root in
            let outside = root.appendingPathComponent("synthetic-sentinel.wav")
            let original = try NightWav.encode(pcm(64))
            try original.write(to: outside)
            let link = try store.directory(id).appendingPathComponent("0000.wav")
            try FileManager.default.createSymbolicLink(at: link, withDestinationURL: outside)
            XCTAssertThrowsError(try store.read(id, index: 0))
            XCTAssertEqual(try store.recover(id).chunks, 0)
            XCTAssertEqual(try Data(contentsOf: outside), original)
        }
    }

    func testDiscardOnlyAllocatedSessionAndIsIdempotent() throws {
        try withStore { store, id, root in
            let unrelated = root.appendingPathComponent("sentinel.txt")
            try Data("keep".utf8).write(to: unrelated)
            try store.discard(id)
            try store.discard(id)
            XCTAssertEqual(try Data(contentsOf: unrelated), Data("keep".utf8))
            XCTAssertTrue(try store.pendingIDs().isEmpty)
        }
    }

    func testResultSerializesErrorAndPartialDuration() throws {
        let snapshot = NightSnapshot(id: "fixture", state: "error", chunks: 2, frames: 16_017, error: "interrupted")
        let data = try JSONSerialization.data(withJSONObject: snapshot.result)
        let result = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(result["sessionId"] as? String, "fixture")
        XCTAssertEqual(result["state"] as? String, "error")
        XCTAssertEqual(result["chunks"] as? Int, 2)
        XCTAssertEqual(result["durationMs"] as? Int, 1_001)
        XCTAssertEqual(result["error"] as? String, "interrupted")

    }

}
