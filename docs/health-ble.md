# Local BLE measurement decoding foundation

This work decodes **complete GATT characteristic values**, not Bluetooth advertisements or fragmented records. It is an offline, deterministic TypeScript layer. It does not discover, connect to, pair with, control, configure, diagnose from, or automatically import data from medical devices. No hardware/device compatibility or Bluetooth SIG qualification is claimed.

## Supported characteristic values

| Service (16-bit UUID)              | Characteristic                             | Payload size / scope                                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blood Pressure `1810` (BLS 1.1.1)  | `2A35` Blood Pressure Measurement          | 7–19 bytes: three SFLOAT pressures, optional calendar, pulse, user ID and status. Original mmHg/kPa retained; mmHg conversion separate.                                                      |
| Blood Pressure `1810`              | `2B34` Enhanced Blood Pressure Measurement | 7–20 bytes: same measurement fields plus optional 32-bit device timestamp/user-facing time and epoch selector. Clock data retained verbatim without assuming synchronization.                |
| Pulse Oximeter `1822` (PLXS 1.0.1) | `2A5E` Spot-check Measurement              | 5–19 bytes: SpO₂ and pulse, optional device calendar, clock-not-set flag, measurement status, 24-bit sensor status and pulse amplitude index.                                                |
| Pulse Oximeter `1822`              | `2A5F` Continuous Measurement              | 5–20 bytes: normal pair plus optional fast/slow pairs, measurement/sensor status and pulse amplitude index. Fast and slow readings aren't mixed with the standard reading.                   |
| Heart Rate `180D` (HRS 1.0)        | `2A37` Heart Rate Measurement              | 2–512 bytes, unsigned 8/16-bit BPM, supported/poor skin-contact indication, optional energy in kJ and RR intervals (1/1024 s). Zero RR retained in raw ticks but not treated as an interval. |

Intermediate cuff pressure (`2A36`, `2B35`), stored record envelopes/RACP (`2B36`), feature and control characteristics, unrelated GATT services, and proprietary payloads are **not** accepted as final readings. BLS and PLXS may support stored spot records, but this parser does not retrieve or deduplicate them. A continuous PLXS notification is a live measurement, not an overnight recording download. Legacy and enhanced BP indications must not both be blindly subscribed/imported because devices may send duplicates.

## Integration contract

```ts
import { parseHealthBleMeasurement } from "@/lib/health-ble";

// A connection layer would pass these facts; this is a synthetic example only.
const reading = parseHealthBleMeasurement(
  Uint8Array.of(0, 120, 0, 80, 0, 93, 0),
  {
    serviceUuid: "1810",
    characteristicUuid: "2a35",
    deviceId: "local-test-fixture",
    receivedAtMs: 1800000000000,
  },
);
```

The result is a discriminated union (`blood-pressure`, `pulse-oximeter`, `heart-rate`). The parser accepts complete `ArrayBuffer` or `ArrayBufferView` (including a Web Bluetooth `DataView` with nonzero offset). Canonical SIG UUIDs and the caller's opaque local device identifier/explicit receipt timestamp are retained. The parser does not guess the requesting user's identity. A BP device-local User ID is not a user account ID, and unknown `0xFF` is explicitly distinguished from omission using `userIdRaw`.

- **Time:** `time.measuredAtMs` is always `null` in this foundation. A calendar is the device's civil date/time (including legitimate unknown year/month/day); an enhanced epoch is preserved as raw seconds, 1900/2000 epoch, and separate user-facing seconds. The PLX clock-not-set flag remains visible. Receipt time is **not** substituted for device measurement time. Any future alignment to sleep/medical trend data requires explicit clock/source/user verification and a controlled policy for time-zone/DST/drift and stored data.
- **Value:** SFLOAT keeps the original word, decoded value and reason. Special values, reserved codes and physically out-of-domain values do not become zero or finite surrogate measurements. SpO₂ must be positive and ≤100% to produce a numeric value; reported zero remains auditable but unavailable. A missing MAP is not calculated. Numeric pressure/pulse must be positive; exact clinical plausibility thresholds are not invented here. Conversion uses 1 mmHg = 0.1333224 kPa; original source values are unchanged and displayed precision should not exceed the sensor's resolution.
- **Quality:** raw status fields, asserted flags, reserved masks, poor contact, unavailable/invalid/test/demonstration data and inconsistent pressure order are surfaced. Silence from a feature/status field is not proof of good signal or support. A reserved flag bit is ignored for field layout as specified by SIG, but retained as a caution; the exact length must match known fields. Unknown enumeration values are not interpreted as normal. No diagnosis or treatment decision results from `irregular-pulse`, `questionable`, or any other status. `quality.automaticImportAllowed` is deliberately `false` for every parsed value, including reported validated/qualified data.

Malformed/truncated/trailing values, invalid civil dates, unknown UUID combinations, invalid provenance, and ATT attributes exceeding 512 bytes fail without returning partially decoded readings. Parsing does not log or persist the bytes. A future adapter must reject or hold such packets for investigation rather than silently fabricate missing fields.

## Verification matrix

`tests/health-ble.test.ts` uses only synthetic byte arrays. It exercises every base BLS optional flag combination, every PLXS spot/continuous flag combination, every HRS flag combination, selected enhanced BP combinations, IEEE 11073 special values, signed mantissa/exponent, malformed dates, shifted DataViews, paired service/characteristic UUIDs, contact/quality flags, and truncation at **every byte** of each maximal fixed-length valid BP/PLX packet. Variable RR boundaries and maximum ATT length are independently tested. Run locally:

```sh
node --import tsx --experimental-test-coverage --test-coverage-include=src/lib/health-ble.ts --test tests/health-ble.test.ts
```

## Compatibility boundaries

A monitor is supported by this parser only **if** its documented GATT payload matches one of these characteristic formats. Bluetooth branding alone does not establish protocol compatibility. Some devices expose manufacturer-specific encryption, custom UUIDs, SDK/cloud-only transfer, access constraints, stored data requiring RACP/segmentation, or different Bluetooth profiles. Those require independently verified manufacturer documentation, authorized adapters and hardware QA. No universal pairing/medical device support is asserted. Platform permissions/transport, authenticated pairing, consent, device identity, data review, and local persistence are separate work. Medical diagnosis is not a purpose of the decoder.

## Primary protocol references

- Bluetooth SIG [Blood Pressure Service v1.1.1](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/BLS_v1.1.1/out/en/index-en.html), sections 3.1, 3.4 and 4; [spec adoption page and mandatory errata](https://www.bluetooth.com/specifications/specs/blood-pressure-service-1-1-1/).
- Bluetooth SIG [Pulse Oximeter Service v1.0.1](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/PLXS_v1.0.1/out/en/index-en.html), sections 3.1, 3.2 and 5.
- Bluetooth SIG [Heart Rate Service v1.0](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/HRS_v1.0/out/en/index-en.html), section 3.1.
- Bluetooth SIG [GATT Specification Supplement](https://www.bluetooth.com/specifications/gss/) (characteristic layouts, date/time, status and RR units) and [Assigned Numbers](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/Assigned_Numbers/out/en/index-en.html).
- Bluetooth Core Specification [ATT, section 3.2.9](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/Core-62/out/en/host/attribute-protocol--att-.html) (maximum attribute value length).
- NIST [pressure conversion table](https://www.nist.gov/pml/owm/metric-si/unit-conversion/pressure-and-gas-flow-unit-conversions).
