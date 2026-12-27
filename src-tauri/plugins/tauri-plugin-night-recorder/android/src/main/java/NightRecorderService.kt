package com.plugin.night_recorder

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.Process
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.io.RandomAccessFile

class NightRecorderService : Service() {
    @Volatile private var worker: Thread? = null
    @Volatile private var session: NightSession? = null
    @Volatile private var liveAudio: AudioRecord? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            val active = NightState.active
            NightState.requestNotificationStop(intent.getStringExtra(EXTRA_SESSION))
            // A stale notification must not cancel an active or queued start.
            if (worker == null && (active == null || active.finished.count == 0L)) stopSelf(startId)
            return START_NOT_STICKY
        }
        val requested = NightState.active
        if (intent?.action != ACTION_START || requested == null ||
            requested.id != intent.getStringExtra(EXTRA_SESSION) || worker != null) {
            if (worker == null) stopSelf()
            return START_NOT_STICKY
        }
        session = requested
        try {
            val notification = makeNotification(requested.id)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            worker = Thread({ capture(requested) }, "night-recorder")
            worker?.start()
        } catch (_: Exception) {
            finish(requested, "foreground_start_failed")
        }
        return START_NOT_STICKY
    }

    private fun makeNotification(sessionId: String): Notification {
        val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(
                CHANNEL, "Night microphone recording", NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Visible while audio is recorded locally"
                setShowBadge(false)
            })
        }
        val stop = PendingIntent.getService(this, 1, Intent(this, NightRecorderService::class.java)
            .setAction(ACTION_STOP)
            // Extras don't contribute to PendingIntent identity: bind the
            // immutable action to this session using unique intent data too.
            .setData(Uri.fromParts("night-recorder", sessionId, null))
            .putExtra(EXTRA_SESSION, sessionId), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("ХрапаНет: запись звука")
            .setContentText("Микрофон включён. Звук сохраняется только на устройстве.")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(android.R.drawable.ic_media_pause, "Остановить", stop)
            .build()
    }

    private fun capture(s: NightSession) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val storage = NightStorage(File(noBackupFilesDir, "night-recorder"))
        var recorder: AudioRecord? = null
        var wakeLock: PowerManager.WakeLock? = null
        var chunk: RandomAccessFile? = null
        var chunkBytes = 0
        var error: String? = null
        try {
            if (s.stopRequested) return
            val min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT)
            check(min in 1..(512 * 1024))
            val audio = AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min * 2, 8192))
            recorder = audio
            liveAudio = audio
            check(audio.state == AudioRecord.STATE_INITIALIZED)
            val pm = getSystemService(POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "night-recorder:active")
            wakeLock.setReferenceCounted(false)
            wakeLock.acquire(12L * 60 * 60 * 1000 + 30000)
            // Permission/notification stop may have arrived while opening AudioRecord.
            if (s.stopRequested) return
            audio.startRecording()
            check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            s.recording = true
            s.started.countDown()
            val buffer = ByteArray(4096)
            var noDataReads = 0
            while (!s.stopRequested && error == null && s.chunks < MAX_CHUNKS) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    error = "microphone_permission_revoked"; break
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                    audio.activeRecordingConfiguration?.isClientSilenced == true) {
                    error = "microphone_interrupted"; break
                }
                val n = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    audio.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING)
                } else audio.read(buffer, 0, buffer.size)
                if (s.stopRequested) break
                if (n < 0 || n % 2 != 0) { error = "microphone_read_failed"; break }
                if (n == 0) {
                    if (++noDataReads >= 20) { error = "microphone_no_data"; break }
                    Thread.sleep(50); continue
                }
                noDataReads = 0
                var offset = 0
                while (offset < n && s.chunks < MAX_CHUNKS) {
                    val current = chunk ?: storage.createChunk(s.id, s.chunks).also { chunk = it }
                    val write = minOf(n - offset, SEGMENT_BYTES - chunkBytes)
                    current.write(buffer, offset, write)
                    offset += write
                    chunkBytes += write
                    s.bytes += write
                    if (chunkBytes == SEGMENT_BYTES) {
                        chunk = null
                        try { if (!storage.commit(s.id, s.chunks, current)) error = "insufficient_storage" }
                        catch (_: Exception) { error = "chunk_commit_failed"; break }
                        s.chunks++
                        chunkBytes = 0
                        if (error != null) break
                    }
                }
            }
        } catch (_: SecurityException) {
            error = "microphone_permission_revoked"
        } catch (e: Exception) {
            error = if (e.message == "insufficient_storage") "insufficient_storage" else "recording_failed"
        } finally {
            runCatching { recorder?.stop() }
            runCatching { recorder?.release() }
            liveAudio = null
            runCatching { if (wakeLock?.isHeld == true) wakeLock?.release() }
            chunk?.let {
                try {
                    val safe = storage.commit(s.id, s.chunks, it)
                    if (chunkBytes > 0) s.chunks++
                    if (!safe && error == null) error = "insufficient_storage"
                } catch (_: Exception) { error = "chunk_commit_failed" }
            }
            finish(s, error)
        }
    }

    private fun finish(s: NightSession, error: String?) {
        s.error = error
        s.recording = false
        // A failed commit leaves a recoverable partial file; do not mark it complete.
        if (error != "chunk_commit_failed") {
            try { NightStorage(File(noBackupFilesDir, "night-recorder")).finish(s.id, error) }
            catch (_: Exception) { s.error = "status_commit_failed" }
        }
        stopForeground(true)
        stopSelf()
        worker = null
        s.started.countDown()
        s.finished.countDown()
    }

    override fun onDestroy() {
        session?.stopRequested = true
        runCatching { liveAudio?.stop() }
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.plugin.night_recorder.START"
        const val ACTION_STOP = "com.plugin.night_recorder.STOP"
        const val EXTRA_SESSION = "sessionId"
        private const val CHANNEL = "night-recorder-active"
        private const val NOTIFICATION_ID = 9421
    }
}
