package com.plugin.night_recorder

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.content.Context
import android.content.BroadcastReceiver
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import android.os.Bundle
import android.view.ViewTreeObserver
import android.content.Intent
import android.os.Build
import android.view.View
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RespiratoryRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import kotlin.reflect.KClass

@InvokeArg
class HealthConnectRequest {
    var startMs: Double = 0.0
    var endMs: Double = 0.0
    var confirmed: Boolean = false
    var includeBloodPressure: Boolean = false
}

private data class HealthConnectPoint(
    val kind: String, val start: Long, val end: Long,
    val value: Any, val origin: String, val clipped: Boolean = false
) {
    fun json() = JSONObject().apply {
        put("kind",kind); put("startMs",start); put("endMs",end)
        put("value",value); put("origin",origin); put("source","health-connect")
        if (clipped) put("clipped",true)
    }
}
private const val PAGE_SIZE = 200
private fun result(state: String, points: List<HealthConnectPoint> = emptyList(),
                   truncated: Boolean = false, failed: Set<String> = emptySet()) = JSObject().apply {
    put("state",state)
    put("samples",JSONArray().apply { points.sortedBy { it.start }.forEach { put(it.json()) } })
    put("truncated",truncated)
    put("failedKinds",JSONArray(failed.toList()))
}

/** One foreground, explicitly confirmed Health Connect read. No background work, health writes,
 * device identifiers, source package names, session titles/notes or network requests. */
internal class HealthConnectReader(private val activity: Activity) {
    private val context = activity.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private data class Pending(
        val invoke: Invoke,
        val range: HealthConnectRange,
        val includeBp: Boolean,
        val collection: HealthConnectCollection<HealthConnectPoint> = HealthConnectCollection()
    )
    private var pending: Pending? = null

    private fun visible() = !activity.isFinishing && !activity.isDestroyed &&
        activity.window.decorView.windowVisibility == View.VISIBLE && activity.hasWindowFocus() &&
        (context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.isDeviceLocked == false

    // A transient pause/lock/focus loss must remain invalid even if the
    // app becomes visible before an outstanding suspend call returns.
    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityCreated(a: Activity, state: Bundle?) {}
        override fun onActivityStarted(a: Activity) {}
        override fun onActivityResumed(a: Activity) {}
        override fun onActivityPaused(a: Activity) { if (a === activity) foregroundLost() }
        override fun onActivityStopped(a: Activity) { if (a === activity) foregroundLost() }
        override fun onActivitySaveInstanceState(a: Activity, state: Bundle) {}
        override fun onActivityDestroyed(a: Activity) { if (a === activity) foregroundLost() }
    }
    private val focusListener = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
        if (!focused) foregroundLost()
    }
    private val screenOff = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SCREEN_OFF) foregroundLost()
        }
    }
    init {
        activity.application.registerActivityLifecycleCallbacks(lifecycle)
        activity.window.decorView.viewTreeObserver.addOnWindowFocusChangeListener(focusListener)
        ContextCompat.registerReceiver(context,screenOff,IntentFilter(Intent.ACTION_SCREEN_OFF),
            ContextCompat.RECEIVER_NOT_EXPORTED)
    }
    private fun foregroundLost() {
        val request = pending ?: return
        if (request.collection.foregroundLost()) complete(request,result("error"))
    }
    private fun ensureCollection(request: Pending) {
        if (pending !== request || !request.collection.canRead(visible())) {
            request.collection.foregroundLost()
            complete(request,result("error"))
            throw CancellationException("Health Connect foreground lost")
        }
    }

    fun status() = JSObject().apply { put("state", if (available()) "available" else "unavailable") }
    private fun available(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
            runCatching { HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE }.getOrDefault(false)

    private fun types(includeBp: Boolean): List<Pair<String,KClass<out Record>>> = buildList {
        add("heartRate" to HeartRateRecord::class)
        add("spo2" to OxygenSaturationRecord::class)
        add("respiratoryRate" to RespiratoryRateRecord::class)
        add("sleepStage" to SleepSessionRecord::class)
        if (includeBp) add("bloodPressure" to BloodPressureRecord::class)
    }
    private fun permissions(includeBp: Boolean): Set<String> =
        types(includeBp).map { HealthPermission.getReadPermission(it.second) }.toSet()

    fun start(invoke: Invoke, launchPermission: (Intent) -> Unit) {
        val args = try { invoke.parseArgs(HealthConnectRequest::class.java) }
        catch (_: Exception) { invoke.resolve(result("error")); return }
        val range = healthConnectRange(args.startMs,args.endMs,args.confirmed,System.currentTimeMillis())
        if (range == null || !visible() || pending != null) { invoke.resolve(result("error")); return }
        if (!available()) { invoke.resolve(result("unavailable")); return }
        val request = Pending(invoke,range,args.includeBloodPressure)
        pending = request
        scope.launch {
            try {
                val client = HealthConnectClient.getOrCreate(context)
                val desired = permissions(request.includeBp)
                val granted = withTimeout(10_000) { client.permissionController.getGrantedPermissions() }
                if (!visible()) { complete(request,result("error")); return@launch }
                if (granted.containsAll(desired)) read(request,client)
                else {
                    // Trigger the Health Connect permission screen only in this user action.
                    val intent = PermissionController.createRequestPermissionResultContract()
                        .createIntent(activity, desired - granted)
                    launchPermission(intent)
                }
            } catch (_: TimeoutCancellationException) { complete(request,result("error")) }
              catch (e: CancellationException) { throw e }
              catch (_: Exception) { complete(request,result("error")) }
        }
    }

    /** Re-check OS grants, rather than trusting an Intent payload from the permission screen. */
    fun resume(invoke: Invoke) {
        val request = pending ?: return
        if (request.invoke !== invoke) return
        scope.launch {
            try {
                // Activity-result callbacks may arrive just before the activity regains focus.
                repeat(5) { if (!visible()) delay(100) }
                if (!visible()) { complete(request,result("error")); return@launch }
                if (!available()) { complete(request,result("unavailable")); return@launch }
                read(request,HealthConnectClient.getOrCreate(context))
            } catch (_: TimeoutCancellationException) { complete(request,result("error")) }
              catch (e: CancellationException) { throw e }
              catch (_: Exception) { complete(request,result("error")) }
        }
    }
    fun close() {
        pending?.let {
            it.collection.foregroundLost()
            complete(it,result("error"))
        }
        activity.application.unregisterActivityLifecycleCallbacks(lifecycle)
        context.unregisterReceiver(screenOff)
        val observer = activity.window.decorView.viewTreeObserver
        if (observer.isAlive) observer.removeOnWindowFocusChangeListener(focusListener)
        scope.cancel()
    }
    private fun complete(request: Pending, payload: JSObject) {
        if (pending !== request) return
        pending = null
        request.invoke.resolve(payload)
    }

    private fun origin(record: Record) = when (record.metadata.device?.type) {
        Device.TYPE_WATCH -> "watch"
        null, Device.TYPE_UNKNOWN -> "unknown"
        else -> "other"
    }
    private fun point(kind: String,time: Instant,value: Double,record: Record,range: HealthConnectRange,
                      valid: Boolean): HealthConnectPoint? {
        val at = time.toEpochMilli()
        return if (valid && value.isFinite() && range.contains(at))
            HealthConnectPoint(kind,at,at,value,origin(record)) else null
    }

    private suspend fun read(request: Pending,client: HealthConnectClient) {
        if (pending !== request || !request.collection.begin(visible())) {
            complete(request,result("error"))
            return
        }
        val failed = linkedSetOf<String>()
        var truncated = false
        var attempted = false
        val range = request.range
        val filter = TimeRangeFilter.between(Instant.ofEpochMilli(range.start),Instant.ofEpochMilli(range.end))
        suspend fun <T: Record> collect(kind: String,type: KClass<T>, convert: (T) -> Sequence<HealthConnectPoint>) {
            try {
                val readPermission = HealthPermission.getReadPermission(type)
                ensureCollection(request)
                val granted = client.permissionController.getGrantedPermissions()
                ensureCollection(request)
                if (readPermission !in granted) { failed.add(kind); return }
                attempted = true
                var token: String? = null
                val budget = HealthConnectPageBudget()
                while (budget.beginPage()) {
                    ensureCollection(request)
                    val pageGrants = client.permissionController.getGrantedPermissions()
                    ensureCollection(request)
                    if (readPermission !in pageGrants) { failed.add(kind); return }
                    val page = client.readRecords(ReadRecordsRequest(type,filter,pageSize=PAGE_SIZE,pageToken=token))
                    ensureCollection(request)
                    for (record in page.records) for (value in convert(record)) {
                        if (!budget.acceptPoint()) { truncated = true; return }
                        if (!request.collection.add(value)) ensureCollection(request)
                    }
                    token = page.pageToken
                    val next = token ?: return
                    if (!budget.canAdvance(next)) { truncated = true; return }
                }
                truncated = true
            } catch (e: CancellationException) { throw e }
              catch (_: Exception) { failed.add(kind) }
        }
        try {
            withTimeout(45_000) {
                collect("heartRate",HeartRateRecord::class) { rec ->
                    rec.samples.asSequence().mapNotNull { sample ->
                        val value = sample.beatsPerMinute.toDouble()
                        point("heartRate",sample.time,value,rec,range,value > 0 && value <= 300)
                    }
                }
                collect("spo2",OxygenSaturationRecord::class) { rec ->
                    val value = rec.percentage.value
                    listOfNotNull(point("spo2",rec.time,value,rec,range,value in 0.0..100.0)).asSequence()
                }
                collect("respiratoryRate",RespiratoryRateRecord::class) { rec ->
                    val value = rec.rate
                    listOfNotNull(point("respiratoryRate",rec.time,value,rec,range,value > 0 && value <= 120)).asSequence()
                }
                collect("sleepStage",SleepSessionRecord::class) { rec ->
                    // Stage intervals are clipped, never converted into point measurements.
                    rec.stages.asSequence().mapNotNull { stage ->
                        val from = stage.startTime.toEpochMilli()
                        val to = stage.endTime.toEpochMilli()
                        range.clip(from,to)?.let { (a,b) ->
                            val name = when(stage.stage) {
                                SleepSessionRecord.STAGE_TYPE_AWAKE -> "awake"
                                SleepSessionRecord.STAGE_TYPE_SLEEPING -> "asleep"
                                SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> "outOfBed"
                                SleepSessionRecord.STAGE_TYPE_LIGHT -> "light"
                                SleepSessionRecord.STAGE_TYPE_DEEP -> "deep"
                                SleepSessionRecord.STAGE_TYPE_REM -> "rem"
                                SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED -> "awakeInBed"
                                else -> "unknown"
                            }
                            HealthConnectPoint("sleepStage",a,b,name,origin(rec),a != from || b != to)
                        }
                    }
                }
                if (request.includeBp) collect("bloodPressure",BloodPressureRecord::class) { rec ->
                    val t = rec.time.toEpochMilli()
                    val systolic = rec.systolic.inMillimetersOfMercury
                    val diastolic = rec.diastolic.inMillimetersOfMercury
                    if (range.contains(t) && systolic.isFinite() && diastolic.isFinite() &&
                        diastolic > 0 && systolic > diastolic && systolic <= 300)
                        sequenceOf(HealthConnectPoint("bloodPressure",t,t,
                            JSONObject().put("systolic",systolic).put("diastolic",diastolic),origin(rec)))
                    else emptySequence()
                }
            }
        } catch (_: TimeoutCancellationException) {
            // A timed-out read is explicitly incomplete; already received data remains a preview.
            truncated = true
        }
        ensureCollection(request)
        val all = request.collection.snapshot(visible())
        if (all == null) {
            complete(request,result("error"))
            return
        }
        val state = when {
            all.isNotEmpty() -> if (failed.isNotEmpty() || truncated) "partial" else "available"
            !attempted || !truncated && failed.isEmpty() -> "empty_or_denied"
            else -> "error"
        }
        complete(request,result(state,all,truncated,failed))
    }
}
