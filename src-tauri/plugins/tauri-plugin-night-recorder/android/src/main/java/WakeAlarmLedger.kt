package com.plugin.night_recorder

import java.time.Instant
import java.time.ZoneId
import com.plugin.night_recorder.WakeAlarmPolicy.AlarmClockPort
import com.plugin.night_recorder.WakeAlarmPolicy.Capability
import com.plugin.night_recorder.WakeAlarmPolicy.Delivery
import com.plugin.night_recorder.WakeAlarmPolicy.Ledger
import com.plugin.night_recorder.WakeAlarmPolicy.Result
import com.plugin.night_recorder.WakeAlarmPolicy.Rule
import com.plugin.night_recorder.WakeAlarmPolicy.State
import com.plugin.night_recorder.WakeAlarmPolicy.Ticket
import com.plugin.night_recorder.WakeAlarmPolicy.Trigger

/** Transaction journal. Any interrupted or partially failed operation remains
 * non-deliverable; never claim an OS alarm from an unverified journal entry. */
internal class WakeAlarmLedger(
    private val store: Store,
    private val port: AlarmClockPort,
    private val enabled: () -> Boolean,
) {
    enum class Phase { PREPARED, ACCEPTED, CANCELLING, CANCELLED, CLAIMED, PLAYBACK_CLAIMED, PLAYBACK_FINISHED }
    data class Entry(val ticket: Ticket, val phase: Phase)
    interface Store {
        fun read(id: String): Entry?
        /** Must be durable before returning true. */
        fun write(entry: Entry): Boolean
    }
    // SharedPreferences can change its in-memory map even if disk commit fails.
    // Never trust a later read of that uncommitted value in the same process.
    private val blocked = mutableSetOf<String>()
    private fun persist(entry: Entry) {
        if (!runCatching { store.write(entry) }.getOrDefault(false)) {
            blocked.add(entry.ticket.rule.id)
            error("alarm_ledger_write_failed")
        }
    }
    private fun unknown() = Result(State.UNKNOWN, Capability.UNKNOWN)
    private fun disabled() = Result(State.NOT_SCHEDULED, Capability.UNSUPPORTED)

    /** Serialize every mutating command/receiver in one native singleton. Do not
     * expose this as scheduler until feature flag and physical-device QA pass. */
    @Synchronized fun schedule(rule: Rule, now: Instant, zone: ZoneId, trigger: Trigger): Result {
        if (!enabled()) return disabled()
        if (rule.id in blocked) return unknown()
        return runCatching {
            val previous = store.read(rule.id)
            if (previous != null && previous.phase in setOf(Phase.PREPARED, Phase.CANCELLING)) return unknown()
            val confirmed = previous?.let {
                when(it.phase) {
                    Phase.ACCEPTED -> Ledger(it.ticket,true)
                    Phase.CLAIMED, Phase.PLAYBACK_CLAIMED, Phase.PLAYBACK_FINISHED -> Ledger(it.ticket,true,true)
                    else -> null
                }
            }
            // PREPARED must be written before touching OS; ACCEPTED is committed
            // only after it returns. If the second write fails, receiver refuses.
            val transactionalPort = object : AlarmClockPort by port {
                override fun setAlarmClock(ticket: Ticket) {
                    persist(Entry(ticket,Phase.PREPARED))
                    port.setAlarmClock(ticket)
                    persist(Entry(ticket,Phase.ACCEPTED))
                }
            }
            WakeAlarmPolicy.schedule(transactionalPort,rule,now,zone,trigger,confirmed)
        }.getOrElse { unknown() }
    }
    /** Cancel journal first, then OS. Claim fails even if OS cancellation fails.
     * Retry cancel after PREPARED/CANCELLING failures using same stable identity. */
    @Synchronized fun cancel(rule: Rule, trigger: Trigger): Result {
        if (trigger != Trigger.EXPLICIT_USER) return Result(State.NOT_CONFIRMED,Capability.UNKNOWN)
        return runCatching {
            val previous = store.read(rule.id)
            if (previous != null) persist(previous.copy(phase=Phase.CANCELLING))
            val result = WakeAlarmPolicy.cancel(port,rule,trigger)
            if (result.state == State.CANCEL_REQUEST_ACCEPTED) {
                if (previous != null) persist(previous.copy(phase=Phase.CANCELLED))
                blocked.remove(rule.id)
            }
            result
        }.getOrElse { unknown() }
    }
    /** Atomic compare-and-claim under singleton lock; caller may not ring unless
     * claim committed. CLAIMED is receipt of due event, not evidence of sound. */
    @Synchronized fun claim(delivery: Delivery, now: Instant): Ticket? {
        if (!enabled()) return null
        val id = delivery.id ?: return null
        if (id in blocked) return null
        return runCatching {
            val entry = store.read(id) ?: return null
            if (entry.phase != Phase.ACCEPTED || !WakeAlarmPolicy.receiverAccepts(Ledger(entry.ticket,true),delivery,now)) return null
            persist(entry.copy(phase=Phase.CLAIMED))
            entry.ticket
        }.getOrNull()
    }
    /** Second atomic gate prevents replay of a claimed service start. */
    @Synchronized fun claimPlayback(delivery: Delivery, now: Instant): Ticket? {
        if (!enabled()) return null
        val id=delivery.id ?: return null
        if (id in blocked) return null
        return runCatching {
            val entry=store.read(id) ?: return null
            if(entry.phase!=Phase.CLAIMED || !WakeAlarmPolicy.receiverAccepts(Ledger(entry.ticket,true),delivery,now)) return null
            persist(entry.copy(phase=Phase.PLAYBACK_CLAIMED));entry.ticket
        }.getOrNull()
    }
    @Synchronized fun playbackValid(ticket: Ticket): Boolean = enabled() && runCatching {
        val entry=status(ticket.rule.id)
        entry!=null && entry.phase==Phase.PLAYBACK_CLAIMED && entry.ticket==ticket
    }.getOrDefault(false)
    @Synchronized fun finishPlayback(ticket: Ticket) {
        runCatching {
            val entry=status(ticket.rule.id)
            if(entry!=null && entry.phase==Phase.PLAYBACK_CLAIMED && entry.ticket==ticket) persist(entry.copy(phase=Phase.PLAYBACK_FINISHED))
        }
    }
    @Synchronized fun status(id: String): Entry? {
        check(id !in blocked) { "alarm_ledger_unknown" }
        return store.read(id)
    }
}
