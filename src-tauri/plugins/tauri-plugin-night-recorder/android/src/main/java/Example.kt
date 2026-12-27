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
internal object NightStorageBudget {
    private const val reserve = 128L * 1024 * 1024
    private const val chunk = SEGMENT_BYTES * 1L + HEADER_BYTES
    // Conservative import allowance includes IDB overhead. Existing native bytes
    // occupy physical storage already; reserve only their second copy.
    fun requiredForNext(index: Int): Long = reserve + chunk + ((chunk * (index + 1) * 11 + 9) / 10)
    fun requiredAfterWrite(index: Int, payload: Int): Long = reserve + (((chunk * index + payload + HEADER_BYTES) * 11 + 9) / 10)
}
internal class NightStorage(private val root: File, private val capacity: (File) -> Long? = { runCatching { it.usableSpace }.getOrNull() }) {
    private fun admits(dir: File, required: Long): Boolean = (runCatching { capacity(dir) }.getOrNull() ?: -1L) >= required

    // The plugin calls recover before exposing a terminal session. Retain its
    // validated prefix so count/read/duration cannot expose corrupt suffixes.
    private var recoveredPrefix: Pair<String, Int>? = null

    // java.io works on the plugin's Android API 21 minimum. Canonicalize the
    // parent first (Android may alias /data/user paths), then reject a child
    // whose resolved path leaves its exact expected slot.
    private fun directChild(file: File, parent: File): Boolean = runCatching {
        val expected = File(parent.canonicalFile, file.name)
        expected.canonicalFile == expected.absoluteFile
    }.getOrDefault(false)
    private fun safeDirectory(): Boolean =
        root.absoluteFile.parentFile?.let { directChild(root, it) } == true
    private fun regularChild(file: File): Boolean =
        file.parentFile?.let { directChild(file, it) } == true && file.isFile

    fun sessionDir(id: String): File {
        require(runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)) {
            "invalid_session"
        }
        val dir = File(root, id)
        check(safeDirectory() && directChild(dir, root)) { "invalid_directory" }
        return dir
    }
    fun newSession(): String {
        check(safeDirectory()) { "invalid_directory" }
        check(root.mkdirs() || root.isDirectory)
        check(admits(root, NightStorageBudget.requiredForNext(0))) { "insufficient_storage" }
        val id = UUID.randomUUID().toString()
        check(sessionDir(id).mkdir())
        return id
    }
    fun existing(): String? = if (!safeDirectory()) null else root.listFiles()?.filter {
        it.isDirectory && runCatching { sessionDir(it.name) == it }.getOrDefault(false)
    }?.maxByOrNull { it.lastModified() }?.name
    private fun chunkFile(id: String, index: Int, ext: String): File {
        require(index in 0 until MAX_CHUNKS) { "invalid_index" }
        return File(sessionDir(id), "$index.$ext")
    }
    fun createChunk(id: String, index: Int): RandomAccessFile {
        check(admits(sessionDir(id), NightStorageBudget.requiredForNext(index))) { "insufficient_storage" }
        val part = chunkFile(id, index, "part")
        // Atomic exclusive creation rejects existing or dangling links,
        // instead of opening a path that might refer outside this session.
        check(directChild(part, sessionDir(id)) && part.createNewFile()) { "invalid_chunk" }
        return RandomAccessFile(part, "rw").apply {
            write(header(0))
        }
    }
    fun commit(id: String, index: Int, file: RandomAccessFile): Boolean {
        val part = chunkFile(id, index, "part")
        val bytes = try {
            check(regularChild(part)) { "invalid_chunk" }
            val n = ((file.length() - HEADER_BYTES).coerceIn(0, SEGMENT_BYTES.toLong()) / 2 * 2).toInt()
            file.setLength((HEADER_BYTES + n).toLong())
            file.seek(0)
            file.write(header(n))
            file.fd.sync()
            n
        } finally { file.close() }
        // The PCM is already on disk. A low-capacity check must not prevent
        // in-place header finalization/rename or make its valid bytes inaccessible.
        val safe = admits(sessionDir(id), NightStorageBudget.requiredAfterWrite(index, bytes))
        if (bytes == 0) {
            check(part.delete() || !part.exists())
        } else {
            val target = chunkFile(id, index, "wav")
            check(directChild(target, sessionDir(id)) && !target.exists() && part.renameTo(target)) { "commit_failed" }
        }
        return safe
    }
    private fun committedCount(id: String): Int {
        var i = 0
        while (i < MAX_CHUNKS && regularChild(chunkFile(id, i, "wav"))) i++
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
        check(regularChild(file)) { "invalid_wav" }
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
        // A fresh exclusive temporary file cannot be a preexisting symlink.
        // Rename replaces the marker itself, never writes through its target.
        val part = File.createTempFile("finished-", ".part", dir)
        try {
            RandomAccessFile(part, "rw").use {
                it.setLength(0)
                it.write((error ?: "stopped").toByteArray(Charsets.UTF_8))
                it.fd.sync()
            }
            check(part.renameTo(File(dir, "finished"))) { "status_commit_failed" }
        } finally {
            if (part.exists()) part.delete()
        }
    }
    fun recover(id: String): String? {
        val dir = sessionDir(id)
        recoveredPrefix = null
        val marker = File(dir, "finished")
        val trustedMarker = regularChild(marker)
        // A corrupt status file describes the session, not the audio. Bound
        // the read and reject malformed status without hiding committed data.
        val state = if (trustedMarker) runCatching {
            RandomAccessFile(marker, "r").use { input ->
                val length = input.length()
                if (length !in 1L..128L) null else {
                    val bytes = ByteArray(length.toInt())
                    input.readFully(bytes)
                    String(bytes, Charsets.UTF_8).takeUnless { it.isBlank() }
                }
            }
        }.getOrNull() else null
        var priorError = when {
            state == "stopped" -> null
            state != null -> state
            !directChild(marker, dir) || marker.exists() -> "recording_interrupted_invalid_marker"
            else -> "recording_interrupted"
        }
        var retryPartial = false
        if (state == null) {
            val index = committedCount(id)
            if (index < MAX_CHUNKS) {
                val part = chunkFile(id, index, "part")
                if (!directChild(part, dir) || (part.exists() && !regularChild(part))) {
                    priorError = "recording_interrupted_invalid_chunk"
                } else if (regularChild(part)) {
                    // A failed sync/rename is retryable. Even if the latest
                    // segment cannot be committed today, validate the prefix.
                    // Never write a terminal marker while a partial commit is pending.
                    try { commit(id, index, RandomAccessFile(part, "rw")) }
                    catch (_: Exception) {
                        priorError = "recording_interrupted_partial_commit_failed"
                        retryPartial = true
                    }
                }
            }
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
                check(regularChild(file)) { "invalid_wav" }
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
        if (!retryPartial && (!trustedMarker || error != priorError)) runCatching { finish(id, error) }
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

    /** PendingIntent delivery can lag behind a completed/discarded session. */
    fun requestNotificationStop(sessionId: String?): Boolean = synchronized(this) {
        val current = active
        if (sessionId == null || current == null || current.id != sessionId ||
            current.finished.count == 0L) return@synchronized false
        current.stopRequested = true
        true
    }
}
