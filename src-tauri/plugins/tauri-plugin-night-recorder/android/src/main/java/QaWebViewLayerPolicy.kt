package com.plugin.night_recorder

/** Narrow compatibility exception established by the dedicated API 34 A/B run.
 * Do not widen the hardware/version predicate without new device evidence. */
internal object QaWebViewLayerPolicy {
    const val EXTRA = "snorvox_qa_software_webview"
    private const val VERIFIED_PROVIDER_VERSION = "113.0.5672.136"

    enum class Override { ABSENT, SOFTWARE, DEFAULT, MALFORMED }
    enum class Reason { AUTO_VERIFIED, VERSION_UNVERIFIED, NON_EMULATOR, DEBUG_FORCE_SOFTWARE, DEBUG_FORCE_DEFAULT }
    data class Decision(val software: Boolean, val reason: Reason)

    fun isEmulator(hardware: String?): Boolean = hardware == "ranchu" || hardware == "goldfish"

    /** Presence matters: explicit false is the hardware/default control in QA. */
    fun parseOverride(present: Boolean, value: Any?): Override = when {
        !present -> Override.ABSENT
        value !is Boolean -> Override.MALFORMED
        value -> Override.SOFTWARE
        else -> Override.DEFAULT
    }

    fun decide(debuggable: Boolean, hardware: String?, providerVersion: String?, mode: Override): Decision {
        if (!isEmulator(hardware)) return Decision(false, Reason.NON_EMULATOR)
        if (debuggable) when (mode) {
            Override.SOFTWARE -> return Decision(true, Reason.DEBUG_FORCE_SOFTWARE)
            Override.DEFAULT -> return Decision(false, Reason.DEBUG_FORCE_DEFAULT)
            // Malformed extras have no authority over the automatic predicate.
            Override.ABSENT, Override.MALFORMED -> Unit
        }
        return if (providerVersion == VERIFIED_PROVIDER_VERSION) Decision(true, Reason.AUTO_VERIFIED)
            else Decision(false, Reason.VERSION_UNVERIFIED)
    }
}
