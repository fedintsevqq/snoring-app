package com.plugin.night_recorder

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.util.Base64
import android.util.Log
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import android.print.PrintAttributes
import android.print.PrintJob
import android.print.PrintManager
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit

@InvokeArg
class ReadChunkArgs {
    var sessionId: String = ""
    var index: Int = -1
}

@InvokeArg
class PrintReportArgs { var html: String = "" }

@InvokeArg
class DiscardArgs {
    var sessionId: String = ""
}

@InvokeArg
class WakeAlarmStatusArgs {
    var id: String? = null
    var time: String? = null
    var repeatDays: List<Int>? = null
}
@InvokeArg
class WakeAlarmScheduleArgs {
    var id: String? = null
    var time: String? = null
    var repeatDays: List<Int>? = null
    var confirmed: Boolean? = null
}
@InvokeArg
class WakeAlarmConfirmArgs { var confirmed: Boolean? = null }
@InvokeArg
class WakeAlarmCancelArgs { var id: String? = null; var confirmed: Boolean? = null }

@TauriPlugin(permissions = [
    Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
    Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notification")
])
class ExamplePlugin(private val activity: Activity) : Plugin(activity) {
    private val context = activity.applicationContext
    private val storage = NightStorage(File(context.noBackupFilesDir, "night-recorder"))

    // Tauri 2.13 Plugin.load receives the app's initial WebView once; the report
    // WebView is created independently below and never uses this exception.
    @Suppress("DEPRECATION") // Bundle.get is needed to distinguish a malformed extra from explicit false.
    override fun load(webView: WebView) {
        super.load(webView)
        val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        activity.runOnUiThread {
            val hardware = Build.HARDWARE
            val emulator = QaWebViewLayerPolicy.isEmulator(hardware)
            // API 26+ is the plugin's minimum. Query the actual loaded WebView
            // provider, not the OS build or arbitrary package availability.
            val providerVersion = if (emulator) {
                try { WebView.getCurrentWebViewPackage()?.versionName }
                catch (_: RuntimeException) { null }
            } else null
            val mode = if (debuggable && emulator) {
                try {
                    val extras = activity.intent?.extras
                    QaWebViewLayerPolicy.parseOverride(
                        extras?.containsKey(QaWebViewLayerPolicy.EXTRA) == true,
                        extras?.get(QaWebViewLayerPolicy.EXTRA)
                    )
                } catch (_: RuntimeException) {
                    QaWebViewLayerPolicy.Override.MALFORMED
                }
            } else QaWebViewLayerPolicy.Override.ABSENT
            val decision = QaWebViewLayerPolicy.decide(debuggable, hardware, providerVersion, mode)
            val reason = "reason=${decision.reason.name} override=${mode.name}"
            if (!decision.software) {
                // Leave the original hardware/default layer untouched.
                if (debuggable || emulator) Log.i("SnorvoxQaWebView", "software_layer_not_applied $reason")
                return@runOnUiThread
            }
            try {
                webView.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
                Log.i("SnorvoxQaWebView", if (webView.layerType == View.LAYER_TYPE_SOFTWARE) {
                    "software_layer_applied $reason"
                } else {
                    "software_layer_not_applied $reason layer_not_confirmed"
                })
            } catch (_: RuntimeException) {
                Log.w("SnorvoxQaWebView", "software_layer_not_applied $reason layer_error")
            }
        }
    }

    // Explicit shared IPC contract. All ordinary Android builds remain disabled;
    // do not query permissions, create channels or schedule from these commands.
    private fun wakeUnavailable(list: Boolean = false) = JSObject().apply {
        put("mode", "unavailable")
        put("authorization", "unavailable")
        put("state", "unavailable")
        // Unknown/unsupported pending count is omitted (not fabricated as zero).
        if (list) put("alarms", JSONArray())
    }
    private fun wakeAction(invoke: Invoke, list: Boolean = false, validate: () -> Unit) {
        try { validate(); invoke.resolve(wakeUnavailable(list)) }
        catch (e: Exception) {
            val code = if (e.message == "confirmationRequired") "confirmationRequired" else "invalidConfiguration"
            invoke.reject(code)
        }
    }
    @Command
    fun wakeAlarmStatus(invoke: Invoke) = wakeAction(invoke) {
        val a = invoke.parseArgs(WakeAlarmStatusArgs::class.java)
        WakeAlarmBridgePolicy.optionalRule(a.id,a.time,a.repeatDays)
    }
    @Command
    fun wakeAlarmRequestAuthorization(invoke: Invoke) = wakeAction(invoke) {
        WakeAlarmBridgePolicy.confirm(invoke.parseArgs(WakeAlarmConfirmArgs::class.java).confirmed)
    }
    @Command
    fun wakeAlarmSchedule(invoke: Invoke) = wakeAction(invoke) {
        val a=invoke.parseArgs(WakeAlarmScheduleArgs::class.java)
        WakeAlarmBridgePolicy.confirm(a.confirmed);WakeAlarmBridgePolicy.rule(a.id,a.time,a.repeatDays)
    }
    @Command
    fun wakeAlarmCancel(invoke: Invoke) = wakeAction(invoke) {
        val a=invoke.parseArgs(WakeAlarmCancelArgs::class.java)
        WakeAlarmBridgePolicy.confirm(a.confirmed);WakeAlarmBridgePolicy.canonicalId(a.id)
    }
    @Command
    fun wakeAlarmList(invoke: Invoke) = wakeAction(invoke,true) {}

    private val healthConnectReader = lazy { HealthConnectReader(activity) }

    @Command
    fun healthConnectStatus(invoke: Invoke) {
        activity.runOnUiThread { invoke.resolve(healthConnectReader.value.status()) }
    }

    @Command
    fun readHealthConnect(invoke: Invoke) {
        activity.runOnUiThread {
            healthConnectReader.value.start(invoke) { intent ->
                startActivityForResult(invoke, intent, "healthConnectPermissionResult")
            }
        }
    }

    @ActivityCallback
    fun healthConnectPermissionResult(invoke: Invoke, result: ActivityResult) {
        // The reader re-queries granted permissions, never trusts the returned Intent.
        activity.runOnUiThread { healthConnectReader.value.resume(invoke) }
    }

    override fun onDestroy(activity: AppCompatActivity) {
        if (healthConnectReader.isInitialized()) healthConnectReader.value.close()
        super.onDestroy(activity)
    }


    private var reportView: WebView? = null
    private var reportJob: PrintJob? = null
    @Command
    fun printReport(invoke: Invoke) {
        val args = try { invoke.parseArgs(PrintReportArgs::class.java) } catch (_: Exception) { invoke.reject("Invalid print report"); return }
        if (args.html.toByteArray(Charsets.UTF_8).size > 1024 * 1024) { invoke.reject("Report exceeds size limit"); return }
        activity.runOnUiThread {
            if (!visible()) { invoke.reject("Open application before printing"); return@runOnUiThread }
            val current = reportJob
            if (reportView != null && (current == null || (!current.isCompleted && !current.isCancelled && !current.isFailed))) { invoke.reject("Print dialog already open"); return@runOnUiThread }
            reportView?.destroy()
            val view = WebView(activity)
            reportView = view; reportJob = null
            view.settings.javaScriptEnabled = false
            view.settings.blockNetworkLoads = true
            view.settings.allowFileAccess = false
            view.settings.allowContentAccess = false
            var completed = false
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(web: WebView, url: String?) {
                    if (completed) return
                    completed = true
                    try {
                        val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                        reportJob = manager.print("XrapaNet report", web.createPrintDocumentAdapter("XrapaNet report"), PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build())
                        invoke.resolve(JSObject())
                    } catch (_: Exception) { reportView = null; view.destroy(); invoke.reject("System print dialog failed") }
                }
            }
            activity.window.decorView.postDelayed({ if (!completed) { completed = true; reportView = null; view.destroy(); invoke.reject("System print dialog timed out") } }, 15000)
            view.loadDataWithBaseURL(null, args.html, "text/html", "UTF-8", null)
        }
    }

    @Command
    fun start(invoke: Invoke) {
        activity.runOnUiThread {
            if (!visible()) { invoke.resolve(result(null, "error", error = "visible_activity_required")); return@runOnUiThread }
            if (!granted(Manifest.permission.RECORD_AUDIO)) {
                requestPermissionForAlias("microphone", invoke, "microphoneResult")
            } else ensureNotification(invoke)
        }
    }

    @PermissionCallback
    fun microphoneResult(invoke: Invoke) {
        activity.runOnUiThread {
            if (!granted(Manifest.permission.RECORD_AUDIO)) {
                invoke.resolve(result(null, "error", error = "microphone_permission_denied"))
            } else activity.window.decorView.postDelayed({ ensureNotification(invoke) }, 200)
        }
    }

    private fun ensureNotification(invoke: Invoke) {
        if (!visible()) { invoke.resolve(result(null, "error", error = "visible_activity_required")); return }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissionForAlias("notification", invoke, "notificationResult")
        } else begin(invoke)
    }

    @PermissionCallback
    fun notificationResult(invoke: Invoke) {
        activity.runOnUiThread { activity.window.decorView.postDelayed({ begin(invoke) }, 200) }
    }

    private fun visible(): Boolean = !activity.isFinishing && !activity.isDestroyed &&
        activity.window.decorView.windowVisibility == View.VISIBLE && activity.hasWindowFocus()
    private fun granted(permission: String) = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    private fun begin(invoke: Invoke) {
        // Permission dialog callbacks can be delivered before the activity has focus.
        // Never start from a background activity; user may tap Start again.
        if (!visible()) { invoke.resolve(result(null, "error", error = "visible_activity_required")); return }
        if (!granted(Manifest.permission.RECORD_AUDIO)) { invoke.resolve(result(null, "error", error = "microphone_permission_denied")); return }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled() ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                manager.getNotificationChannel("night-recorder-active")?.importance == NotificationManager.IMPORTANCE_NONE)) {
            invoke.resolve(result(null, "error", error = "notification_permission_denied")); return
        }
        // Only lightweight allocation here. The service runs recording and disk IO away from UI.
        val s: NightSession
        try {
            synchronized(NightState) {
                val live = NightState.active
                if (live != null) {
                    invoke.resolve(snapshot())
                    return
                }
                val prior = storage.existing()
                if (prior != null) {
                    invoke.resolve(snapshot())
                    return
                }
                s = NightSession(storage.newSession())
                NightState.active = s
                try {
                    ContextCompat.startForegroundService(context,
                        Intent(context, NightRecorderService::class.java)
                            .setAction(NightRecorderService.ACTION_START)
                            .putExtra(NightRecorderService.EXTRA_SESSION, s.id))
                } catch (_: Exception) {
                    s.error = "foreground_start_failed"
                    runCatching { storage.finish(s.id, s.error) }
                    s.started.countDown(); s.finished.countDown()
                }
            }
        } catch (e: Exception) {
            invoke.resolve(result(null, "error", error = if (e.message == "insufficient_storage") "insufficient_storage" else "storage_unavailable")); return
        }
        // Wait off the UI thread; callback resolves after actual microphone activation.
        submit(invoke) {
            if (!s.started.await(12, TimeUnit.SECONDS)) {
                s.stopRequested = true
                invoke.resolve(result(s.id, "error", s.chunks, s.bytes / 32, "start_timeout"))
            } else resolveSnapshot(invoke)
        }
    }

    @Command
    fun status(invoke: Invoke) = task(invoke) { snapshot() }

    @Command
    fun stop(invoke: Invoke) {
        val active = synchronized(NightState) { NightState.active }
        active?.stopRequested = true
        submit(invoke) {
            if (active != null && !active.finished.await(15, TimeUnit.SECONDS)) {
                invoke.resolve(result(active.id, "error", active.chunks, active.bytes / 32, "stop_timeout"))
            } else resolveSnapshot(invoke)
        }
    }

    @Command
    fun readChunk(invoke: Invoke) = task(invoke) {
        val args = invoke.parseArgs(ReadChunkArgs::class.java)
        val bytes = synchronized(NightState) {
            require(args.sessionId == (NightState.active?.id ?: storage.existing())) { "unknown_session" }
            storage.read(args.sessionId, args.index)
        }
        JSObject().apply {
            put("wavBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            put("durationMs", (bytes.size - HEADER_BYTES) / 32)
        }
    }

    @Command
    fun discard(invoke: Invoke) = task(invoke) {
        val args = invoke.parseArgs(DiscardArgs::class.java)
        synchronized(NightState) {
            val live = NightState.active
            require(live == null || live.finished.count == 0L) { "recording_active" }
            require(args.sessionId == (live?.id ?: storage.existing())) { "unknown_session" }
            storage.discard(args.sessionId)
            if (live?.id == args.sessionId) NightState.active = null
        }
        JSObject()
    }

    private fun snapshot(): JSObject = synchronized(NightState) {
        val live = NightState.active
        if (live != null && live.finished.count != 0L) {
            return@synchronized result(live.id, "recording", live.chunks, live.bytes / 32)
        }
        val id = live?.id ?: storage.existing() ?: return@synchronized result(null, "idle")
        val error = storage.recover(id) ?: live?.error
        return@synchronized result(id, if (error == null) "stopped" else "error",
            storage.count(id), storage.durationMs(id), error)
    }

    private fun submit(invoke: Invoke, block: () -> Unit) {
        try { queue.execute { block() } }
        catch (_: RejectedExecutionException) { invoke.reject("night_recorder_busy") }
    }

    private fun resolveSnapshot(invoke: Invoke) {
        try { invoke.resolve(snapshot()) }
        catch (_: Exception) { invoke.resolve(result(null, "error", error = "storage_unavailable")) }
    }

    private fun task(invoke: Invoke, block: () -> JSObject) {
        submit(invoke) {
            try { invoke.resolve(block()) }
            catch (_: Exception) { invoke.reject("night_recorder_failed") }
        }
    }

    private fun result(id: String?, state: String, chunks: Int = 0, duration: Long = 0,
                       error: String? = null) = JSObject().apply {
        put("sessionId", id ?: JSONObject.NULL)
        put("state", state)
        put("chunks", chunks)
        put("durationMs", duration)
        if (error != null) put("error", error)
    }

    companion object {
        private val queue = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
            ArrayBlockingQueue<Runnable>(8))
    }
}
