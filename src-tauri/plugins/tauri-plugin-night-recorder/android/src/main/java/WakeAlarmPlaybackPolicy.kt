package com.plugin.night_recorder

import com.plugin.night_recorder.WakeAlarmPolicy.Ticket

/** Pure boundaries for the separate alarm output; no microphone controls. */
internal object WakeAlarmPlaybackPolicy {
    const val MAX_PLAYBACK_MS = 180_000L
    const val CHECK_INTERVAL_MS = 2_000L
    const val MAX_PREPARE_MS = 10_000L
    fun shouldContinue(authorized: Boolean, currentClaim: Boolean, focus: Boolean, elapsedMs: Long): Boolean =
        authorized && currentClaim && focus && elapsedMs in 0 until MAX_PLAYBACK_MS
    fun matchesStop(ticket: Ticket?, id: String?, revision: String?): Boolean =
        ticket != null && id == ticket.rule.id && revision == ticket.revision
}
