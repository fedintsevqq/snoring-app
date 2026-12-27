package com.plugin.night_recorder

import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Secondary boundary contracts: all files belong to the test's temp root. */
class NightStorageBoundaryTests {
    @get:Rule val folder = TemporaryFolder()
    private fun session(test: (NightStorage, String, File) -> Unit) {
        val root = folder.newFolder()
        val storage = NightStorage(root)
        test(storage, storage.newSession(), root)
    }
    private fun commit(storage: NightStorage, id: String, index: Int, size: Int) {
        val file = storage.createChunk(id, index)
        file.write(ByteArray(size) { (it % 113).toByte() })
        storage.commit(id, index, file)
    }

    @Test fun admissionReservesBothCopiesAndUnknownCapacityStops() {
        var space: Long? = 0
        val root = folder.newFolder()
        val storage = NightStorage(root) { space }
        val bound = NightStorageBudget.requiredForNext(0)
        space = bound - 1
        assertTrue(runCatching { storage.newSession() }.isFailure)
        space = null
        assertTrue(runCatching { storage.newSession() }.isFailure)
        space = bound
        val id = storage.newSession()
        val file = storage.createChunk(id, 0)
        file.write(ByteArray(SEGMENT_BYTES))
        space = 0 // Other applications consumed reserve while capture was active.
        assertFalse(storage.commit(id, 0, file))
        assertTrue(File(storage.sessionDir(id), "0.wav").isFile)
        assertTrue(runCatching { storage.createChunk(id, 1) }.isFailure)
        storage.finish(id, "insufficient_storage")
        assertNotNull(storage.recover(id))
        assertEquals(1, storage.count(id))
        assertEquals(60_000L, storage.durationMs(id))
        assertTrue(NightStorageBudget.requiredForNext(1) > bound)
    }

    @Test fun shortNonfinalChunkCannotAuthenticateLaterAudio() = session { storage, id, _ ->
        commit(storage, id, 0, 64)
        commit(storage, id, 1, 128)
        storage.finish(id, null)
        assertNotNull(storage.recover(id))
        assertEquals(1, storage.count(id))
        assertEquals(2L, storage.durationMs(id))
        assertTrue(File(storage.sessionDir(id), "1.wav").isFile)
    }

    @Test fun invalidChunkAtIndexZeroLeavesNoExposedDuration() = session { storage, id, _ ->
        commit(storage, id, 0, 64)
        RandomAccessFile(File(storage.sessionDir(id), "0.wav"), "rw").use { it.setLength(45) }
        assertNotNull(storage.recover(id))
        assertEquals(0, storage.count(id))
        assertEquals(0L, storage.durationMs(id))
        assertTrue(File(storage.sessionDir(id), "0.wav").isFile)
    }

    @Test fun overLimitCommittedSuffixIsNotExposed() = session { storage, id, _ ->
        commit(storage, id, 0, SEGMENT_BYTES)
        commit(storage, id, 1, 64)
        RandomAccessFile(File(storage.sessionDir(id), "1.wav"), "rw").use { it.setLength((HEADER_BYTES + SEGMENT_BYTES + 2).toLong()) }
        assertNotNull(storage.recover(id))
        assertEquals(1, storage.count(id))
        assertThrows(IllegalArgumentException::class.java) { storage.read(id, 1) }
    }

    @Test fun lastLegalIndexCanBeCommittedButAStandaloneSuffixIsNotRecoverable() = session { storage, id, _ ->
        commit(storage, id, MAX_CHUNKS - 1, 64)
        assertEquals(0, storage.count(id))
        assertNotNull(storage.recover(id))
        assertEquals(0, storage.count(id))
        assertTrue(File(storage.sessionDir(id), "${MAX_CHUNKS - 1}.wav").isFile)
    }

    @Test fun invalidWavFilenameDoesNotBecomeAChunk() = session { storage, id, _ ->
        commit(storage, id, 0, 64)
        File(storage.sessionDir(id), "not-a-chunk.wav").writeBytes(byteArrayOf(1,2,3))
        storage.finish(id, null)
        assertNotNull(storage.recover(id))
        assertEquals(1, storage.count(id))
        assertTrue(File(storage.sessionDir(id), "not-a-chunk.wav").exists())
    }

    @Test fun failedMarkerWriteDoesNotHideCommittedAudio() = session { storage, id, _ ->
        commit(storage, id, 0, 64)
        File(storage.sessionDir(id), "finished").mkdir()
        val error = storage.recover(id)
        assertEquals("recording_interrupted_invalid_marker", error)
        assertEquals(1, storage.count(id))
        assertEquals(64 + HEADER_BYTES, storage.read(id, 0).size)
    }

    @Test fun maxLengthTerminalErrorRemainsReadable() = session { storage, id, _ ->
        val message = "x".repeat(128)
        storage.finish(id, message)
        assertEquals(message, storage.recover(id))
    }

    @Test fun blankTerminalMarkerNeedsAnExplicitNonblankError() = session { storage, id, _ ->
        commit(storage, id, 0, 64)
        File(storage.sessionDir(id), "finished").writeText("")
        val error = storage.recover(id)
        assertFalse("Empty malformed marker must report an actionable error", error.isNullOrBlank())
        assertEquals(1, storage.count(id))
    }

    @Test fun reopeningStorageRevalidatesPrefixAfterCorruption() = session { storage, id, root ->
        commit(storage, id, 0, SEGMENT_BYTES)
        commit(storage, id, 1, 64)
        storage.finish(id, null)
        assertNull(storage.recover(id))
        RandomAccessFile(File(storage.sessionDir(id), "1.wav"), "rw").use { it.setLength(44) }
        val restarted = NightStorage(root)
        assertNotNull(restarted.recover(id))
        assertEquals(1, restarted.count(id))
        assertEquals(60_000L, restarted.durationMs(id))
    }

    @Test fun symlinkWavMustNotExposeUnrelatedSyntheticAudio() = session { storage, id, root ->
        val outside = File(root, "unrelated.wav")
        val payload = byteArrayOf(1,2,3,4)
        val bytes = NightStorage.header(payload.size) + payload
        outside.writeBytes(bytes)
        Files.createSymbolicLink(File(storage.sessionDir(id), "0.wav").toPath(), outside.toPath())
        assertNotNull("Symlink chunk must be refused", storage.recover(id))
        assertEquals(0, storage.count(id))
        assertTrue(runCatching { storage.read(id, 0) }.isFailure)
        assertArrayEquals(bytes, outside.readBytes())
    }

    @Test fun terminalMarkerSymlinkDoesNotReadAnUnrelatedSyntheticFile() = session { storage, id, root ->
        val outside = File(root, "unrelated.txt").apply { writeText("stopped") }
        Files.createSymbolicLink(File(storage.sessionDir(id), "finished").toPath(), outside.toPath())
        assertNotNull("Terminal marker must be a regular in-session file", storage.recover(id))
        assertEquals("stopped", outside.readText())
    }

    @Test fun failedPartialCommitStillExposesValidPrefixAndRemainsRetryable() = session { storage, id, root ->
        commit(storage, id, 0, SEGMENT_BYTES)
        storage.createChunk(id, 1).use { it.write(ByteArray(64) { 37 }) }
        val blockedTarget = File(storage.sessionDir(id), "1.wav").apply { mkdir() }
        // Deterministic rename failure, analogous to I/O/storage failure while
        // recovering the interrupted segment. The full prefix is still valid.
        assertNotNull(storage.recover(id))
        assertEquals(1, storage.count(id))
        assertEquals(60_000L, storage.durationMs(id))
        assertEquals(HEADER_BYTES + SEGMENT_BYTES, storage.read(id, 0).size)
        assertTrue(File(storage.sessionDir(id), "1.part").isFile)
        assertFalse(File(storage.sessionDir(id), "finished").exists())
        assertTrue(blockedTarget.delete())
        // The next process can recover the same previously unreadable segment.
        val restarted = NightStorage(root)
        assertNotNull(restarted.recover(id))
        assertEquals(2, restarted.count(id))
        assertEquals(60_002L, restarted.durationMs(id))
        assertArrayEquals(ByteArray(64) { 37 }, restarted.read(id, 1).copyOfRange(HEADER_BYTES, HEADER_BYTES + 64))
    }

    @Test fun staleOrMalformedNotificationCannotStopReplacementSession() {
        synchronized(NightState) {
            val previous = NightState.active
            try {
                val first = NightSession(UUID.randomUUID().toString())
                val second = NightSession(UUID.randomUUID().toString())
                NightState.active = first
                first.finished.countDown()
                assertFalse(NightState.requestNotificationStop(first.id))
                NightState.active = second
                // Simulate delayed delivery of the old notification after restart.
                assertFalse(NightState.requestNotificationStop(first.id))
                assertFalse(NightState.requestNotificationStop(null))
                assertFalse(second.stopRequested)
                assertTrue(NightState.requestNotificationStop(second.id))
                assertTrue(second.stopRequested)
                NightState.active = null
                assertFalse(NightState.requestNotificationStop(second.id))
            } finally { NightState.active = previous }
        }
    }

    @Test fun callbackCompletionLatchesPublishTerminalStateAcrossThreads() {
        val session = NightSession(UUID.randomUUID().toString())
        val entered = CountDownLatch(1)
        val worker = Thread {
            session.recording = true
            session.started.countDown()
            entered.countDown()
            // Simulated callback completion, no native capture.
            session.bytes = 32_000
            session.chunks = 1
            session.error = "microphone_interrupted"
            session.recording = false
            session.finished.countDown()
            session.finished.countDown()
        }
        worker.start()
        try {
            assertTrue(entered.await(2, TimeUnit.SECONDS))
            assertTrue(session.started.await(2, TimeUnit.SECONDS))
            assertTrue(session.finished.await(2, TimeUnit.SECONDS))
            assertEquals(0L, session.finished.count)
            assertEquals(32_000L, session.bytes)
            assertEquals(1, session.chunks)
            assertFalse(session.recording)
            assertEquals("microphone_interrupted", session.error)
        } finally { worker.join(2_000) }
        assertFalse(worker.isAlive)
    }
}
