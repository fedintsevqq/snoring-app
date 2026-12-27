package com.plugin.night_recorder

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.DayOfWeek
import java.time.ZoneId
import java.util.UUID
import org.json.JSONObject
import org.json.JSONArray
import com.plugin.night_recorder.WakeAlarmPolicy.Access
import com.plugin.night_recorder.WakeAlarmPolicy.AlarmClockPort
import com.plugin.night_recorder.WakeAlarmPolicy.Capability
import com.plugin.night_recorder.WakeAlarmPolicy.Delivery
import com.plugin.night_recorder.WakeAlarmPolicy.Occurrence
import com.plugin.night_recorder.WakeAlarmPolicy.Rule
import com.plugin.night_recorder.WakeAlarmPolicy.Ticket

/** Default OFF until native playback, explicit UI opt-in and device QA exist. */
internal object WakeAlarmFeature { const val ENABLED = false }

internal class WakeAlarmAndroidPort(private val context: Context) : AlarmClockPort {
    companion object {
        const val CHANNEL_ID = "xrapanet-wake-alarm"
        const val ACTION = "com.plugin.night_recorder.WAKE_ALARM"
        const val EXTRA_REVISION = "wake_revision"
        const val EXTRA_TARGET = "wake_target_ms"
    }
    private fun alarm() = checkNotNull(context.getSystemService(AlarmManager::class.java))
    override fun readAccess(): Access {
        val sdk = Build.VERSION.SDK_INT
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = manager?.getNotificationChannel(CHANNEL_ID)
        return Access(sdk,
            if (sdk >= 31) runCatching { alarm().canScheduleExactAlarms() }.getOrNull() else true,
            runCatching { NotificationManagerCompat.from(context).areNotificationsEnabled() }.getOrNull(),
            channel?.let { it.importance != NotificationManager.IMPORTANCE_NONE })
    }
    private fun receiverIntent(uri: String) = Intent(context,WakeAlarmReceiver::class.java).setAction(ACTION).setData(Uri.parse(uri))
    override fun setAlarmClock(ticket: Ticket) {
        check(WakeAlarmFeature.ENABLED) { "wake_alarm_unavailable" }
        check(WakeAlarmPolicy.capability(readAccess()) == Capability.AVAILABLE) { "wake_alarm_access_changed" }
        check(ticket.occurrence.target.isAfter(Instant.now())) { "wake_alarm_target_elapsed" }
        val uri = ticket.rule.pendingIntentUri
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
            .setData(Uri.parse("$uri/show"))
        val show = checkNotNull(PendingIntent.getActivity(context,0,launch,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        val delivery = checkNotNull(PendingIntent.getBroadcast(context,0,receiverIntent(uri)
            .putExtra(EXTRA_REVISION,ticket.revision)
            .putExtra(EXTRA_TARGET,ticket.occurrence.target.toEpochMilli()),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        alarm().setAlarmClock(AlarmManager.AlarmClockInfo(ticket.occurrence.target.toEpochMilli(),show),delivery)
    }
    override fun cancelAlarmClock(pendingIntentUri: String) {
        val pending = PendingIntent.getBroadcast(context,0,receiverIntent(pendingIntentUri),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE)
        if (pending != null) { alarm().cancel(pending); pending.cancel() }
    }
}

/** App-private, device-local journal. All writes are synchronous commits performed
 * by the singleton coordinator. App backup is disabled by existing native config. */
internal class WakeAlarmPreferences(context: Context) : WakeAlarmLedger.Store {
    private val prefs = context.getSharedPreferences("xrapa-wake-alarm-v1",Context.MODE_PRIVATE)
    private fun valid(id: String): Boolean = runCatching { UUID.fromString(id).toString()==id }.getOrDefault(false)
    override fun read(id: String): WakeAlarmLedger.Entry? {
        require(valid(id))
        val raw = prefs.getString(id,null) ?: return null
        require(raw.length <= 2048)
        val json = JSONObject(raw)
        require(json.getInt("version") == 1 && json.getString("id") == id)
        val days = json.getJSONArray("repeat")
        require(days.length() <= 7)
        val repeat = (0 until days.length()).map { DayOfWeek.of(days.getInt(it)) }.toSet()
        require(repeat.size == days.length())
        val rule = Rule(id,LocalTime.parse(json.getString("localTime")),repeat)
        val zone = ZoneId.of(json.getString("zone"))
        val occurrence = Occurrence(Instant.ofEpochMilli(json.getLong("target")),LocalDate.parse(json.getString("date")),zone.id)
        // Recreate canonical schedule target from civil time and past zone.
        require(occurrence.target == occurrence.localDate.atTime(rule.localTime).atZone(zone).withEarlierOffsetAtOverlap().toInstant())
        require(rule.repeat.isEmpty() || occurrence.localDate.dayOfWeek in rule.repeat)
        return WakeAlarmLedger.Entry(Ticket(rule,occurrence,json.getString("revision")),WakeAlarmLedger.Phase.valueOf(json.getString("phase")))
    }
    override fun write(entry: WakeAlarmLedger.Entry): Boolean {
        val t = entry.ticket
        require(valid(t.rule.id))
        val json = JSONObject().put("version",1).put("id",t.rule.id).put("localTime",t.rule.localTime.toString())
            .put("repeat",JSONArray(t.rule.repeat.map { it.value }.sorted())).put("target",t.occurrence.target.toEpochMilli())
            .put("date",t.occurrence.localDate.toString()).put("zone",t.occurrence.zoneId).put("revision",t.revision).put("phase",entry.phase.name)
        return prefs.edit().putString(t.rule.id,json.toString()).commit()
    }
}

internal object WakeAlarmRuntime {
    @Volatile private var instance: WakeAlarmLedger? = null
    fun ledger(context: Context): WakeAlarmLedger = instance ?: synchronized(this) {
        instance ?: WakeAlarmLedger(WakeAlarmPreferences(context.applicationContext),WakeAlarmAndroidPort(context.applicationContext)){ WakeAlarmFeature.ENABLED }.also { instance=it }
    }
}

/** Dormant receiver; explicit non-exported component, no boot/time hooks yet.
 * Only a committed claim may be handed to future independent mediaPlayback FGS.
 * Do not enable until playback and user-facing stop/snooze are implemented.
 */
class WakeAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (!WakeAlarmFeature.ENABLED || intent.action != WakeAlarmAndroidPort.ACTION) return
        val uri = intent.data ?: return
        if (uri.scheme != "xrapanet-wake" || uri.host != "alarm" || uri.pathSegments.size != 1 || uri.query != null || uri.fragment != null) return
        val id = uri.pathSegments.single()
        val revision = intent.getStringExtra(WakeAlarmAndroidPort.EXTRA_REVISION)
        if (!intent.hasExtra(WakeAlarmAndroidPort.EXTRA_TARGET)) return
        val delivery = Delivery(id,revision,intent.getLongExtra(WakeAlarmAndroidPort.EXTRA_TARGET,Long.MIN_VALUE))
        val ticket=WakeAlarmRuntime.ledger(context).claim(delivery,Instant.now()) ?: return
        // The service rechecks permissions and atomically consumes the claim.
        // If foreground start is rejected, the claimed event is not retried.
        runCatching { ContextCompat.startForegroundService(context,WakeAlarmPlaybackService.startIntent(context,ticket)) }
    }
}
