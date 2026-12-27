package com.plugin.night_recorder

import org.junit.Assert.*
import org.junit.Test

class HealthConnectPolicyTest {
    private val now = 1_700_000_000_000L

    @Test fun selectedNightRequiresConfirmationAndBoundedIntegralEpoch() {
        assertNull(healthConnectRange(0.0,1.0,true,now))
        assertNull(healthConnectRange(now.toDouble(),now+1.0,false,now))
        assertNull(healthConnectRange(Double.NaN,now.toDouble(),true,now))
        assertNull(healthConnectRange(now-1000.5,now.toDouble(),true,now))
        assertNull(healthConnectRange(now.toDouble(),now.toDouble(),true,now))
        assertNull(healthConnectRange(now-86_400_001.0,now.toDouble(),true,now))
        assertNull(healthConnectRange(now.toDouble(),now+300_001.0,true,now))
        assertEquals(HealthConnectRange(now-86_400_000,now),healthConnectRange(now-86_400_000.0,now.toDouble(),true,now))
    }

    @Test fun timestampsUseHalfOpenBoundaryAndOnlyOverlappingIntervalsAreClipped() {
        val range=HealthConnectRange(100,200)
        assertFalse(range.contains(99))
        assertTrue(range.contains(100))
        assertTrue(range.contains(199))
        assertFalse(range.contains(200))
        assertNull(range.clip(0,100))
        assertNull(range.clip(200,201))
        assertNull(range.clip(150,140))
        assertEquals(100L to 150L,range.clip(50,150))
        assertEquals(150L to 200L,range.clip(150,250))
        assertEquals(100L to 200L,range.clip(50,250))
    }

    @Test fun pageBudgetStopsRepeatedTokensAndBoundedPages() {
        val budget=HealthConnectPageBudget(maxPages=2,maxPoints=4)
        assertTrue(budget.beginPage())
        assertTrue(budget.canAdvance("one"))
        assertFalse(budget.canAdvance("one"))
        assertTrue(budget.beginPage())
        assertFalse(budget.canAdvance("two"))
        assertFalse(budget.beginPage())
    }

    @Test fun pointBudgetNeverAcceptsMoreThanConfiguredSamples() {
        val budget=HealthConnectPageBudget(maxPages=10,maxPoints=2)
        assertTrue(budget.beginPage())
        assertTrue(budget.acceptPoint())
        assertTrue(budget.acceptPoint())
        assertFalse(budget.acceptPoint())
        assertFalse(budget.canAdvance("one"))
    }

    @Test fun permissionSheetBeforeCollectionDoesNotInvalidateRead() {
        val collection = HealthConnectCollection<Int>()
        collection.foregroundLost()
        assertTrue(collection.begin(true))
        assertTrue(collection.add(1))
        assertEquals(listOf(1),collection.snapshot(true))
    }

    @Test fun collectingBackgroundThenResumeDiscardsEverythingAndCannotRestart() {
        val collection = HealthConnectCollection<Int>()
        assertTrue(collection.begin(true))
        assertTrue(collection.add(1))
        collection.foregroundLost()
        assertFalse(collection.canRead(true))
        assertFalse(collection.add(2))
        assertFalse(collection.begin(true))
        assertNull(collection.snapshot(true))
    }

    @Test fun observedLostFocusAlsoInvalidatesPendingResult() {
        val collection = HealthConnectCollection<Int>()
        assertTrue(collection.begin(true))
        assertTrue(collection.add(1))
        assertFalse(collection.canRead(false))
        assertFalse(collection.canRead(true))
        assertNull(collection.snapshot(true))
    }

    @Test fun cannotBeginWithoutForegroundOrPublishAfterLoss() {
        val notStarted = HealthConnectCollection<Int>()
        assertFalse(notStarted.begin(false))
        assertFalse(notStarted.begin(true))
        val collecting = HealthConnectCollection<Int>()
        assertTrue(collecting.begin(true))
        assertTrue(collecting.add(1))
        assertNull(collecting.snapshot(false))
        assertNull(collecting.snapshot(true))
    }
}
