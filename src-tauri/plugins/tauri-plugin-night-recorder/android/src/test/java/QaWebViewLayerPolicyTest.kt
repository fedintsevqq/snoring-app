package com.plugin.night_recorder

import org.junit.Assert.*
import org.junit.Test
import com.plugin.night_recorder.QaWebViewLayerPolicy.Override
import com.plugin.night_recorder.QaWebViewLayerPolicy.Reason

class QaWebViewLayerPolicyTest {
    private val affected = "113.0.5672.136"

    @Test fun exactVerifiedEmulatorProviderUsesAutomaticCompatibility() {
        for (hardware in listOf("ranchu", "goldfish")) for (debug in listOf(false, true)) {
            val decision = QaWebViewLayerPolicy.decide(debug, hardware, affected, Override.ABSENT)
            assertTrue(decision.software)
            assertEquals(Reason.AUTO_VERIFIED, decision.reason)
        }
    }

    @Test fun physicalUnknownAndSubstringHardwareNeverApplyEvenWithDebugOverride() {
        for (hardware in listOf(null, "qcom", "mt6895", "exynos", "", "unknown", "ranchu-device", "notgoldfish")) {
            for (mode in Override.values()) {
                val decision = QaWebViewLayerPolicy.decide(true, hardware, affected, mode)
                assertFalse(decision.software)
                assertEquals(Reason.NON_EMULATOR, decision.reason)
            }
        }
    }

    @Test fun providerMustMatchExactKnownVersionUnlessDebugExplicitlyOverridden() {
        for (version in listOf(null, "", "113", "113.0.5672.135", "113.0.5672.137", "114.0.0.0", "$affected-beta")) {
            for (debug in listOf(false, true)) {
                val decision = QaWebViewLayerPolicy.decide(debug, "ranchu", version, Override.ABSENT)
                assertFalse(decision.software)
                assertEquals(Reason.VERSION_UNVERIFIED, decision.reason)
            }
        }
    }

    @Test fun debugExplicitBooleanAllowsControlledAbOnEmulatorOnly() {
        for (version in listOf(null, affected, "140.0.0.0")) {
            val forceSoftware = QaWebViewLayerPolicy.decide(true, "ranchu", version, Override.SOFTWARE)
            val forceDefault = QaWebViewLayerPolicy.decide(true, "ranchu", version, Override.DEFAULT)
            assertTrue(forceSoftware.software)
            assertEquals(Reason.DEBUG_FORCE_SOFTWARE, forceSoftware.reason)
            assertFalse(forceDefault.software)
            assertEquals(Reason.DEBUG_FORCE_DEFAULT, forceDefault.reason)
        }
    }

    @Test fun releaseIgnoresEveryOverrideAndUsesOnlyExactVerifiedAutoRule() {
        for (mode in Override.values()) {
            assertEquals(Reason.AUTO_VERIFIED, QaWebViewLayerPolicy.decide(false, "ranchu", affected, mode).reason)
            val unknown = QaWebViewLayerPolicy.decide(false, "ranchu", null, mode)
            assertFalse(unknown.software)
            assertEquals(Reason.VERSION_UNVERIFIED, unknown.reason)
        }
    }

    @Test fun malformedExtraCannotForceEitherLayer() {
        assertEquals(Override.ABSENT, QaWebViewLayerPolicy.parseOverride(false, true))
        assertEquals(Override.SOFTWARE, QaWebViewLayerPolicy.parseOverride(true, true))
        assertEquals(Override.DEFAULT, QaWebViewLayerPolicy.parseOverride(true, false))
        for (bad in listOf(null, "true", "false", 1, 0, byteArrayOf(1))) {
            assertEquals(Override.MALFORMED, QaWebViewLayerPolicy.parseOverride(true, bad))
        }
        val known = QaWebViewLayerPolicy.decide(true, "ranchu", affected, Override.MALFORMED)
        val unknown = QaWebViewLayerPolicy.decide(true, "ranchu", null, Override.MALFORMED)
        assertTrue(known.software)
        assertFalse(unknown.software)
        assertEquals(Reason.AUTO_VERIFIED, known.reason)
        assertEquals(Reason.VERSION_UNVERIFIED, unknown.reason)
    }

    @Test fun extraNameIsStableForAdbHarness() {
        assertEquals("snorvox_qa_software_webview", QaWebViewLayerPolicy.EXTRA)
    }
}
