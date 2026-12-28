import AVFoundation
import Foundation
import SwiftRs
import Tauri
import UIKit
import WebKit

private struct ChunkArgs: Decodable { let sessionId: String; let index: Int }
private struct SessionArgs: Decodable { let sessionId: String }
private struct PrintReportArgs: Decodable { let html: String }

// The engine's tap must not block on disk or build an unbounded async queue.
// A lost buffer closes admission permanently; the existing prefix is stopped and recovered.
private final class CaptureAdmission {
    enum Decision { case accepted, overflow, closed }
    private let lock = NSLock()
    private var pending = 0
    private var closed = false
    func reserve() -> Decision {
        lock.lock(); defer { lock.unlock() }
        if closed { return .closed }
        if pending >= 12 { closed = true; return .overflow }
        pending += 1
        return .accepted
    }
    func complete() { lock.lock(); pending -= 1; lock.unlock() }
    func close() { lock.lock(); closed = true; lock.unlock() }
    var drained: Bool { lock.lock(); defer { lock.unlock() }; return pending == 0 }
}

private final class ActiveNight {
    let id: String
    let store: NightStore
    let engine: AVAudioEngine
    let converter: AVAudioConverter
    let outputFormat: AVAudioFormat
    let admission = CaptureAdmission()
    var pending = Data()
    var chunks = 0
    var committedFrames = 0
    var stopping = false
    var acceptBuffers = true
    var error: String?
    var lastSampleEnd: AVAudioFramePosition?
    var lastTap = DispatchTime.now().uptimeNanoseconds
    var observers: [NSObjectProtocol] = []
    var watchdog: DispatchSourceTimer?
    var stopReplies: [Invoke] = []

    init(id: String, store: NightStore, engine: AVAudioEngine,
         converter: AVAudioConverter, outputFormat: AVAudioFormat) {
        self.id = id; self.store = store; self.engine = engine
        self.converter = converter; self.outputFormat = outputFormat
        pending.reserveCapacity(NightWav.payloadLimit)
    }
    var snapshot: NightSnapshot {
        NightSnapshot(id: id, state: "recording", chunks: chunks,
                      frames: committedFrames + pending.count / 2, error: error)
    }
}

class ExamplePlugin: Plugin {
    private var nativeKeyboardDock: NativeKeyboardDock?

    // Tauri invokes this public hook after Wry creates the native webview.
    // Do not touch the recorder, HealthKit, alarm or IPC capabilities.
    override func load(webview: WKWebView) {
        DispatchQueue.main.async { [weak self, weak webview] in
            guard let self = self, let webview = webview else { return }
            self.nativeKeyboardDock = NativeKeyboardDock(webview: webview)
            if NativeStatusBarCover.install(above: webview) == nil {
                NSLog("XrapaNet: native status-area host unavailable")
            }
        }
    }

    private lazy var healthReader = HealthKitNightReader()

    @MainActor private lazy var wakeScheduler = IOSWakeScheduler()

    // Tauri invokes camelCase selectors from the snake_case Rust commands.
    // No action is invoked automatically; ordinary builds and simulators
    // have no wake capability marker and cannot schedule or request permissions.
    @MainActor private func wakeArgs<T: Decodable>(_ invoke: Invoke, _ type: T.Type, keys: Set<String>) throws -> T {
        try NativeWakePolicy.decodeBridge(invoke.getRawArgs(), type, keys: keys)
    }

    @MainActor private func wakeReject(_ invoke: Invoke, _ error: Error) {
        // Never leak native errors or permission details through IPC.
        let code = (error as? NativeWakeError)?.rawValue ?? (error is DecodingError ? "invalidConfiguration" : "failed")
        invoke.reject("Wake alarm action could not be completed.", code: code)
    }

    @objc public func wakeAlarmStatus(_ invoke: Invoke) {
        Task { @MainActor in
            do {
                let request = try self.wakeArgs(invoke, NativeWakeStatusRequest.self, keys: ["id", "time", "repeatDays"])
                invoke.resolve(await self.wakeScheduler.status(try request.plan()))
            } catch { self.wakeReject(invoke, error) }
        }
    }

    @objc public func wakeAlarmRequestAuthorization(_ invoke: Invoke) {
        Task { @MainActor in
            do {
                let request = try self.wakeArgs(invoke, NativeWakeConfirmation.self, keys: ["confirmed"])
                invoke.resolve(try await self.wakeScheduler.requestPermission(confirmed: request.confirmed))
            } catch { self.wakeReject(invoke, error) }
        }
    }

    @objc public func wakeAlarmSchedule(_ invoke: Invoke) {
        Task { @MainActor in
            do {
                let request = try self.wakeArgs(invoke, NativeWakeRequest.self, keys: ["id", "time", "repeatDays", "confirmed"])
                invoke.resolve(try await self.wakeScheduler.schedule(request))
            } catch { self.wakeReject(invoke, error) }
        }
    }

    @objc public func wakeAlarmCancel(_ invoke: Invoke) {
        Task { @MainActor in
            do {
                let request = try self.wakeArgs(invoke, NativeWakeCancelRequest.self, keys: ["id", "confirmed"])
                invoke.resolve(try await self.wakeScheduler.cancel(request))
            } catch { self.wakeReject(invoke, error) }
        }
    }

    @objc public func wakeAlarmList(_ invoke: Invoke) {
        Task { @MainActor in
            do {
                _ = try self.wakeArgs(invoke, NativeWakeListRequest.self, keys: [])
                invoke.resolve(await self.wakeScheduler.list())
            } catch { self.wakeReject(invoke, error) }
        }
    }

    @objc public func healthStatus(_ invoke: Invoke) {
        DispatchQueue.main.async {
            invoke.resolve(["state": HealthKitNightReader.available ? "available" : "unavailable"] as [String: Any?])
        }
    }

    @objc public func readHealth(_ invoke: Invoke) {
        DispatchQueue.main.async {
            do {
                let args = try invoke.parseArgs(HealthKitNightArgs.self)
                self.healthReader.read(args) { invoke.resolve($0) }
            } catch {
                invoke.resolve(["state": "error", "samples": [], "truncated": false, "failedKinds": []] as [String: Any?])
            }
        }
    }

    private let queue = DispatchQueue(label: "local.night-recorder.capture", qos: .userInitiated)
    private var active: ActiveNight?
    private var terminal: NightSnapshot?
    private var startRequest: UUID?

    private func snapshot() throws -> NightSnapshot {
        if let active = active { return active.snapshot }
        if let terminal = terminal { return terminal }
        let store = try NightStore()
        guard let id = try store.pendingIDs().first else { return .idle }
        let recovered = try store.recover(id)
        terminal = recovered
        return recovered
    }

    private func failed(_ text: String) -> NightSnapshot {
        NightSnapshot(id: nil, state: "error", chunks: 0, frames: 0, error: text)
    }

    @objc public func start(_ invoke: Invoke) {
        queue.async {
            do {
                let current = try self.snapshot()
                if current.id != nil { invoke.resolve(current.result); return }
                guard self.startRequest == nil else {
                    invoke.resolve(self.failed("A microphone permission request is already in progress.").result); return
                }
                let request = UUID()
                self.startRequest = request
                // Request permission from a visible, active application only.
                DispatchQueue.main.async {
                    guard UIApplication.shared.applicationState == .active else {
                        self.permissionResult(request, granted: false, foreground: false, invoke: invoke); return
                    }
                    AVAudioSession.sharedInstance().requestRecordPermission { granted in
                        DispatchQueue.main.async {
                            self.permissionResult(request, granted: granted,
                                foreground: UIApplication.shared.applicationState == .active, invoke: invoke)
                        }
                    }
                }
            } catch {
                invoke.resolve(self.failed("Could not open private native recording storage.").result)
            }
        }
    }

    private func permissionResult(_ request: UUID, granted: Bool, foreground: Bool, invoke: Invoke) {
        queue.async {
            guard self.startRequest == request else {
                invoke.resolve(self.failed("Native recording start was cancelled.").result); return
            }
            self.startRequest = nil
            guard granted, foreground else {
                invoke.resolve(self.failed(foreground ? "Microphone permission denied." : "Open the app before starting native recording.").result); return
            }
            self.startEngine(invoke)
        }
    }

    private func startEngine(_ invoke: Invoke) {
        var createdId: String?
        var store: NightStore?
        var configuredEngine: AVAudioEngine?
        var tapInstalled = false
        do {
            guard DispatchQueue.main.sync(execute: { UIApplication.shared.applicationState == .active }) else { throw NightFailure.captureFailed }
            let newStore = try NightStore(); store = newStore
            guard try newStore.pendingIDs().isEmpty else {
                invoke.resolve(try snapshot().result); return
            }
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: [])
            // Preferred rate is merely a hint: the tap uses actual route format, converted explicitly.
            try? session.setPreferredSampleRate(Double(NightWav.sampleRate))
            try? session.setPreferredIOBufferDuration(0.02)
            try session.setActive(true)
            let engine = AVAudioEngine(); configuredEngine = engine
            let source = engine.inputNode.outputFormat(forBus: 0)
            guard source.sampleRate.isFinite, source.sampleRate >= 8_000, source.sampleRate <= 192_000, source.channelCount > 0, source.channelCount <= 8,
                  let output = AVAudioFormat(commonFormat: .pcmFormatInt16,
                    sampleRate: Double(NightWav.sampleRate), channels: 1, interleaved: true),
                  let converter = AVAudioConverter(from: source, to: output) else { throw NightFailure.captureFailed }
            let id = UUID().uuidString.lowercased()
            // A crash from this point onwards leaves a recoverable, explicitly interrupted session.
            try newStore.create(id); createdId = id
            let night = ActiveNight(id: id, store: newStore, engine: engine, converter: converter, outputFormat: output)
            self.active = night
            self.terminal = nil
            engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: source) { [weak self, weak night] buffer, time in
                guard let self = self, let night = night else { return }
                let tappedAt = DispatchTime.now().uptimeNanoseconds
                switch night.admission.reserve() {
                case .closed: return
                case .overflow:
                    self.queue.async {
                        if self.active === night { self.beginStop(night, error: "Native audio buffers were lost. Recording stopped; audio may be incomplete.") }
                    }
                    return
                case .accepted: break
                }
                guard let copy = Self.copyBuffer(buffer) else {
                    night.admission.close(); night.admission.complete()
                    self.queue.async {
                        if self.active === night { self.beginStop(night, error: "Native audio buffer could not be copied.") }
                    }
                    return
                }
                let sampleTime = time.isSampleTimeValid ? time.sampleTime : nil
                self.queue.async {
                    defer { night.admission.complete() }
                    guard self.active === night, night.acceptBuffers else { return }
                    if tappedAt > night.lastTap, tappedAt - night.lastTap > 5_000_000_000 {
                        night.acceptBuffers = false
                        self.beginStop(night, error: "Native audio delivery was interrupted. Only captured audio is kept.")
                        return
                    }
                    night.lastTap = tappedAt
                    guard let sampleTime = sampleTime else {
                        night.acceptBuffers = false
                        self.beginStop(night, error: "Native audio timestamps are unavailable. Recording stopped.")
                        return
                    }
                    if let expected = night.lastSampleEnd {
                        guard sampleTime == expected else {
                            night.acceptBuffers = false
                            self.beginStop(night, error: "Native audio timestamps were discontinuous. Recording stopped.")
                            return
                        }
                    }
                    night.lastSampleEnd = sampleTime + AVAudioFramePosition(copy.frameLength)
                    do { try self.convert(night, copy) }
                    catch {
                        night.acceptBuffers = false
                        let failure = error as? NightFailure
                        self.beginStop(night, error: failure == .limitReached || failure == .insufficientStorage
                            ? failure?.localizedDescription : "Native audio conversion or storage failed. Recording stopped.")
                    }
                }
            }
            tapInstalled = true
            guard DispatchQueue.main.sync(execute: { UIApplication.shared.applicationState == .active }) else { throw NightFailure.captureFailed }
            engine.prepare(); try engine.start()
            night.lastTap = DispatchTime.now().uptimeNanoseconds
            installObservers(night)
            armWatchdog(night)
            invoke.resolve(night.snapshot.result)
        } catch {
            if let night = active {
                night.admission.close(); night.acceptBuffers = false
                removeObservers(night); night.watchdog?.cancel()
            }
            if tapInstalled { configuredEngine?.inputNode.removeTap(onBus: 0) }
            configuredEngine?.stop()
            active = nil
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            let errorMessage = (error as? NightFailure) == .insufficientStorage ? NightFailure.insufficientStorage.localizedDescription : "Could not start native microphone recording."
            if let id = createdId, let store = store {
                try? store.writeManifest(id, NightManifest(state: "error", error: errorMessage, committedChunks: 0, committedFrames: 0))
                terminal = NightSnapshot(id: id, state: "error", chunks: 0, frames: 0, error: errorMessage)
                invoke.resolve(terminal!.result)
            } else { invoke.resolve(failed(errorMessage).result) }
        }
    }

    // Copy tap-owned buffers before leaving the callback; the engine reuses their memory.
    private static func copyBuffer(_ source: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard source.frameLength > 0, source.frameLength <= 65_536,
              let result = AVAudioPCMBuffer(pcmFormat: source.format, frameCapacity: source.frameLength) else { return nil }
        result.frameLength = source.frameLength
        let input = UnsafeMutableAudioBufferListPointer(source.mutableAudioBufferList)
        let output = UnsafeMutableAudioBufferListPointer(result.mutableAudioBufferList)
        guard input.count == output.count else { return nil }
        for i in 0..<input.count {
            guard let from = input[i].mData, let to = output[i].mData,
                  input[i].mDataByteSize <= output[i].mDataByteSize else { return nil }
            memcpy(to, from, Int(input[i].mDataByteSize))
        }
        return result
    }

    private func convert(_ night: ActiveNight, _ input: AVAudioPCMBuffer) throws {
        let ratio = night.outputFormat.sampleRate / input.format.sampleRate
        let capacity = AVAudioFrameCount(ceil(Double(input.frameLength) * ratio) + 128)
        guard let output = AVAudioPCMBuffer(pcmFormat: night.outputFormat, frameCapacity: capacity) else { throw NightFailure.captureFailed }
        var offered = false
        var conversionError: NSError?
        let status = night.converter.convert(to: output, error: &conversionError) { _, flag in
            if offered { flag.pointee = .noDataNow; return nil }
            offered = true; flag.pointee = .haveData; return input
        }
        guard status != .error, conversionError == nil else { throw NightFailure.captureFailed }
        try consume(night, output)
    }

    private func consume(_ night: ActiveNight, _ output: AVAudioPCMBuffer) throws {
        guard output.frameLength > 0 else { return }
        guard let samples = output.int16ChannelData?[0] else { throw NightFailure.captureFailed }
        let bytes = Data(bytes: samples, count: Int(output.frameLength) * 2)
        var offset = 0
        while offset < bytes.count {
            guard night.chunks < NightWav.chunkLimit else { throw NightFailure.limitReached }
            if night.pending.isEmpty { try night.store.checkAdmission(night.id, index: night.chunks) }
            let length = min(NightWav.payloadLimit - night.pending.count, bytes.count - offset)
            night.pending.append(bytes.subdata(in: offset..<(offset + length)))
            offset += length
            if night.pending.count == NightWav.payloadLimit { try commit(night) }
        }
        if night.chunks == NightWav.chunkLimit { throw NightFailure.limitReached }
    }

    private func commit(_ night: ActiveNight) throws {
        guard !night.pending.isEmpty else { return }
        let safe = try night.store.commit(night.id, index: night.chunks, pcm: night.pending)
        night.committedFrames += night.pending.count / 2
        night.chunks += 1
        night.pending.removeAll(keepingCapacity: true)
        if !safe { throw NightFailure.insufficientStorage }
    }

    private func flushConverter(_ night: ActiveNight) throws {
        guard night.acceptBuffers else { return }
        for _ in 0..<8 {
            guard let output = AVAudioPCMBuffer(pcmFormat: night.outputFormat, frameCapacity: 1024) else { throw NightFailure.captureFailed }
            var conversionError: NSError?
            let status = night.converter.convert(to: output, error: &conversionError) { _, flag in
                flag.pointee = .endOfStream; return nil
            }
            guard status != .error, conversionError == nil else { throw NightFailure.captureFailed }
            try consume(night, output)
            if status == .endOfStream || status == .inputRanDry || output.frameLength == 0 { return }
        }
        throw NightFailure.captureFailed
    }

    private func installObservers(_ night: ActiveNight) {
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        func observe(_ name: Notification.Name, object: Any?, reason: @escaping (Notification) -> String?) {
            night.observers.append(center.addObserver(forName: name, object: object, queue: nil) { [weak self, weak night] note in
                guard let self = self, let night = night, let text = reason(note) else { return }
                night.admission.close()
                self.queue.async { if self.active === night { self.beginStop(night, error: text) } }
            })
        }
        observe(AVAudioSession.interruptionNotification, object: session) { note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            return raw == AVAudioSession.InterruptionType.began.rawValue ? "Microphone recording was interrupted by iOS." : nil
        }
        observe(AVAudioSession.routeChangeNotification, object: session) { note in
            let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            if raw == AVAudioSession.RouteChangeReason.categoryChange.rawValue { return nil }
            return "The microphone route changed. Recording stopped to preserve timing."
        }
        observe(.AVAudioEngineConfigurationChange, object: night.engine) { _ in "The audio engine configuration changed. Recording stopped." }
        observe(AVAudioSession.mediaServicesWereLostNotification, object: session) { _ in "iOS audio services were lost. Recording stopped." }
        observe(AVAudioSession.mediaServicesWereResetNotification, object: session) { _ in "iOS audio services reset. Recording stopped." }
    }

    private func removeObservers(_ night: ActiveNight) {
        for observer in night.observers { NotificationCenter.default.removeObserver(observer) }
        night.observers.removeAll()
    }

    private func armWatchdog(_ night: ActiveNight) {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + .seconds(10), repeating: .seconds(10))
        timer.setEventHandler { [weak self, weak night] in
            guard let self = self, let night = night, self.active === night, !night.stopping else { return }
            let now = DispatchTime.now().uptimeNanoseconds
            if !night.engine.isRunning || (now > night.lastTap && now - night.lastTap > 15_000_000_000) {
                self.beginStop(night, error: "No native microphone audio was received. Recording stopped.")
            }
        }
        night.watchdog = timer; timer.resume()
    }

    private func beginStop(_ night: ActiveNight, error: String? = nil, reply: Invoke? = nil) {
        if let reply = reply { night.stopReplies.append(reply) }
        if let error = error, night.error == nil { night.error = error }
        guard !night.stopping else { return }
        night.stopping = true
        night.admission.close()
        night.watchdog?.cancel(); night.watchdog = nil
        removeObservers(night)
        night.engine.inputNode.removeTap(onBus: 0)
        night.engine.stop()
        // Tap callbacks that were already admitted have enqueued their copies. Drain them
        // on this same serial queue before committing the final partial chunk.
        queue.async { self.finishStop(night, drainAttempts: 100) }
    }

    private func finishStop(_ night: ActiveNight, drainAttempts: Int) {
        guard active === night else { return }
        if !night.admission.drained {
            if drainAttempts > 0 {
                queue.asyncAfter(deadline: .now() + .milliseconds(10)) { self.finishStop(night, drainAttempts: drainAttempts - 1) }
                return
            }
            night.acceptBuffers = false
            if night.error == nil { night.error = "Native audio drain was incomplete." }
        }
        do { try flushConverter(night) }
        catch { if night.error == nil { night.error = "Final native audio conversion failed." } }
        do { try commit(night) }
        catch { if night.error == nil { night.error = (error as? NightFailure) == .insufficientStorage ? NightFailure.insufficientStorage.localizedDescription : "The final native chunk could not be saved." } }
        night.pending.removeAll()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        var state = night.error == nil ? "stopped" : "error"
        do { try night.store.writeManifest(night.id, NightManifest(state: state, error: night.error,
            committedChunks: night.chunks, committedFrames: night.committedFrames)) }
        catch { state = "error"; night.error = "Could not mark native recording complete; committed audio can be recovered." }
        let result = NightSnapshot(id: night.id, state: state, chunks: night.chunks, frames: night.committedFrames, error: night.error)
        terminal = result; active = nil
        for reply in night.stopReplies { reply.resolve(result.result) }
        night.stopReplies.removeAll()
    }

    @objc public func status(_ invoke: Invoke) {
        queue.async {
            do { invoke.resolve(try self.snapshot().result) }
            catch { invoke.resolve(self.failed("Could not recover native recording storage.").result) }
        }
    }

    @objc public func stop(_ invoke: Invoke) {
        queue.async {
            self.startRequest = nil
            if let active = self.active {
                let lost = !active.stopping && !active.engine.isRunning
                self.beginStop(active, error: lost ? "Native audio engine was not running at stop. Audio may be incomplete." : nil, reply: invoke)
            }
            else {
                do { invoke.resolve(try self.snapshot().result) }
                catch { invoke.resolve(self.failed("Could not recover native recording storage.").result) }
            }
        }
    }

    @objc public func readChunk(_ invoke: Invoke) {
        do {
            let args = try invoke.parseArgs(ChunkArgs.self)
            queue.async {
                do {
                    let store = try NightStore()
                    guard NightStore.validId(args.sessionId) else { throw NightFailure.invalidId }
                    let count: Int
                    if let active = self.active, active.id == args.sessionId { count = active.chunks }
                    else if let terminal = self.terminal, terminal.id == args.sessionId { count = terminal.chunks }
                    else { count = try store.recover(args.sessionId).chunks }
                    guard args.index >= 0, args.index < count else { throw NightFailure.invalidIndex }
                    let (wav, frames) = try store.read(args.sessionId, index: args.index)
                    invoke.resolve(["wavBase64": wav.base64EncodedString(), "durationMs": NightWav.milliseconds(frames)] as [String: Any?])
                } catch { invoke.reject("Native recording chunk is invalid or unavailable.") }
            }
        } catch { invoke.reject("Invalid native recording chunk arguments.") }
    }

    @objc public func printReport(_ invoke: Invoke) {
        do {
            let args = try invoke.parseArgs(PrintReportArgs.self)
            guard args.html.utf8.count <= 1024 * 1024 else { invoke.reject("Report exceeds size limit"); return }
            DispatchQueue.main.async {
                guard UIApplication.shared.applicationState == .active,
                      UIPrintInteractionController.isPrintingAvailable,
                      let view = self.manager.viewController?.view else { invoke.reject("System printing unavailable"); return }
                let controller = UIPrintInteractionController.shared
                let info = UIPrintInfo(dictionary: nil)
                info.jobName = "XrapaNet report"
                info.outputType = .general
                controller.printInfo = info
                let formatter = UIMarkupTextPrintFormatter(markupText: args.html)
                formatter.perPageContentInsets = UIEdgeInsets(top: 18, left: 18, bottom: 18, right: 18)
                controller.printFormatter = formatter
                let completion: UIPrintInteractionController.CompletionHandler = { _, _, error in
                    controller.printFormatter = nil
                    if error != nil { invoke.reject("System print dialog failed") }
                    else { invoke.resolve([String: Any?]()) }
                }
                let presented: Bool
                if UIDevice.current.userInterfaceIdiom == .pad {
                    let source = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
                    presented = controller.present(from: source, in: view, animated: true, completionHandler: completion)
                } else { presented = controller.present(animated: true, completionHandler: completion) }
                if !presented { controller.printFormatter = nil; invoke.reject("System print dialog unavailable") }
            }
        } catch { invoke.reject("Invalid print report") }
    }

    @objc public func discard(_ invoke: Invoke) {
        do {
            let args = try invoke.parseArgs(SessionArgs.self)
            queue.async {
                do {
                    guard self.active?.id != args.sessionId else { throw NightFailure.captureFailed }
                    let store = try NightStore()
                    try store.discard(args.sessionId)
                    if self.terminal?.id == args.sessionId { self.terminal = nil }
                    invoke.resolve([String: Any?]())
                } catch { invoke.reject("Unable to discard native recording. Stop it first and use a valid session ID.") }
            }
        } catch { invoke.reject("Invalid native recording session arguments.") }
    }
}

@_cdecl("init_plugin_night_recorder")
public func initPlugin() -> Plugin { return ExamplePlugin() }
