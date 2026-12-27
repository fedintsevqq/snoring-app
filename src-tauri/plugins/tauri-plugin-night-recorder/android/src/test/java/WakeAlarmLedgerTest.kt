package com.plugin.night_recorder

import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test
import com.plugin.night_recorder.WakeAlarmPolicy.Access
import com.plugin.night_recorder.WakeAlarmPolicy.AlarmClockPort
import com.plugin.night_recorder.WakeAlarmPolicy.Delivery
import com.plugin.night_recorder.WakeAlarmPolicy.Rule
import com.plugin.night_recorder.WakeAlarmPolicy.State
import com.plugin.night_recorder.WakeAlarmPolicy.Ticket
import com.plugin.night_recorder.WakeAlarmPolicy.Trigger
import com.plugin.night_recorder.WakeAlarmLedger.Entry
import com.plugin.night_recorder.WakeAlarmLedger.Phase

class WakeAlarmLedgerTest {
    private val rule=Rule("11111111-1111-4111-8111-111111111111",LocalTime.of(7,0),emptySet())
    private val now=Instant.parse("2026-12-27T00:00:00Z")
    private val zone=ZoneId.of("UTC")
    private class Store: WakeAlarmLedger.Store {
        var entry: Entry?=null
        var fail: Phase?=null
        var mutateOnFailure=false
        override fun read(id:String):Entry?=entry?.takeIf{it.ticket.rule.id==id}
        override fun write(entry:Entry):Boolean { if(entry.phase==fail){if(mutateOnFailure)this.entry=entry;return false};this.entry=entry;return true }
    }
    private class Port(private val store:Store):AlarmClockPort {
        var writes=0
        var cancels=0
        var failSchedule=false
        var failCancel=false
        override fun readAccess()=Access(34,true,true,true)
        override fun setAlarmClock(ticket:Ticket){assertEquals(Phase.PREPARED,store.entry?.phase);assertEquals(ticket,store.entry?.ticket);writes++;check(!failSchedule)}
        override fun cancelAlarmClock(pendingIntentUri:String){assertEquals(Phase.CANCELLING,store.entry?.phase);cancels++;check(!failCancel)}
    }
    private data class Fixture(val store:Store,val port:Port,val ledger:WakeAlarmLedger)
    private fun fixture(enabled:Boolean=true):Fixture {val s=Store();val p=Port(s);return Fixture(s,p,WakeAlarmLedger(s,p){enabled})}
    private fun delivery(t:Ticket)=Delivery(t.rule.id,t.revision,t.occurrence.target.toEpochMilli())
    @Test fun dormantFeatureNeverSchedulesOrClaims() {
        val f=fixture(false)
        assertEquals(State.NOT_SCHEDULED,f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).state)
        assertEquals(0,f.port.writes);assertNull(f.store.entry)
        assertNull(f.ledger.claim(Delivery(rule.id,null,null),now))
    }
    @Test fun acceptedScheduleIsClaimedAtMostOnceWithPersistedRevision() {
        val f=fixture();val ticket=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        assertEquals(Phase.ACCEPTED,f.store.entry!!.phase)
        assertEquals(ticket,f.ledger.claim(delivery(ticket),ticket.occurrence.target))
        assertEquals(Phase.CLAIMED,f.store.entry!!.phase)
        assertNull(f.ledger.claim(delivery(ticket),ticket.occurrence.target.plusSeconds(1)))
        val reopened=WakeAlarmLedger(f.store,f.port){true}
        assertNull(reopened.claim(delivery(ticket),ticket.occurrence.target.plusSeconds(1)))
    }
    @Test fun preparedFailureNeverCallsOS() {
        val f=fixture();f.store.fail=Phase.PREPARED
        assertEquals(State.UNKNOWN,f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).state)
        assertEquals(0,f.port.writes);assertNull(f.store.entry)
    }
    @Test fun failedOSAndFailedAcceptCommitBothLeaveNonDeliverablePrepared() {
        for(failOS in listOf(true,false)) {
            val f=fixture();f.port.failSchedule=failOS;if(!failOS)f.store.fail=Phase.ACCEPTED
            assertEquals(State.UNKNOWN,f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).state)
            val entry=f.store.entry!!;assertEquals(Phase.PREPARED,entry.phase)
            assertNull(f.ledger.claim(delivery(entry.ticket),entry.ticket.occurrence.target))
            assertEquals(State.UNKNOWN,f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).state)
            f.store.fail=null;assertEquals(State.CANCEL_REQUEST_ACCEPTED,f.ledger.cancel(rule,Trigger.EXPLICIT_USER).state)
            assertEquals(Phase.CANCELLED,f.store.entry!!.phase)
        }
    }
    @Test fun oldRevisionCannotClaimReplacement() {
        val f=fixture();val old=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        val next=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        assertNotEquals(old.revision,next.revision);assertNull(f.ledger.claim(delivery(old),old.occurrence.target))
        assertEquals(next,f.ledger.claim(delivery(next),next.occurrence.target))
    }
    @Test fun cancelFailureBlocksClaimsAndRetrySucceeds() {
        val f=fixture();val ticket=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        f.port.failCancel=true;assertEquals(State.UNKNOWN,f.ledger.cancel(rule,Trigger.EXPLICIT_USER).state)
        assertEquals(Phase.CANCELLING,f.store.entry!!.phase);assertNull(f.ledger.claim(delivery(ticket),ticket.occurrence.target))
        f.port.failCancel=false;assertEquals(State.CANCEL_REQUEST_ACCEPTED,f.ledger.cancel(rule,Trigger.EXPLICIT_USER).state)
        assertEquals(Phase.CANCELLED,f.store.entry!!.phase)
    }
    @Test fun claimCommitFailureNeverAuthorizesDelivery() {
        val f=fixture();val ticket=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        f.store.fail=Phase.CLAIMED;assertNull(f.ledger.claim(delivery(ticket),ticket.occurrence.target))
        assertEquals(Phase.ACCEPTED,f.store.entry!!.phase)
    }
    @Test fun failedAcceptCommitWithMutatedMemoryStillCannotClaim() {
        val f=fixture();f.store.fail=Phase.ACCEPTED;f.store.mutateOnFailure=true
        assertEquals(State.UNKNOWN,f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).state)
        val entry=f.store.entry!!;assertEquals(Phase.ACCEPTED,entry.phase)
        assertNull(f.ledger.claim(delivery(entry.ticket),entry.ticket.occurrence.target))
        assertTrue(runCatching{f.ledger.status(rule.id)}.isFailure)
        f.store.fail=null;assertEquals(State.CANCEL_REQUEST_ACCEPTED,f.ledger.cancel(rule,Trigger.EXPLICIT_USER).state)
        assertEquals(Phase.CANCELLED,f.ledger.status(rule.id)!!.phase)
    }
    @Test fun playbackClaimCannotReplayOrSurviveCancellation() {
        val f=fixture();val t=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        assertNull(f.ledger.claimPlayback(delivery(t),t.occurrence.target))
        assertEquals(t,f.ledger.claim(delivery(t),t.occurrence.target))
        assertEquals(t,f.ledger.claimPlayback(delivery(t),t.occurrence.target))
        assertTrue(f.ledger.playbackValid(t))
        assertNull(f.ledger.claimPlayback(delivery(t),t.occurrence.target))
        assertEquals(State.CANCEL_REQUEST_ACCEPTED,f.ledger.cancel(rule,Trigger.EXPLICIT_USER).state)
        assertFalse(f.ledger.playbackValid(t));f.ledger.finishPlayback(t)
        assertEquals(Phase.CANCELLED,f.store.entry!!.phase)
    }
    @Test fun playbackFinishNeverOverwritesNewRevision() {
        val f=fixture();val t=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        f.ledger.claim(delivery(t),t.occurrence.target);f.ledger.claimPlayback(delivery(t),t.occurrence.target)
        val replacement=f.ledger.schedule(rule,now,zone,Trigger.EXPLICIT_USER).ticket!!
        f.ledger.finishPlayback(t)
        assertEquals(replacement,f.store.entry!!.ticket);assertEquals(Phase.ACCEPTED,f.store.entry!!.phase)
    }
    @Test fun automaticDraftCannotPersistOrSchedule() {
        val f=fixture();assertEquals(State.NOT_CONFIRMED,f.ledger.schedule(rule,now,zone,Trigger.AUTOMATIC_UNAUTHORIZED).state)
        assertEquals(0,f.port.writes);assertNull(f.store.entry)
        assertEquals(State.NOT_CONFIRMED,f.ledger.schedule(rule,now,zone,Trigger.RESTORE_CONFIRMED).state)
    }
}
