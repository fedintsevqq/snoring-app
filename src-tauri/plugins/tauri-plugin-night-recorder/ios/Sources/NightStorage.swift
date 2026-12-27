import Foundation

// Canonical little-endian PCM WAV. No platform-dependent audio container headers.
struct NightWav {
    static let sampleRate = 16_000
    static let bytesPerSample = 2
    static let framesPerChunk = 60 * sampleRate
    static let payloadLimit = framesPerChunk * bytesPerSample
    static let headerLength = 44
    static let chunkLimit = 1_440 // 24 hours, never an unbounded native session.

    static func encode(_ pcm: Data) throws -> Data {
        guard !pcm.isEmpty, pcm.count <= payloadLimit, pcm.count % 2 == 0 else {
            throw NightFailure.invalidWav
        }
        var result = try header(pcm.count)
        result.append(pcm)
        return result
    }
    private static func header(_ count: Int) throws -> Data {
        guard count > 0, count <= payloadLimit, count % 2 == 0 else { throw NightFailure.invalidWav }
        var result = Data()
        func ascii(_ text: String) { result.append(contentsOf: text.utf8) }
        func u16(_ n: UInt16) {
            result.append(UInt8(n & 255)); result.append(UInt8(n >> 8))
        }
        func u32(_ n: UInt32) {
            for i in 0..<4 { result.append(UInt8(truncatingIfNeeded: n >> (i * 8))) }
        }
        ascii("RIFF"); u32(UInt32(36 + count)); ascii("WAVE")
        ascii("fmt "); u32(16); u16(1); u16(1); u32(UInt32(sampleRate))
        u32(UInt32(sampleRate * bytesPerSample)); u16(2); u16(16)
        ascii("data"); u32(UInt32(count))
        return result
    }

    static func frameCount(_ wav: Data) throws -> Int {
        guard wav.count > headerLength, wav.count <= headerLength + payloadLimit,
              (wav.count - headerLength) % 2 == 0 else { throw NightFailure.invalidWav }
        return try frameCount(header: Data(wav.prefix(headerLength)), fileSize: wav.count)
    }

    static func frameCount(header actual: Data, fileSize: Int) throws -> Int {
        let count = fileSize - headerLength
        guard actual == (try header(count)) else { throw NightFailure.invalidWav }
        return count / bytesPerSample
    }

    static func milliseconds(_ frames: Int) -> Int { frames * 1_000 / sampleRate }
}

struct NightStorageBudget {
    static let reserve: Int64 = 128 * 1024 * 1024
    static let chunk = Int64(NightWav.payloadLimit + NightWav.headerLength)
    static func requiredForNext(_ index: Int) -> Int64 {
        reserve + chunk + (chunk * Int64(index + 1) * 11 + 9) / 10
    }
    static func requiredForCommit(_ index: Int, _ payload: Int) -> Int64 {
        let next = Int64(payload + NightWav.headerLength)
        return reserve + next + ((chunk * Int64(index) + next) * 11 + 9) / 10
    }
}

enum NightFailure: LocalizedError, Equatable {
    case invalidId, invalidIndex, invalidWav, invalidDirectory, pendingSession, captureFailed, limitReached, insufficientStorage
    var errorDescription: String? {
        switch self {
        case .invalidId: return "Invalid night recording session ID."
        case .invalidIndex: return "Invalid or unavailable night recording chunk."
        case .invalidWav: return "Invalid native PCM recording chunk."
        case .invalidDirectory: return "Night recording storage is unavailable."
        case .pendingSession: return "Import or discard the previous native recording first."
        case .captureFailed: return "Native recording could not continue."
        case .limitReached: return "Native recording reached the 24-hour limit."
        case .insufficientStorage: return "insufficient_storage"
        }
    }
}

struct NightManifest: Codable {
    var state: String
    var error: String?
    // Older session markers omit these fields. New terminal markers bind the
    // expected contiguous prefix, including the final partial chunk.
    var committedChunks: Int? = nil
    var committedFrames: Int? = nil
}

struct NightSnapshot {
    let id: String?
    let state: String
    let chunks: Int
    let frames: Int
    let error: String?

    var result: [String: Any?] {
        var result: [String: Any?] = [
            "sessionId": id.map { $0 as Any } ?? NSNull(),
            "state": state, "chunks": chunks, "durationMs": NightWav.milliseconds(frames)
        ]
        if let error = error { result["error"] = error }
        return result
    }

    static let idle = NightSnapshot(id: nil, state: "idle", chunks: 0, frames: 0, error: nil)
}

final class NightStore {
    private let fm = FileManager.default
    private let root: URL
    private let capacity: (URL) -> Int64?
    private let protection: [FileAttributeKey: Any] = [
        .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication
    ]
    private let writeOptions: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]

    init(root: URL? = nil, capacity: @escaping (URL) -> Int64? = { url in
        // Immediate free bytes, excluding speculative purgeable storage.
        guard let value = try? url.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity else { return nil }
        return Int64(value)
    }) throws {
        self.capacity = capacity
        if let root = root { self.root = root } else {
            self.root = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                   appropriateFor: nil, create: true).appendingPathComponent("NightRecorder", isDirectory: true)
        }
        try fm.createDirectory(at: self.root, withIntermediateDirectories: true, attributes: protection)
        try protectDirectory(self.root)
    }

    private func protectDirectory(_ directory: URL) throws {
        let attributes = try directory.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard attributes.isDirectory == true, attributes.isSymbolicLink != true else { throw NightFailure.invalidDirectory }
        try fm.setAttributes(protection, ofItemAtPath: directory.path)
        var protected = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try protected.setResourceValues(values)
    }

    static func validId(_ id: String) -> Bool {
        guard let uuid = UUID(uuidString: id) else { return false }
        return uuid.uuidString.lowercased() == id
    }

    func directory(_ id: String, requireExisting: Bool = true) throws -> URL {
        guard Self.validId(id) else { throw NightFailure.invalidId }
        let url = root.appendingPathComponent(id, isDirectory: true)
        if requireExisting {
            let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard values.isDirectory == true, values.isSymbolicLink != true else { throw NightFailure.invalidDirectory }
        }
        return url
    }

    func pendingIDs() throws -> [String] {
        let urls = try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles])
        return urls.filter { Self.validId($0.lastPathComponent) }.sorted {
            let d1 = (try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            let d2 = (try? $1.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            return d1 == d2 ? $0.lastPathComponent < $1.lastPathComponent : d1 < d2
        }.map { $0.lastPathComponent }
    }

    func create(_ id: String) throws {
        guard try pendingIDs().isEmpty else { throw NightFailure.pendingSession }
        guard (capacity(root) ?? -1) >= NightStorageBudget.requiredForNext(0) else { throw NightFailure.insufficientStorage }
        let directory = try self.directory(id, requireExisting: false)
        try fm.createDirectory(at: directory, withIntermediateDirectories: false, attributes: protection)
        try protectDirectory(directory)
        try writeManifest(id, NightManifest(state: "recording", error: nil))
    }

    private func chunkFile(_ id: String, _ index: Int) throws -> URL {
        guard index >= 0, index < NightWav.chunkLimit else { throw NightFailure.invalidIndex }
        return try directory(id).appendingPathComponent(String(format: "%04d.wav", index))
    }

    private func boundedFile(_ url: URL, max: Int) throws -> Data {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true,
              let size = values.fileSize, size > 0, size <= max else { throw NightFailure.invalidWav }
        let data = try Data(contentsOf: url)
        guard data.count == size else { throw NightFailure.invalidWav }
        return data
    }

    func writeManifest(_ id: String, _ manifest: NightManifest) throws {
        let file = try directory(id).appendingPathComponent("session.json")
        try JSONEncoder().encode(manifest).write(to: file, options: writeOptions)
    }

    func checkAdmission(_ id: String, index: Int) throws {
        guard index >= 0, index < NightWav.chunkLimit else { throw NightFailure.invalidIndex }
        guard (capacity(try directory(id)) ?? -1) >= NightStorageBudget.requiredForNext(index) else { throw NightFailure.insufficientStorage }
    }

    @discardableResult
    func commit(_ id: String, index: Int, pcm: Data) throws -> Bool {
        let file = try chunkFile(id, index)
        guard !fm.fileExists(atPath: file.path) else { throw NightFailure.invalidIndex }
        // If another app consumed reserve while PCM was buffered, still attempt
        // to save already-captured audio atomically, then tell capture to stop.
        let safe = (capacity(try directory(id)) ?? -1) >= NightStorageBudget.requiredForCommit(index, pcm.count)
        try NightWav.encode(pcm).write(to: file, options: writeOptions)
        return safe
    }

    func read(_ id: String, index: Int) throws -> (Data, Int) {
        let wav = try boundedFile(chunkFile(id, index), max: NightWav.headerLength + NightWav.payloadLimit)
        return (wav, try NightWav.frameCount(wav))
    }

    func recover(_ id: String) throws -> NightSnapshot {
        let dir = try directory(id)
        let manifest = try? JSONDecoder().decode(NightManifest.self,
            from: boundedFile(dir.appendingPathComponent("session.json"), max: 4096))
        let explicitError = manifest?.error.flatMap { message in
            message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : message
        }
        var recoveryError: String? = manifest?.state == "error" ? explicitError ?? "Native recording ended with an error." : explicitError
        if manifest?.state != "stopped" && manifest?.state != "error" {
            recoveryError = "Recording was interrupted before a clean stop. Only committed audio is recoverable."
        }
        let present = Set(try fm.contentsOfDirectory(atPath: dir.path))
        var chunks = 0, frames = 0
        for index in 0..<NightWav.chunkLimit {
            let filename = String(format: "%04d.wav", index)
            guard present.contains(filename) else { break }
            do {
                let file = try chunkFile(id, index)
                let values = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
                guard values.isRegularFile == true, values.isSymbolicLink != true, let size = values.fileSize else { throw NightFailure.invalidWav }
                let handle = try FileHandle(forReadingFrom: file)
                defer { try? handle.close() }
                let header = try handle.read(upToCount: NightWav.headerLength) ?? Data()
                let count = try NightWav.frameCount(header: header, fileSize: size)
                guard index == 0 || frames == index * NightWav.framesPerChunk else { throw NightFailure.invalidWav }
                chunks += 1; frames += count
            } catch {
                recoveryError = "A native chunk was invalid. Only the contiguous valid prefix is recoverable."
                break
            }
        }
        if present.filter({ $0.hasSuffix(".wav") }).count != chunks {
            recoveryError = "A native chunk was missing or invalid. Only the contiguous valid prefix is recoverable."
        }
        // A clean marker written by current versions records the intended total.
        // A contiguous but shortened valid WAV prefix is still incomplete.
        // Legacy markers without both counters retain their existing recovery path.
        if let marker = manifest, marker.state == "stopped",
           marker.committedChunks != nil || marker.committedFrames != nil {
            if marker.committedChunks != chunks || marker.committedFrames != frames {
                recoveryError = recoveryError ?? "Native recording length differs from its clean stop marker. Only the contiguous valid prefix is recoverable."
            }
        }
        let state = recoveryError == nil ? "stopped" : "error"
        // A failed manifest update must not hide valid already-committed chunks.
        try? writeManifest(id, NightManifest(state: state, error: recoveryError,
            committedChunks: chunks, committedFrames: frames))
        return NightSnapshot(id: id, state: state, chunks: chunks, frames: frames, error: recoveryError)
    }

    func discard(_ id: String) throws {
        let url = try directory(id, requireExisting: false)
        if fm.fileExists(atPath: url.path) { try fm.removeItem(at: directory(id)) }
    }
}
