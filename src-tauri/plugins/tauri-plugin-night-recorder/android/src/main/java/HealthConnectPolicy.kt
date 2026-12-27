package com.plugin.night_recorder

internal data class HealthConnectRange(val start: Long, val end: Long) {
    fun contains(time: Long) = time >= start && time < end
    fun clip(from: Long, to: Long): Pair<Long, Long>? {
        val left = maxOf(start, from)
        val right = minOf(end, to)
        return if (left < right) left to right else null
    }
}
internal fun healthConnectRange(start: Double, end: Double, confirmed: Boolean, now: Long): HealthConnectRange? =
    if (!confirmed || !start.isFinite() || !end.isFinite() || start <= 0 ||
        start % 1 != 0.0 || end % 1 != 0.0 || end <= start ||
        end - start > 86_400_000 || end > now + 300_000.0) null
    else HealthConnectRange(start.toLong(), end.toLong())

/** Bounded even if a provider returns cyclic tokens or an unexpectedly dense record. */
internal class HealthConnectPageBudget(private val maxPages: Int = 25, private val maxPoints: Int = 5000) {
    private var pages = 0
    private var points = 0
    private val tokens = mutableSetOf<String>()
    fun beginPage(): Boolean {
        if (pages >= maxPages) return false
        pages++
        return true
    }
    fun acceptPoint(): Boolean {
        if (points >= maxPoints) return false
        points++
        return true
    }
    fun canAdvance(token: String): Boolean =
        pages < maxPages && points < maxPoints && tokens.add(token)
}


/** Sticky, fail-closed foreground gate, including ownership of the partial preview. */
internal class HealthConnectCollection<T> {
    private enum class State { WAITING_PERMISSION, COLLECTING, INVALIDATED }
    private var state = State.WAITING_PERMISSION
    private val values = mutableListOf<T>()

    fun begin(foreground: Boolean): Boolean {
        if (state != State.WAITING_PERMISSION) return false
        state = if (foreground) State.COLLECTING else State.INVALIDATED
        return state == State.COLLECTING
    }
    fun foregroundLost(): Boolean {
        if (state != State.COLLECTING) return false
        state = State.INVALIDATED
        values.clear()
        return true
    }
    fun canRead(foreground: Boolean): Boolean {
        if (!foreground) foregroundLost()
        return state == State.COLLECTING && foreground
    }
    fun add(value: T): Boolean {
        if (state != State.COLLECTING) return false
        values.add(value)
        return true
    }
    fun snapshot(foreground: Boolean): List<T>? =
        if (canRead(foreground)) values.toList() else null
}
