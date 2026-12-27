import Foundation
import XCTest
@testable import tauri_plugin_night_recorder

final class NightStorageBoundaryTests: XCTestCase {
    private func session(_ test: (NightStore, String, URL) throws -> Void) throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("night-boundary-" + UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try NightStore(root: root)
        let id = UUID().uuidString.lowercased()
        try store.create(id)
        try test(store, id, root)
    }
    private func bytes(_ count: Int) -> Data { Data(repeating: 0x5a, count: count) }

    func testStorageAdmissionAndCommitPreservePrefixWhenReserveShrinks() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("night-budget-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        var space: Int64? = nil
        let store = try NightStore(root: root, capacity: { _ in space })
        let id = UUID().uuidString.lowercased()
        let bound = NightStorageBudget.requiredForNext(0)
        XCTAssertThrowsError(try store.create(id))
        space = bound - 1
        XCTAssertThrowsError(try store.create(id))
        space = bound
        try store.create(id)
        try store.checkAdmission(id, index: 0)
        space = 0
        XCTAssertFalse(try store.commit(id, index: 0, pcm: bytes(NightWav.payloadLimit)))
        XCTAssertThrowsError(try store.checkAdmission(id, index: 1))
        try store.writeManifest(id, NightManifest(state: "error", error: "insufficient_storage"))
        let recovered = try store.recover(id)
        XCTAssertEqual(recovered.state, "error")
        XCTAssertEqual(recovered.frames, NightWav.framesPerChunk)
        XCTAssertGreaterThan(NightStorageBudget.requiredForNext(1), bound)
    }

    func testMalformedManifestStillRecoversCommittedPrefix() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            try Data("{broken".utf8).write(to: store.directory(id).appendingPathComponent("session.json"))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.frames, 32)
            XCTAssertNotNil(recovered.error)
        }
    }
    func testOversizedManifestIsNotReadAsCleanStop() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            let manifest = Data(("{\"state\":\"stopped\",\"extra\":\"" + String(repeating: "x", count: 4096) + "\"}").utf8)
            try manifest.write(to: store.directory(id).appendingPathComponent("session.json"))
            XCTAssertEqual(try store.recover(id).state, "error")
            XCTAssertEqual(try store.read(id, index: 0).1, 32)
        }
    }
    func testUnknownStateCannotAuthenticateCleanStop() throws {
        try session { store, id, _ in
            try store.writeManifest(id, NightManifest(state: "unknown", error: nil))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertNotNil(recovered.error)
        }
    }
    func testErrorStateWithoutMessageGetsExplicitFallback() throws {
        try session { store, id, _ in
            try store.writeManifest(id, NightManifest(state: "error", error: nil))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertFalse(recovered.error?.isEmpty ?? true)
        }
    }
    func testErrorStateWithBlankMessageNeedsActionableFallback() throws {
        try session { store, id, _ in
            try store.writeManifest(id, NightManifest(state: "error", error: ""))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertFalse(recovered.error?.isEmpty ?? true)
        }
    }
    func testFailedManifestRewriteLeavesRecoverableAudio() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            let path = try store.directory(id).appendingPathComponent("session.json")
            try FileManager.default.removeItem(at: path)
            try FileManager.default.createDirectory(at: path, withIntermediateDirectories: false)
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.frames, 32)
            XCTAssertEqual(try store.read(id, index: 0).1, 32)
        }
    }
    func testLastLegalIndexIsNotExposedWithoutPrefix() throws {
        try session { store, id, _ in
            let last = NightWav.chunkLimit - 1
            try store.commit(id, index: last, pcm: bytes(64))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.chunks, 0)
            XCTAssertEqual(try store.read(id, index: last).1, 32)
        }
    }
    func testMalformedWavFilenameCannotExtendPrefix() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            let stray = try store.directory(id).appendingPathComponent("other.wav")
            try bytes(64).write(to: stray)
            try store.writeManifest(id, NightManifest(state: "stopped", error: nil))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.chunks, 1)
            XCTAssertTrue(FileManager.default.fileExists(atPath: stray.path))
        }
    }
    func testOversizedCommittedChunkRejectedWithoutLoadingWholeFile() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            let path = try store.directory(id).appendingPathComponent("0000.wav")
            let handle = try FileHandle(forWritingTo: path)
            try handle.truncate(atOffset: UInt64(NightWav.headerLength + NightWav.payloadLimit + 2))
            try handle.close()
            XCTAssertThrowsError(try store.read(id, index: 0))
            XCTAssertEqual(try store.recover(id).chunks, 0)
        }
    }
    func testHeaderFileSizeNegativeOrOddRejectsEvenCanonicalHeader() throws {
        let wav = try NightWav.encode(bytes(64))
        let header = Data(wav.prefix(44))
        XCTAssertThrowsError(try NightWav.frameCount(header: header, fileSize: -1))
        XCTAssertThrowsError(try NightWav.frameCount(header: header, fileSize: 109))
    }
    func testMarkerSymbolicLinkIsNotTrusted() throws {
        try session { store, id, root in
            try store.commit(id, index: 0, pcm: bytes(64))
            let marker = try store.directory(id).appendingPathComponent("session.json")
            try FileManager.default.removeItem(at: marker)
            let outside = root.appendingPathComponent("unrelated.json")
            let original = Data("{\"state\":\"stopped\"}".utf8)
            try original.write(to: outside)
            try FileManager.default.createSymbolicLink(at: marker, withDestinationURL: outside)
            XCTAssertEqual(try store.recover(id).state, "error")
            XCTAssertEqual(try Data(contentsOf: outside), original)
        }
    }
    func testSymlinkSessionDirectoryIsRejected() throws {
        try session { store, _, root in
            let outside = root.appendingPathComponent("unrelated-dir", isDirectory: true)
            try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: false)
            let otherId = UUID().uuidString.lowercased()
            try FileManager.default.createSymbolicLink(at: root.appendingPathComponent(otherId), withDestinationURL: outside)
            XCTAssertThrowsError(try store.directory(otherId))
            XCTAssertThrowsError(try store.discard(otherId))
            XCTAssertTrue(FileManager.default.fileExists(atPath: outside.path))
        }
    }
    func testPendingDiscoveryIgnoresStrayNonUUIDData() throws {
        try session { store, id, root in
            try bytes(64).write(to: root.appendingPathComponent("unrelated.wav"))
            try FileManager.default.createDirectory(at: root.appendingPathComponent(".hidden"), withIntermediateDirectories: false)
            XCTAssertEqual(try store.pendingIDs(), [id])
            XCTAssertThrowsError(try store.create(UUID().uuidString.lowercased())) {
                XCTAssertEqual($0 as? NightFailure, .pendingSession)
            }
        }
    }
    func testResultForCleanStopOmitsErrorKeyAndRetainsDuration() throws {
        let snapshot = NightSnapshot(id: "synthetic", state: "stopped", chunks: 1, frames: 32_003, error: nil)
        let encoded = try JSONSerialization.data(withJSONObject: snapshot.result)
        let value = try XCTUnwrap(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertEqual(value["durationMs"] as? Int, 2_000)
        XCTAssertEqual(value["chunks"] as? Int, 1)
        XCTAssertNil(value["error"])
    }
    func testStoppedMarkerDetectsMissingFinalChunkWithoutDisbandingPrefix() throws {
        try session { store, id, _ in
            let first = bytes(NightWav.payloadLimit)
            try store.commit(id, index: 0, pcm: first)
            try store.commit(id, index: 1, pcm: bytes(64))
            let marker = Data("{\"state\":\"stopped\",\"committedChunks\":2,\"committedFrames\":\(NightWav.framesPerChunk + 32)}".utf8)
            try marker.write(to: store.directory(id).appendingPathComponent("session.json"))
            try FileManager.default.removeItem(at: store.directory(id).appendingPathComponent("0001.wav"))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.chunks, 1)
            XCTAssertEqual(recovered.frames, NightWav.framesPerChunk)
            XCTAssertNotNil(recovered.error)
            XCTAssertEqual(try store.read(id, index: 0).0, try NightWav.encode(first))
            XCTAssertEqual(try store.recover(id).state, "error")
        }
    }

    func testStoppedMarkerDetectsShortenedButCanonicalFinalChunk() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            try Data("{\"state\":\"stopped\",\"committedChunks\":1,\"committedFrames\":33}".utf8)
                .write(to: store.directory(id).appendingPathComponent("session.json"))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.frames, 32)
            XCTAssertEqual(try store.read(id, index: 0).1, 32)
        }
    }

    func testStoppedMarkerRejectsIncompleteCommittedMetadata() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            try Data("{\"state\":\"stopped\",\"committedChunks\":1}".utf8)
                .write(to: store.directory(id).appendingPathComponent("session.json"))
            XCTAssertEqual(try store.recover(id).state, "error")
            XCTAssertEqual(try store.read(id, index: 0).1, 32)
        }
    }

    func testStoppedMarkerWithExplicitErrorCannotBeAdvertisedComplete() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            try store.writeManifest(id, NightManifest(state: "stopped", error: "fixture interrupted"))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "error")
            XCTAssertEqual(recovered.error, "fixture interrupted")
            XCTAssertEqual(recovered.frames, 32)
        }
    }

    func testStoppedMarkerWithMatchingCommittedMetadataRemainsComplete() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            try Data("{\"state\":\"stopped\",\"committedChunks\":1,\"committedFrames\":32}".utf8)
                .write(to: store.directory(id).appendingPathComponent("session.json"))
            let recovered = try store.recover(id)
            XCTAssertEqual(recovered.state, "stopped")
            XCTAssertEqual(recovered.chunks, 1)
            XCTAssertEqual(recovered.frames, 32)
            XCTAssertNil(recovered.error)
            XCTAssertEqual(try store.recover(id).state, "stopped")
        }
    }

    func testTerminalMarkerRoundtripRecordsExpectedCommittedLength() throws {
        try session { store, id, _ in
            try store.commit(id, index: 0, pcm: bytes(64))
            try store.writeManifest(id, NightManifest(state: "stopped", error: nil,
                committedChunks: 1, committedFrames: 32))
            let marker = try JSONDecoder().decode(NightManifest.self,
                from: Data(contentsOf: store.directory(id).appendingPathComponent("session.json")))
            XCTAssertEqual(marker.committedChunks, 1)
            XCTAssertEqual(marker.committedFrames, 32)
            XCTAssertEqual(try store.recover(id).state, "stopped")
        }
    }

}
