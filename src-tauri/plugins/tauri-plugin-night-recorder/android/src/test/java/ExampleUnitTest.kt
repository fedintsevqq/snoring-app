package com.plugin.night_recorder

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

class ExampleUnitTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun wavHeaderAndFinalPartial() {
        val storage = NightStorage(folder.newFolder())
        val id = storage.newSession()
        val part = storage.createChunk(id, 0)
        part.write(ByteArray(32000) { (it % 127).toByte() })
        storage.commit(id, 0, part)
        storage.finish(id, null)
        assertEquals(1, storage.count(id))
        assertEquals(1000L, storage.durationMs(id))
        assertNull(storage.recover(id))
        val bytes = storage.read(id, 0)
        assertEquals(32044, bytes.size)
        val header = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals("RIFF", String(bytes, 0, 4))
        assertEquals(32036, header.getInt(4))
        assertEquals(16000, header.getInt(24))
        assertEquals(32000, header.getInt(40))
        assertEquals(1, header.getShort(22).toInt())
        assertEquals(16, header.getShort(34).toInt())
        storage.discard(id)
        assertNull(storage.existing())
    }

    @Test fun interruptedPartRecoversAndNeverReturnsIncompleteHeader() {
        val root = folder.newFolder()
        val storage = NightStorage(root)
        val id = storage.newSession()
        storage.createChunk(id, 0).use { it.write(ByteArray(SEGMENT_BYTES)) }
        assertEquals(0, storage.count(id))
        assertEquals("recording_interrupted", storage.recover(id))
        assertEquals(1, storage.count(id))
        assertEquals(60000L, storage.durationMs(id))
        assertEquals(SEGMENT_BYTES + 44, storage.read(id, 0).size)
        assertEquals("recording_interrupted", storage.recover(id))
        assertFalse(File(storage.sessionDir(id), "0.part").exists())
    }

    @Test fun oddByteCrashTruncatesOnlyIncompleteSample() {
        val storage = NightStorage(folder.newFolder())
        val id = storage.newSession()
        storage.createChunk(id, 0).use { it.write(byteArrayOf(1, 2, 3)) }
        storage.recover(id)
        assertEquals(46, storage.read(id, 0).size)
    }

    @Test fun emptyAndInvalidPathsRejected() {
        val storage = NightStorage(folder.newFolder())
        val id = storage.newSession()
        storage.createChunk(id, 0).use { }
        storage.recover(id)
        assertEquals(0, storage.count(id))
        for (invalid in listOf("", "../audio", "/tmp/file", id.uppercase())) {
            assertTrue(runCatching { storage.sessionDir(invalid) }.isFailure)
        }
        assertTrue(runCatching { storage.read(id, MAX_CHUNKS) }.isFailure)
        assertTrue(runCatching { storage.read(id, -1) }.isFailure)
    }
}
