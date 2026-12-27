package com.plugin.night_recorder

/** Opt-in diagnostic only, never automatic on ordinary debug or release launches. */
internal object QaWebViewLayerPolicy {
    const val EXTRA = "snorvox_qa_software_webview"

    fun shouldApply(debuggable: Boolean, hardware: String, requested: Boolean?): Boolean =
        debuggable && (hardware == "ranchu" || hardware == "goldfish") && requested == true
}
