package com.plugin.night_recorder

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class WakeAlarmPlaybackPolicyTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val rev="22222222-2222-4222-8222-222222222222"
    private val rule=WakeAlarmPolicy.Rule(id,LocalTime.of(7,0),emptySet())
    private val ticket=WakeAlarmPolicy.Ticket(rule,WakeAlarmPolicy.next(rule,Instant.parse("2026-12-27T00:00:00Z"),ZoneId.of("UTC"))!!,rev)
    @Test fun durationAndGateBoundaries() {
        for (elapsed in listOf(0L,1L,179999L)) assertTrue(WakeAlarmPlaybackPolicy.shouldContinue(true,true,true,elapsed))
        for (elapsed in listOf(-1L,180000L,Long.MAX_VALUE)) assertFalse(WakeAlarmPlaybackPolicy.shouldContinue(true,true,true,elapsed))
        for(authorized in listOf(false,true))for(claim in listOf(false,true))for(focus in listOf(false,true))
            assertEquals(authorized&&claim&&focus,WakeAlarmPlaybackPolicy.shouldContinue(authorized,claim,focus,0))
    }
    @Test fun stopOnlyMatchesCurrentAlarmAndRevision() {
        assertTrue(WakeAlarmPlaybackPolicy.matchesStop(ticket,id,rev))
        assertFalse(WakeAlarmPlaybackPolicy.matchesStop(ticket,id,id))
        assertFalse(WakeAlarmPlaybackPolicy.matchesStop(ticket,null,rev))
        assertFalse(WakeAlarmPlaybackPolicy.matchesStop(null,id,rev))
    }
    @Test fun bridgeWeekdaysAndOptionalStatus() {
        val r=WakeAlarmBridgePolicy.rule(id,"06:05",listOf(0,1,6))
        assertEquals(setOf(DayOfWeek.SUNDAY,DayOfWeek.MONDAY,DayOfWeek.SATURDAY),r.repeat)
        assertEquals(LocalTime.of(6,5),r.localTime)
        assertNull(WakeAlarmBridgePolicy.optionalRule(null,null,null))
        assertTrue(runCatching{WakeAlarmBridgePolicy.optionalRule(id,null,null)}.isFailure)
    }
    @Test fun bridgeRejectsInvalidConfigurationAndUnconfirmed() {
        for(days in listOf(emptyList(),listOf(-1),listOf(7),listOf(1,1)))assertTrue(runCatching{WakeAlarmBridgePolicy.rule(id,"07:00",days)}.isFailure)
        for(time in listOf("7:00","24:00","07:60","07:00:01"," 07:00"))assertTrue(runCatching{WakeAlarmBridgePolicy.rule(id,time,listOf(1))}.isFailure)
        assertTrue(runCatching{WakeAlarmBridgePolicy.canonicalId("../wake")}.isFailure)
        assertTrue(runCatching{WakeAlarmBridgePolicy.confirm(false)}.isFailure)
        assertTrue(runCatching{WakeAlarmBridgePolicy.confirm(null)}.isFailure)
        WakeAlarmBridgePolicy.confirm(true)
    }
}
