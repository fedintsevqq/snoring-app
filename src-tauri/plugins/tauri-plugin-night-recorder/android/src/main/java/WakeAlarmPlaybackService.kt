package com.plugin.night_recorder

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import java.time.Instant
import com.plugin.night_recorder.WakeAlarmPolicy.Capability
import com.plugin.night_recorder.WakeAlarmPolicy.Delivery
import com.plugin.night_recorder.WakeAlarmPolicy.Ticket

/** Separate bounded system-alarm tone output. Hard disabled until user consent
 * bridge, channel setup, permissions and device QA are independently reviewed.
 * Does not touch NightState, AudioRecord, microphone permissions or system volume. */
class WakeAlarmPlaybackService : Service() {
    companion object {
        private const val START = "com.plugin.night_recorder.WAKE_PLAY"
        private const val STOP = "com.plugin.night_recorder.WAKE_STOP"
        private const val ID = "wake_id"
        private const val REVISION = "wake_revision"
        private const val TARGET = "wake_target_ms"
        private const val NOTIFICATION_ID = 61942
        internal fun startIntent(context:Context,ticket:Ticket) = Intent(context,WakeAlarmPlaybackService::class.java)
            .setAction(START).setData(Uri.parse("${ticket.rule.pendingIntentUri}/play"))
            .putExtra(ID,ticket.rule.id).putExtra(REVISION,ticket.revision).putExtra(TARGET,ticket.occurrence.target.toEpochMilli())
    }
    private val handler=Handler(Looper.getMainLooper())
    private var ticket:Ticket?=null
    private var player:MediaPlayer?=null
    private var request:AudioFocusRequest?=null
    private var focus=false
    private var prepared=false
    private var startedAt=0L
    private val audioManager get()=checkNotNull(getSystemService(AudioManager::class.java))
    private val ledger get()=WakeAlarmRuntime.ledger(this)
    private fun access()=runCatching { WakeAlarmPolicy.capability(WakeAlarmAndroidPort(this).readAccess())==Capability.AVAILABLE }.getOrDefault(false)
    private fun isValid():Boolean {
        val t=ticket ?: return false
        return WakeAlarmPlaybackPolicy.shouldContinue(WakeAlarmFeature.ENABLED && access(),ledger.playbackValid(t),focus,SystemClock.elapsedRealtime()-startedAt)
    }
    private val watchdog=object:Runnable {
        override fun run() {
            if(!isValid() || (!prepared && SystemClock.elapsedRealtime()-startedAt>=WakeAlarmPlaybackPolicy.MAX_PREPARE_MS)) finish()
            else handler.postDelayed(this,WakeAlarmPlaybackPolicy.CHECK_INTERVAL_MS)
        }
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(!WakeAlarmFeature.ENABLED){stopSelf(startId);return START_NOT_STICKY}
        if(intent?.action==STOP){
            if(WakeAlarmPlaybackPolicy.matchesStop(ticket,intent.getStringExtra(ID),intent.getStringExtra(REVISION))) finish()
            else if(ticket==null)stopSelf(startId)
            return START_NOT_STICKY
        }
        // Never allow a second wake event to replace an already playing tone.
        if(ticket!=null)return START_NOT_STICKY
        if(intent==null || intent.action!=START || !intent.hasExtra(TARGET) || !access()){stopSelf(startId);return START_NOT_STICKY}
        val t=ledger.claimPlayback(Delivery(intent.getStringExtra(ID),intent.getStringExtra(REVISION),intent.getLongExtra(TARGET,Long.MIN_VALUE)),Instant.now())
        if(t==null){stopSelf(startId);return START_NOT_STICKY}
        ticket=t;startedAt=SystemClock.elapsedRealtime();prepared=false
        try {
            val stopIntent=Intent(this,WakeAlarmPlaybackService::class.java).setAction(STOP)
                .setData(Uri.parse("${t.rule.pendingIntentUri}/stop/${t.revision}"))
                .putExtra(ID,t.rule.id).putExtra(REVISION,t.revision)
            val stop=checkNotNull(PendingIntent.getService(this,0,stopIntent,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            val notification=NotificationCompat.Builder(this,WakeAlarmAndroidPort.CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Будильник")
                .setContentText("Системный звук будильника · остановка через 3 минуты")
                .setCategory(NotificationCompat.CATEGORY_ALARM).setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
                .addAction(android.R.drawable.ic_media_pause,"Остановить",stop).build()
            // Android 15+ focus requires top app or eligible foreground service.
            startForeground(NOTIFICATION_ID,notification)
            val attrs=AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            val req=AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attrs).setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener({ change -> if(ticket==t && change!=AudioManager.AUDIOFOCUS_GAIN)finish() },handler).build()
            request=req;focus=audioManager.requestAudioFocus(req)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            check(focus && isValid()){ "alarm_focus_unavailable" }
            // Actual system selected tone only; no fallback if user set no sound.
            val tone=checkNotNull(RingtoneManager.getActualDefaultRingtoneUri(this,RingtoneManager.TYPE_ALARM))
            val media=MediaPlayer();player=media
            media.setAudioAttributes(attrs);media.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK)
            media.isLooping=true;media.setDataSource(this,tone)
            media.setOnPreparedListener { ready ->
                // A stale callback from released media cannot stop a later revision.
                if(player===ready && ticket==t) {
                    if(isValid()){prepared=true;runCatching{ready.start()}.onFailure{finish()}} else finish()
                }
            }
            media.setOnErrorListener { failed,_,_ -> if(player===failed && ticket==t)finish();true }
            media.prepareAsync()
            handler.postDelayed(watchdog,WakeAlarmPlaybackPolicy.CHECK_INTERVAL_MS)
        } catch (_:Exception){finish()}
        return START_NOT_STICKY
    }
    private fun releasePlayback() {
        handler.removeCallbacks(watchdog)
        val t=ticket;ticket=null
        val oldPlayer=player;player=null;oldPlayer?.let{runCatching{it.release()}}
        val oldRequest=request;request=null;oldRequest?.let{runCatching{audioManager.abandonAudioFocusRequest(it)}};focus=false;prepared=false
        t?.let{runCatching{ledger.finishPlayback(it)}}
        runCatching{stopForeground(STOP_FOREGROUND_REMOVE)}
    }
    private fun finish(){releasePlayback();stopSelf()}
    override fun onDestroy(){releasePlayback();super.onDestroy()}
}
