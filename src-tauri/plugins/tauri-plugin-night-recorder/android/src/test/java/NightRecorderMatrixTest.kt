package com.plugin.night_recorder

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

/** Every parameter is an independently reported contract case using a new temp root.
 * No Android service, real microphone, app data, or network is used. */
@RunWith(Parameterized::class)
class NightRecorderMatrixTest(
    private val description: String,
    private val action: (File) -> Unit
) {
    @get:Rule val folder = TemporaryFolder()

    @Test fun contract() = action(folder.newFolder())

    companion object {
        private fun withSession(root: File, test: (NightStorage, String) -> Unit) {
            val storage = NightStorage(root)
            test(storage, storage.newSession())
        }
        private fun pcm(size: Int) = ByteArray(size) { ((it * 37 + 13) % 256).toByte() }
        private fun commit(storage: NightStorage, id: String, index: Int, bytes: ByteArray) {
            val part = storage.createChunk(id, index)
            part.write(bytes)
            storage.commit(id, index, part)
        }
        private fun littleInt(wav: ByteArray, index: Int) =
            ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN).getInt(index)
        private fun littleShort(wav: ByteArray, index: Int) =
            ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN).getShort(index).toInt()
        private fun assertCanonical(wav: ByteArray, payload: ByteArray) {
            assertEquals(44 + payload.size, wav.size)
            assertEquals("RIFF", String(wav, 0, 4, Charsets.US_ASCII))
            assertEquals("WAVE", String(wav, 8, 4, Charsets.US_ASCII))
            assertEquals("fmt ", String(wav, 12, 4, Charsets.US_ASCII))
            assertEquals("data", String(wav, 36, 4, Charsets.US_ASCII))
            assertEquals(36 + payload.size, littleInt(wav, 4))
            assertEquals(16, littleInt(wav, 16))
            assertEquals(1, littleShort(wav, 20))
            assertEquals(1, littleShort(wav, 22))
            assertEquals(16_000, littleInt(wav, 24))
            assertEquals(32_000, littleInt(wav, 28))
            assertEquals(2, littleShort(wav, 32))
            assertEquals(16, littleShort(wav, 34))
            assertEquals(payload.size, littleInt(wav, 40))
            assertArrayEquals(payload, wav.copyOfRange(44, wav.size))
        }

        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun cases(): List<Array<Any>> {
            val cases = mutableListOf<Array<Any>>()
            fun add(name: String, test: (File) -> Unit) { cases.add(arrayOf(name, test)) }

            // Distinct sample, millisecond, second, and segmentation boundaries.
            for (size in listOf(2, 30, 32, 34, 31_998, 32_000, 32_002, SEGMENT_BYTES - 2, SEGMENT_BYTES)) {
                add("PCM roundtrip and measured duration at $size payload bytes") { root ->
                    withSession(root) { storage, id ->
                        val payload = pcm(size)
                        commit(storage, id, 0, payload)
                        assertCanonical(storage.read(id, 0), payload)
                        assertEquals(size.toLong() / 32, storage.durationMs(id))
                        assertEquals(1, storage.count(id))
                        assertFalse(File(storage.sessionDir(id), "0.part").exists())
                    }
                }
            }

            for ((name, size) in listOf(
                "negative" to -2, "odd" to 1, "odd near limit" to SEGMENT_BYTES - 1,
                "over limit" to SEGMENT_BYTES + 2, "integer max" to Int.MAX_VALUE
            )) add("Header rejects $name PCM size") { _ ->
                assertThrows(IllegalArgumentException::class.java) { NightStorage.header(size) }
            }

            // Tamper each semantically distinct RIFF header field, not arbitrary padding.
            for ((name, offset) in listOf(
                "RIFF signature" to 0, "RIFF size" to 4, "WAVE signature" to 8,
                "format tag" to 20, "channel count" to 22, "sample rate" to 24,
                "byte rate" to 28, "block alignment" to 32, "bits per sample" to 34,
                "data tag" to 36, "data length" to 40
            )) add("Committed WAV rejects corrupted $name") { root ->
                withSession(root) { storage, id ->
                    val bytes = pcm(64)
                    commit(storage, id, 0, bytes)
                    RandomAccessFile(File(storage.sessionDir(id), "0.wav"), "rw").use {
                        it.seek(offset.toLong())
                        val old = it.readUnsignedByte()
                        it.seek(offset.toLong()); it.write(old xor 1)
                    }
                    assertThrows(IllegalStateException::class.java) { storage.read(id, 0) }
                }
            }

            for ((name, id) in listOf(
                "parent traversal" to "../outside", "absolute Unix path" to "/etc/passwd",
                "Windows drive" to "C:\\test", "embedded slash" to "00000000-0000-0000-0000-000000000000/..",
                "empty" to "", "whitespace" to " ", "uppercase" to "ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB",
                "unhyphenated" to "abcdefabcdefabcdefabcdefabcdefab", "short groups" to "1-1-1-1-1",
                "suffix" to "00000000-0000-0000-0000-000000000000.wav"
            )) add("Reject $name session ID") { root ->
                val storage = NightStorage(root)
                assertThrows(IllegalArgumentException::class.java) { storage.sessionDir(id) }
                assertThrows(IllegalArgumentException::class.java) { storage.discard(id) }
                assertNull(storage.existing())
            }

            for (index in listOf(-1, MAX_CHUNKS, Int.MIN_VALUE, Int.MAX_VALUE)) {
                add("Reject chunk index $index before creating a file") { root ->
                    withSession(root) { storage, id ->
                        assertThrows(IllegalArgumentException::class.java) { storage.createChunk(id, index) }
                        assertThrows(IllegalArgumentException::class.java) { storage.read(id, index) }
                        assertTrue(storage.sessionDir(id).listFiles()!!.isEmpty())
                    }
                }
            }

            add("Empty PCM header is only an uncommitted placeholder") { root ->
                withSession(root) { storage, id ->
                    val file = storage.createChunk(id, 0)
                    assertEquals(44L, file.length())
                    storage.commit(id, 0, file)
                    assertEquals(0, storage.count(id))
                    assertFalse(File(storage.sessionDir(id), "0.part").exists())
                }
            }
            add("Oversized interrupted partial is truncated to one bounded segment") { root ->
                withSession(root) { storage, id ->
                    val original = pcm(SEGMENT_BYTES + 2)
                    storage.createChunk(id, 0).use { it.write(original) }
                    assertEquals("recording_interrupted", storage.recover(id))
                    assertCanonical(storage.read(id, 0), original.copyOf(SEGMENT_BYTES))
                }
            }
            add("Recovery preserves a committed segment and final partial in chronological order") { root ->
                withSession(root) { storage, id ->
                    commit(storage, id, 0, pcm(SEGMENT_BYTES))
                    val final = pcm(32_001)
                    storage.createChunk(id, 1).use { it.write(final) }
                    assertEquals("recording_interrupted", storage.recover(id))
                    assertEquals(2, storage.count(id))
                    assertEquals(61_000L, storage.durationMs(id))
                    assertCanonical(storage.read(id, 1), final.copyOf(32_000))
                }
            }
            add("Repeated interrupted recovery is idempotent and preserves committed bytes") { root ->
                withSession(root) { storage, id ->
                    storage.createChunk(id, 0).use { it.write(pcm(64)) }
                    assertEquals("recording_interrupted", storage.recover(id))
                    val bytes = storage.read(id, 0)
                    assertEquals("recording_interrupted", storage.recover(id))
                    assertArrayEquals(bytes, storage.read(id, 0))
                    assertEquals(1, storage.count(id))
                }
            }
            add("Duplicate commit cannot overwrite an already exposed chunk") { root ->
                withSession(root) { storage, id ->
                    val original = pcm(64)
                    commit(storage, id, 0, original)
                    val duplicate = storage.createChunk(id, 0)
                    duplicate.write(ByteArray(128))
                    assertThrows(IllegalStateException::class.java) { storage.commit(id, 0, duplicate) }
                    assertCanonical(storage.read(id, 0), original)
                }
            }
            add("Missing chunk exposes contiguous prefix only") { root ->
                withSession(root) { storage, id ->
                    commit(storage, id, 0, pcm(SEGMENT_BYTES))
                    commit(storage, id, 2, pcm(64))
                    assertEquals(1, storage.count(id))
                    assertEquals(60_000L, storage.durationMs(id))
                    assertThrows(IllegalArgumentException::class.java) { storage.read(id, 2) }
                    assertTrue(File(storage.sessionDir(id), "2.wav").isFile)
                }
            }
            add("Stopped marker must not hide a missing committed chunk") { root ->
                withSession(root) { storage, id ->
                    commit(storage, id, 0, pcm(SEGMENT_BYTES))
                    commit(storage, id, 2, pcm(64))
                    storage.finish(id, null)
                    val error = storage.recover(id)
                    assertNotNull("A gapped stopped recording is incomplete", error)
                    assertEquals(1, storage.count(id))
                    assertEquals(60_000L, storage.durationMs(id))
                    assertTrue(File(storage.sessionDir(id), "2.wav").exists())
                    assertEquals(error, storage.recover(id))
                }
            }
            add("Stopped marker must not hide corruption of a committed WAV") { root ->
                withSession(root) { storage, id ->
                    val prefix = pcm(SEGMENT_BYTES)
                    commit(storage, id, 0, prefix)
                    commit(storage, id, 1, pcm(64))
                    storage.finish(id, null)
                    val corrupt = File(storage.sessionDir(id), "1.wav")
                    RandomAccessFile(corrupt, "rw").use { it.seek(0); it.write(0) }
                    assertNotNull("A corrupt stopped recording is incomplete", storage.recover(id))
                    assertEquals(1, storage.count(id))
                    assertEquals(60_000L, storage.durationMs(id))
                    assertCanonical(storage.read(id, 0), prefix)
                    assertThrows(IllegalArgumentException::class.java) { storage.read(id, 1) }
                    assertTrue(corrupt.isFile)
                }
            }
            add("Clean stop marker does not fabricate a chunk or duration") { root ->
                withSession(root) { storage, id ->
                    storage.finish(id, null)
                    assertNull(storage.recover(id))
                    assertEquals(0, storage.count(id))
                    assertEquals(0L, storage.durationMs(id))
                }
            }
            add("Explicit terminal error survives recovery") { root ->
                withSession(root) { storage, id ->
                    storage.finish(id, "microphone_interrupted")
                    assertEquals("microphone_interrupted", storage.recover(id))
                    assertEquals("microphone_interrupted", storage.recover(id))
                }
            }
            add("Overlong terminal marker is rejected without hiding valid audio") { root ->
                withSession(root) { storage, id ->
                    val payload = pcm(64)
                    commit(storage, id, 0, payload)
                    File(storage.sessionDir(id), "finished").writeText("x".repeat(129))
                    assertEquals("recording_interrupted_invalid_marker", storage.recover(id))
                    assertEquals(1, storage.count(id))
                    assertEquals(2L, storage.durationMs(id))
                    assertCanonical(storage.read(id, 0), payload)
                }
            }
            add("Discard is idempotent and touches only allocated session directory") { root ->
                withSession(root) { storage, id ->
                    val sentinel = File(root, "unrelated.txt").apply { writeText("synthetic sentinel") }
                    commit(storage, id, 0, pcm(64))
                    storage.discard(id)
                    storage.discard(id)
                    assertFalse(storage.sessionDir(id).exists())
                    assertEquals("synthetic sentinel", sentinel.readText())
                }
            }
            add("Discovery ignores noncanonical directory names") { root ->
                val storage = NightStorage(root)
                File(root, "not-a-session").mkdir()
                File(root, UUID.randomUUID().toString()).writeText("not a directory")
                assertNull(storage.existing())
            }
            add("Fresh IDs are canonical and storage stays in the supplied private root") { root ->
                withSession(root) { storage, id ->
                    assertEquals(UUID.fromString(id).toString(), id)
                    assertEquals(root.canonicalFile, storage.sessionDir(id).canonicalFile.parentFile)
                    assertEquals(id, storage.existing())
                }
            }
            add("Fresh session has no signal, terminal error, or completed latch") { _ ->
                val session = NightSession(UUID.randomUUID().toString())
                assertFalse(session.recording)
                assertFalse(session.stopRequested)
                assertNull(session.error)
                assertEquals(0, session.chunks)
                assertEquals(0L, session.bytes)
                assertEquals(1L, session.started.count)
                assertEquals(1L, session.finished.count)
            }
            return cases
        }
    }
}
