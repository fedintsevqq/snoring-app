package com.plugin.night_recorder

import org.junit.Assert.*
import org.junit.Test

class QaWebViewLayerPolicyTest {
    @Test fun onlyExplicitDebugEmulatorOptInApplies() {
        for (hardware in listOf("ranchu", "goldfish")) {
            for (debug in listOf(false, true)) {
                for (requested in listOf(null, false, true)) {
                    assertEquals(debug && requested == true, QaWebViewLayerPolicy.shouldApply(debug, hardware, requested))
                }
            }
        }
    }

    @Test fun physicalUnknownAndSubstringHardwareNeverApply() {
        for (hardware in listOf("qcom", "mt6895", "exynos", "", "unknown", "ranchu-device", "notgoldfish")) {
            assertFalse(QaWebViewLayerPolicy.shouldApply(true, hardware, true))
        }
    }

    @Test fun extraNameIsStableForAdbHarness() {
        assertEquals("snorvox_qa_software_webview", QaWebViewLayerPolicy.EXTRA)
    }
}
