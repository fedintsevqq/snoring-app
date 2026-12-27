package com.plugin.night_recorder

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.CountDownLatch

internal const val SAMPLE_RATE = 16000
internal const val SEGMENT_BYTES = SAMPLE_RATE * 2 * 60
internal const val MAX_CHUNKS = 12 * 60
internal const val HEADER_BYTES = 44

/** No Android or WebView dependency: file format and recovery can be JVM-tested. */
internal class NightStorage(private val root: File) {
    // The plugin calls recover before exposing a terminal session. Retain its
    // validated prefix so count/read/duration cannot expose corrupt suffixes.
    private var recoveredPrefix: Pair<String, Int>? = null
    fun sessionDir(id: String): File {
        require(runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)) {
            "invalid_session"
        }
        return File(root, id)
    }
    fun newSession(): String {
        check(root.mkdirs() || root.isDirectory)
        check(root.usableSpace > 20L * 1024 * 1024) { "insufficient_storage" }
        val id = UUID.randomUUID().toString()
        check(sessionDir(id).mkdir())
        return id
    }
    fun existing(): String? = root.listFiles()?.filter {
        it.isDirectory && runCatching { sessionDir(it.name) == it }.getOrDefault(false)
    }?.maxByOrNull { it.lastModified() }?.name
    private fun chunkFile(id: String, index: Int, ext: String): File {
        require(index in 0 until MAX_CHUNKS) { "invalid_index" }
        return File(sessionDir(id), "$index.$ext")
    }
    fun createChunk(id: String, index: Int): RandomAccessFile {
        check(sessionDir(id).usableSpace > 20L * 1024 * 1024) { "insufficient_storage" }
        return RandomAccessFile(chunkFile(id, index, "part"), "rw").apply {
            check(length() == 0L)
            write(header(0))
        }
    }
    fun commit(id: String, index: Int, file: RandomAccessFile) {
        val part = chunkFile(id, index, "part")
        val bytes = try {
            val n = ((file.length() - HEADER_BYTES).coerceIn(0, SEGMENT_BYTES.toLong()) / 2 * 2).toInt()
            file.setLength((HEADER_BYTES + n).toLong())
            file.seek(0)
            file.write(header(n))
            file.fd.sync()
            n
        } finally { file.close() }
        if (bytes == 0) {
            check(part.delete() || !part.exists())
        } else {
            val target = chunkFile(id, index, "wav")
            check(!target.exists() && part.renameTo(target)) { "commit_failed" }
        }
    }
    private fun committedCount(id: String): Int {
        var i = 0
        while (i < MAX_CHUNKS && chunkFile(id, i, "wav").isFile) i++
        return i
    }
    fun count(id: String): Int =
        recoveredPrefix?.takeIf { it.first == id }?.second ?: committedCount(id)
    fun durationMs(id: String): Long {
        val c = count(id)
        if (c == 0) return 0
        return (0 until c).sumOf { payloadSize(chunkFile(id, it, "wav")).toLong() } / 32
    }
    fun read(id: String, index: Int): ByteArray {
        require(index in 0 until count(id)) { "unknown_chunk" }
        val file = chunkFile(id, index, "wav")
        val n = payloadSize(file)
        return RandomAccessFile(file, "r").use { input ->
            val bytes = ByteArray(HEADER_BYTES + n)
            input.readFully(bytes)
            check(bytes.copyOfRange(0, HEADER_BYTES).contentEquals(header(n))) {"invalid_wav"}
            bytes
        }
    }
    fun finish(id: String, error: String?) {
        val dir = sessionDir(id)
        val part = File(dir, "finished.part")
        RandomAccessFile(part, "rw").use {
            it.setLength(0)
            it.write((error ?: "stopped").toByteArray(Charsets.UTF_8))
            it.fd.sync()
        }
        check(part.renameTo(File(dir, "finished"))) { "status_commit_failed" }
    }
    fun recover(id: String): String? {
        val dir = sessionDir(id)
        recoveredPrefix = null
        val marker = File(dir, "finished")
        val priorError = if (marker.isFile) {
            require(marker.length() <= 128) { "invalid_status" }
            marker.readText().takeUnless { it == "stopped" }
        } else {
            val index = committedCount(id)
            if (index < MAX_CHUNKS) {
                val part = chunkFile(id, index, "part")
                if (part.isFile) commit(id, index, RandomAccessFile(part, "rw"))
            }
            "recording_interrupted"
        }

        // Validate lengths and canonical WAV headers, even after a clean
        // stop. Header-only reads bound memory independently of night length.
        // A later chunk after a short final segment is not a continuous prefix.
        val physicalCount = committedCount(id)
        var valid = 0
        var previousWasFull = true
        while (valid < physicalCount && previousWasFull) {
            val file = chunkFile(id, valid, "wav")
            val payload = runCatching {
                val size = payloadSize(file)
                RandomAccessFile(file, "r").use { input ->
                    val actual = ByteArray(HEADER_BYTES)
                    input.readFully(actual)
                    check(actual.contentEquals(header(size))) { "invalid_wav" }
                }
                size
            }.getOrNull() ?: break
            valid++
            previousWasFull = payload == SEGMENT_BYTES
        }

        val wavFiles = dir.listFiles()?.count { it.name.endsWith(".wav") }
            ?: error("storage_unavailable")
        recoveredPrefix = id to valid
        val error = if (valid != wavFiles) "recording_interrupted_invalid_chunk" else priorError
        // Do not remove evidence or valid prefix on corruption. A failed
        // manifest update must not hide the recoverable audio either.
        if (!marker.isFile || error != priorError) runCatching { finish(id, error) }
        return error
    }
    fun discard(id: String) {
        val dir = sessionDir(id)
        if (!dir.exists()) return
        // This directory is application-owned, and only contains known flat files.
        val files = dir.listFiles() ?: error("discard_failed")
        check(files.all { it.isFile && it.delete() } && dir.delete()) { "discard_failed" }
        if (recoveredPrefix?.first == id) recoveredPrefix = null
    }
    private fun payloadSize(file: File): Int {
        val n = file.length() - HEADER_BYTES
        require(n in 2L..SEGMENT_BYTES.toLong() && n % 2 == 0L) { "invalid_wav" }
        return n.toInt()
    }
    companion object {
        fun header(n: Int): ByteArray {
            require(n in 0..SEGMENT_BYTES && n % 2 == 0)
            return ByteBuffer.allocate(HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN).apply {
                put("RIFF".toByteArray(Charsets.US_ASCII))
                putInt(36 + n)
                put("WAVEfmt ".toByteArray(Charsets.US_ASCII))
                putInt(16); putShort(1); putShort(1); putInt(SAMPLE_RATE)
                putInt(SAMPLE_RATE * 2); putShort(2); putShort(16)
                put("data".toByteArray(Charsets.US_ASCII)); putInt(n)
            }.array()
        }
    }
}
internal class NightSession(val id: String) {
    @Volatile var stopRequested = false
    @Volatile var recording = false
    @Volatile var error: String? = null
    @Volatile var chunks = 0
    @Volatile var bytes = 0L
    val started = CountDownLatch(1)
    val finished = CountDownLatch(1)
}

internal object NightState {
    @Volatile var active: NightSession? = null
}
