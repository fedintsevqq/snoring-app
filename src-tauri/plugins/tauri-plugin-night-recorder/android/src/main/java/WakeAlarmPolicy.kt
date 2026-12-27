package com.plugin.night_recorder

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.UUID

/** Pure native alarm policy: no permissions, OS calls, audio or microphone access. */
internal object WakeAlarmPolicy {
    enum class Capability { AVAILABLE, EXACT_ACCESS_REQUIRED, NOTIFICATIONS_REQUIRED, CHANNEL_BLOCKED, UNKNOWN, UNSUPPORTED }
    enum class State { ACCEPTED, NOT_SCHEDULED, NOT_CONFIRMED, CANCEL_REQUEST_ACCEPTED, UNKNOWN }
    enum class Trigger { EXPLICIT_USER, RESTORE_CONFIRMED, AUTOMATIC_UNAUTHORIZED }
    /** Null means query failed; never assume access from SDK version alone when required. */
    data class Access(val sdk: Int, val exact: Boolean?, val notifications: Boolean?, val channelEnabled: Boolean?)
    fun capability(access: Access): Capability = when {
        access.sdk < 26 -> Capability.UNSUPPORTED
        access.sdk >= 31 && access.exact == false -> Capability.EXACT_ACCESS_REQUIRED
        access.notifications == false -> Capability.NOTIFICATIONS_REQUIRED
        access.channelEnabled == false -> Capability.CHANNEL_BLOCKED
        (access.sdk >= 31 && access.exact != true) || access.notifications != true || access.channelEnabled != true -> Capability.UNKNOWN
        else -> Capability.AVAILABLE
    }
    data class Rule(val id: String, val localTime: LocalTime, val repeat: Set<DayOfWeek>) {
        init {
            require(canonicalUuid(id)) { "invalid_alarm_id" }
            require(localTime.second == 0 && localTime.nano == 0) { "minute_precision_required" }
        }
        /** URI identity independent of extras; unique stable ID for replace/cancel. */
        val pendingIntentUri: String get() = "xrapanet-wake://alarm/$id"
    }
    /** DST gap: forward by the gap; overlap: first occurrence only. Local weekday
     * is retained through timezone changes; consumed dates must not replay. */
    data class Occurrence(val target: Instant, val localDate: LocalDate, val zoneId: String)
    fun next(rule: Rule, now: Instant, zone: ZoneId, consumedThrough: LocalDate? = null): Occurrence? = runCatching {
        val today = now.atZone(zone).toLocalDate()
        for (offset in 0L..7L) {
            val day = today.plusDays(offset)
            if (consumedThrough != null && !day.isAfter(consumedThrough)) continue
            if (rule.repeat.isNotEmpty() && day.dayOfWeek !in rule.repeat) continue
            val target = day.atTime(rule.localTime).atZone(zone).withEarlierOffsetAtOverlap().toInstant()
            if (target.isAfter(now)) return Occurrence(target, day, zone.id)
        }
        null
    }.getOrNull()
    data class Ticket(val rule: Rule, val occurrence: Occurrence, val revision: String) {
        init { require(canonicalUuid(revision)) { "invalid_revision" } }
    }
    /** Persist only accepted tickets in a native ledger; atomic compare-and-claim
     * before receiver starts audio. Never trust raw WebView draft or intent extras. */
    data class Ledger(val ticket: Ticket, val approved: Boolean, val consumed: Boolean = false)
    data class Delivery(val id: String?, val revision: String?, val targetEpochMs: Long?)
    fun receiverAccepts(ledger: Ledger?, delivery: Delivery, now: Instant): Boolean {
        if (ledger == null || !ledger.approved || ledger.consumed) return false
        val ticket = ledger.ticket
        return delivery.id == ticket.rule.id && delivery.revision == ticket.revision &&
            delivery.targetEpochMs == ticket.occurrence.target.toEpochMilli() &&
            !now.isBefore(ticket.occurrence.target) &&
            now.isBefore(ticket.occurrence.target.plusSeconds(5 * 60)) // after this, report missed
    }
    /** Native adapter: setAlarmClock with explicit immutable PendingIntent keyed
     * by rule URI. Accepted only means OS call returned, not future delivery.
     * Serialize changes and reconcile unknown results through stable URI cancel. */
    interface AlarmClockPort {
        fun readAccess(): Access
        fun setAlarmClock(ticket: Ticket)
        fun cancelAlarmClock(pendingIntentUri: String)
    }
    data class Result(val state: State, val capability: Capability, val ticket: Ticket? = null)
    fun schedule(port: AlarmClockPort, rule: Rule, now: Instant, zone: ZoneId,
                 trigger: Trigger, confirmed: Ledger? = null,
                 revision: () -> String = { UUID.randomUUID().toString() }): Result {
        val explicitlyAllowed = trigger == Trigger.EXPLICIT_USER ||
            (trigger == Trigger.RESTORE_CONFIRMED && confirmed?.approved == true &&
                confirmed.ticket.rule == rule && (!confirmed.consumed || rule.repeat.isNotEmpty()))
        if (!explicitlyAllowed) return Result(State.NOT_CONFIRMED, Capability.UNKNOWN)
        val cap = runCatching { capability(port.readAccess()) }.getOrDefault(Capability.UNKNOWN)
        if (cap != Capability.AVAILABLE) return Result(State.NOT_SCHEDULED, cap)
        val occurrence = if (trigger == Trigger.RESTORE_CONFIRMED && rule.repeat.isEmpty()) {
            // Never regenerate an elapsed one-shot as tomorrow's alarm. Preserve
            // the confirmed absolute target on restore (including zone change).
            confirmed?.ticket?.occurrence?.takeIf { it.target.isAfter(now) }
        } else next(rule, now, zone, confirmed?.takeIf { trigger == Trigger.RESTORE_CONFIRMED && it.consumed }?.ticket?.occurrence?.localDate)
        if (occurrence == null) return Result(State.NOT_SCHEDULED, cap)
        return runCatching {
            val ticket = Ticket(rule, occurrence, revision())
            port.setAlarmClock(ticket)
            Result(State.ACCEPTED, cap, ticket)
        }.getOrElse { Result(State.UNKNOWN, cap) }
    }
    /** Cancel doesn't need alarm permission; preserve prior ledger on failure. */
    fun cancel(port: AlarmClockPort, rule: Rule, trigger: Trigger): Result {
        if (trigger != Trigger.EXPLICIT_USER) return Result(State.NOT_CONFIRMED, Capability.UNKNOWN)
        return runCatching {
            port.cancelAlarmClock(rule.pendingIntentUri)
            Result(State.CANCEL_REQUEST_ACCEPTED, Capability.UNKNOWN)
        }.getOrElse { Result(State.UNKNOWN, Capability.UNKNOWN) }
    }
    private fun canonicalUuid(value: String): Boolean = runCatching { UUID.fromString(value).toString() == value }.getOrDefault(false)
}
