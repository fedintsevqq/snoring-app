package com.plugin.night_recorder

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test
import com.plugin.night_recorder.WakeAlarmPolicy.Access
import com.plugin.night_recorder.WakeAlarmPolicy.AlarmClockPort
import com.plugin.night_recorder.WakeAlarmPolicy.Capability
import com.plugin.night_recorder.WakeAlarmPolicy.Delivery
import com.plugin.night_recorder.WakeAlarmPolicy.Ledger
import com.plugin.night_recorder.WakeAlarmPolicy.Rule
import com.plugin.night_recorder.WakeAlarmPolicy.State
import com.plugin.night_recorder.WakeAlarmPolicy.Ticket
import com.plugin.night_recorder.WakeAlarmPolicy.Trigger

class WakeAlarmPolicyTest {
    private val id = "11111111-1111-4111-8111-111111111111"
    private val rev = "22222222-2222-4222-8222-222222222222"
    private val rev2 = "33333333-3333-4333-8333-333333333333"
    private val utc = ZoneId.of("UTC")
    private fun time(value: String) = Instant.parse(value)
    private fun rule(value: String = "07:00", repeat: Set<DayOfWeek> = emptySet()) = Rule(id, LocalTime.parse(value), repeat)
    private class Port(var access: Access = Access(34, true, true, true)) : AlarmClockPort {
        var reads = 0
        var fail = false
        var readFails = false
        val scheduled = mutableListOf<Ticket>()
        val cancelled = mutableListOf<String>()
        override fun readAccess(): Access { reads++; check(!readFails); return access }
        override fun setAlarmClock(ticket: Ticket) { check(!fail); scheduled.add(ticket) }
        override fun cancelAlarmClock(pendingIntentUri: String) { check(!fail); cancelled.add(pendingIntentUri) }
    }
    @Test fun exactAccessMatrix() {
        assertEquals(Capability.UNSUPPORTED, WakeAlarmPolicy.capability(Access(25, true,true,true)))
        for (sdk in 26..30) assertEquals(Capability.AVAILABLE, WakeAlarmPolicy.capability(Access(sdk,null,true,true)))
        for (sdk in 31..37) {
            assertEquals(Capability.EXACT_ACCESS_REQUIRED, WakeAlarmPolicy.capability(Access(sdk,false,true,true)))
            assertEquals(Capability.UNKNOWN, WakeAlarmPolicy.capability(Access(sdk,null,true,true)))
            assertEquals(Capability.NOTIFICATIONS_REQUIRED, WakeAlarmPolicy.capability(Access(sdk,true,false,true)))
            assertEquals(Capability.CHANNEL_BLOCKED, WakeAlarmPolicy.capability(Access(sdk,true,true,false)))
            assertEquals(Capability.UNKNOWN, WakeAlarmPolicy.capability(Access(sdk,true,null,true)))
            assertEquals(Capability.UNKNOWN, WakeAlarmPolicy.capability(Access(sdk,true,true,null)))
            assertEquals(Capability.AVAILABLE, WakeAlarmPolicy.capability(Access(sdk,true,true,true)))
        }
    }
    @Test fun oneShotRollsTomorrowWhenPastOrEqual() {
        for (now in listOf("2026-12-27T07:00:00Z","2026-12-27T07:00:01Z"))
            assertEquals(time("2026-12-28T07:00:00Z"),WakeAlarmPolicy.next(rule(),time(now),utc)!!.target)
        assertEquals(time("2026-12-27T07:00:00Z"),WakeAlarmPolicy.next(rule(),time("2026-12-27T06:59:59Z"),utc)!!.target)
    }
    @Test fun weeklyRolloverAndConsumedDate() {
        val monday = rule(repeat=setOf(DayOfWeek.MONDAY))
        assertEquals(time("2026-12-28T07:00:00Z"), WakeAlarmPolicy.next(monday,time("2026-12-27T23:59:00Z"),utc)!!.target)
        val occurrence=WakeAlarmPolicy.next(monday,time("2026-12-28T06:50:00Z"),utc)!!
        assertEquals(time("2027-01-04T07:00:00Z"),WakeAlarmPolicy.next(monday,time("2026-12-28T06:50:00Z"),utc,occurrence.localDate)!!.target)
    }
    @Test fun dstGapAndOverlap() {
        val berlin=ZoneId.of("Europe/Berlin")
        val at0230=rule("02:30")
        assertEquals(time("2026-03-29T01:30:00Z"),WakeAlarmPolicy.next(at0230,time("2026-03-29T00:00:00Z"),berlin)!!.target)
        assertEquals(time("2026-10-25T00:30:00Z"),WakeAlarmPolicy.next(at0230,time("2026-10-25T00:00:00Z"),berlin)!!.target)
        assertEquals(time("2026-10-26T01:30:00Z"),WakeAlarmPolicy.next(at0230,time("2026-10-25T00:31:00Z"),berlin)!!.target)
    }
    @Test fun noAutomaticOrForgedRestore() {
        val p=Port(); val now=time("2026-12-27T00:00:00Z")
        for(trigger in listOf(Trigger.AUTOMATIC_UNAUTHORIZED,Trigger.RESTORE_CONFIRMED)) assertEquals(State.NOT_CONFIRMED,WakeAlarmPolicy.schedule(p,rule(),now,utc,trigger).state)
        assertEquals(0,p.reads); assertTrue(p.scheduled.isEmpty())
    }
    @Test fun noAlarmWithoutExactAccessOrOnException() {
        val p=Port(Access(34,false,true,true)); val now=time("2026-12-27T00:00:00Z")
        assertEquals(State.NOT_SCHEDULED,WakeAlarmPolicy.schedule(p,rule(),now,utc,Trigger.EXPLICIT_USER).state)
        p.access=Access(34,true,true,true); p.readFails=true
        assertEquals(Capability.UNKNOWN,WakeAlarmPolicy.schedule(p,rule(),now,utc,Trigger.EXPLICIT_USER).capability)
        p.readFails=false;p.fail=true
        val failed=WakeAlarmPolicy.schedule(p,rule(),now,utc,Trigger.EXPLICIT_USER)
        assertEquals(State.UNKNOWN,failed.state);assertNull(failed.ticket);assertTrue(p.scheduled.isEmpty())
    }
    @Test fun stableIdentityAndCancelEvenWhenPermissionRevoked() {
        val p=Port();val now=time("2026-12-27T00:00:00Z")
        val first=WakeAlarmPolicy.schedule(p,rule(),now,utc,Trigger.EXPLICIT_USER,revision={rev})
        val edited=WakeAlarmPolicy.schedule(p,rule("08:00"),now,utc,Trigger.EXPLICIT_USER,revision={rev2})
        assertEquals(State.ACCEPTED,first.state);assertEquals(State.ACCEPTED,edited.state)
        assertEquals(first.ticket!!.rule.pendingIntentUri,edited.ticket!!.rule.pendingIntentUri)
        assertNotEquals(first.ticket.revision,edited.ticket.revision)
        p.access=Access(34,false,false,false)
        assertEquals(State.CANCEL_REQUEST_ACCEPTED,WakeAlarmPolicy.cancel(p,rule(),Trigger.EXPLICIT_USER).state)
        assertEquals(listOf(rule().pendingIntentUri),p.cancelled)
        p.fail=true;assertEquals(State.UNKNOWN,WakeAlarmPolicy.cancel(p,rule(),Trigger.EXPLICIT_USER).state)
        assertEquals(State.NOT_CONFIRMED,WakeAlarmPolicy.cancel(p,rule(),Trigger.AUTOMATIC_UNAUTHORIZED).state)
    }
    @Test fun deliveryGuardRejectsOldNewEarlyLateAndConsumed() {
        val p=Port();val now=time("2026-12-27T00:00:00Z")
        val ticket=WakeAlarmPolicy.schedule(p,rule(),now,utc,Trigger.EXPLICIT_USER,revision={rev}).ticket!!
        val ledger=Ledger(ticket,true);val delivery=Delivery(id,rev,ticket.occurrence.target.toEpochMilli());val target=ticket.occurrence.target
        assertTrue(WakeAlarmPolicy.receiverAccepts(ledger,delivery,target))
        assertTrue(WakeAlarmPolicy.receiverAccepts(ledger,delivery,target.plusSeconds(299)))
        for(bad in listOf(delivery.copy(id=null),delivery.copy(revision=rev2),delivery.copy(targetEpochMs=0))) assertFalse(WakeAlarmPolicy.receiverAccepts(ledger,bad,target))
        assertFalse(WakeAlarmPolicy.receiverAccepts(ledger,delivery,target.minusMillis(1)))
        assertFalse(WakeAlarmPolicy.receiverAccepts(ledger,delivery,target.plusSeconds(300)))
        assertFalse(WakeAlarmPolicy.receiverAccepts(ledger.copy(consumed=true),delivery,target))
        assertFalse(WakeAlarmPolicy.receiverAccepts(ledger.copy(approved=false),delivery,target))
        assertFalse(WakeAlarmPolicy.receiverAccepts(null,delivery,target))
    }
    @Test fun restoreOneShotPreservesTargetAndNeverReschedulesPast() {
        val p=Port();val now=time("2026-12-27T00:00:00Z");val r=rule()
        val first=WakeAlarmPolicy.schedule(p,r,now,utc,Trigger.EXPLICIT_USER,revision={rev}).ticket!!
        val ledger=Ledger(first,true)
        val restored=WakeAlarmPolicy.schedule(p,r,now,ZoneId.of("Asia/Tokyo"),Trigger.RESTORE_CONFIRMED,ledger,revision={rev2})
        assertEquals(first.occurrence,restored.ticket!!.occurrence)
        assertEquals(State.NOT_SCHEDULED,WakeAlarmPolicy.schedule(p,r,first.occurrence.target,utc,Trigger.RESTORE_CONFIRMED,ledger).state)
        assertEquals(State.NOT_CONFIRMED,WakeAlarmPolicy.schedule(p,rule("08:00"),now,utc,Trigger.RESTORE_CONFIRMED,ledger).state)
    }
    @Test fun restoreRecurringLocalTimeAndConsumedWeekday() {
        val p=Port(); val now=time("2026-12-28T00:00:00Z");val r=rule(repeat=setOf(DayOfWeek.MONDAY))
        val first=WakeAlarmPolicy.schedule(p,r,now,utc,Trigger.EXPLICIT_USER,revision={rev}).ticket!!
        val berlin=ZoneId.of("Europe/Berlin")
        val restored=WakeAlarmPolicy.schedule(p,r,now,berlin,Trigger.RESTORE_CONFIRMED,Ledger(first,true),revision={rev2})
        assertEquals(time("2026-12-28T06:00:00Z"),restored.ticket!!.occurrence.target)
        val next=WakeAlarmPolicy.schedule(p,r,now,berlin,Trigger.RESTORE_CONFIRMED,Ledger(first,true,true),revision={rev2})
        assertEquals(time("2027-01-04T06:00:00Z"),next.ticket!!.occurrence.target)
    }
    @Test fun malformedIdAndSubminuteRuleRejected() {
        assertTrue(runCatching { Rule("../alarm",LocalTime.NOON,emptySet()) }.isFailure)
        assertTrue(runCatching { Rule(id,LocalTime.parse("07:00:01"),emptySet()) }.isFailure)
    }
}
