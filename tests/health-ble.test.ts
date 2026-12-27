import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeIeee11073Sfloat,
  parseHealthBleMeasurement,
  HEALTH_BLE_UUIDS,
  type HealthBleSource,
} from "../src/lib/health-ble";

const receipt = 1_800_000_000_000;
const source = (
  serviceUuid: string,
  characteristicUuid: string,
): HealthBleSource => ({
  deviceId: "local-synthetic-device",
  serviceUuid,
  characteristicUuid,
  receivedAtMs: receipt,
});
const bp = source("1810", "2a35"),
  enhanced = source("1810", "2b34"),
  spot = source("1822", "2a5e"),
  continuous = source("1822", "2a5f"),
  hr = source("180d", "2a37");
const u16 = (n: number) => [n & 255, (n >>> 8) & 255];
const u32 = (n: number) => [
  n & 255,
  (n >>> 8) & 255,
  (n >>> 16) & 255,
  (n >>> 24) & 255,
];
const sfloat = (mantissa: number, exponent = 0) =>
  u16(((exponent & 15) << 12) | (mantissa & 4095));
const date = (
  year = 2024,
  month = 2,
  day = 29,
  hour = 23,
  minute = 59,
  second = 58,
) => [...u16(year), month, day, hour, minute, second];
const basicBp = [0, ...sfloat(120), ...sfloat(80), ...sfloat(93)];
const parse = (data: number[] | Uint8Array, origin: HealthBleSource) =>
  parseHealthBleMeasurement(Uint8Array.from(data), origin);
for (const [raw, value] of [
  [0x0078, 120],
  [0xf078, 12],
  [0xf4b0, 120],
  [0x0fff, -1],
  [0x1ffe, -20],
  [0x8001, 1e-8],
  [0x7002, 2e7],
  [0xf831, -199.9],
  [0x0000, 0],
])
  test(`SFLOAT ${raw.toString(16)} signed mantissa/exponent`, () => {
    const result = decodeIeee11073Sfloat(raw);
    assert.equal(result.value, value);
    assert.equal(result.reason, null);
    assert.equal(result.rawWord, raw);
  });
for (const [raw, reason] of [
  [0x07ff, "not-a-number"],
  [0x0800, "not-at-resolution"],
  [0x07fe, "positive-infinity"],
  [0x0802, "negative-infinity"],
  [0x0801, "reserved"],
] as const)
  test(`SFLOAT ${reason} has null value, not invented zero or Infinity`, () => {
    const result = decodeIeee11073Sfloat(raw);
    assert.equal(result.value, null);
    assert.equal(result.reason, reason);
    assert.equal(result.rawWord, raw);
  });
for (const word of [-1, 65536, 1.5, NaN, Infinity])
  test(`invalid SFLOAT word ${word}`, () =>
    assert.throws(() => decodeIeee11073Sfloat(word), /invalid SFLOAT/i));

for (let flags = 0; flags < 32; flags++)
  test(`BLS base flags ${flags.toString(16)} preserve every declared optional field`, () => {
    const raw = [
      flags,
      ...(flags & 1
        ? [...sfloat(160, -1), ...sfloat(106, -1), ...sfloat(124, -1)]
        : basicBp.slice(1)),
      ...(flags & 2 ? date() : []),
      ...(flags & 4 ? sfloat(655, -1) : []),
      ...(flags & 8 ? [7] : []),
      ...(flags & 16 ? u16(0b000101) : []),
    ];
    const r = parse(raw, bp);
    assert.equal(r.kind, "blood-pressure");
    if (r.kind !== "blood-pressure") throw Error();
    assert.equal(r.format, "standard");
    assert.equal(r.flags, flags);
    assert.equal(r.unit, flags & 1 ? "kPa" : "mmHg");
    assert.equal(r.systolic.value, flags & 1 ? 16 : 120);
    assert.equal(r.diastolic.value, flags & 1 ? 10.6 : 80);
    assert.equal(r.meanArterialPressure.value, flags & 1 ? 12.4 : 93);
    assert.ok(
      Math.abs((r.mmHg.systolic ?? 0) - (flags & 1 ? 16 / 0.1333224 : 120)) <
        1e-8,
    );
    assert.equal(r.pulseRate?.value ?? null, flags & 4 ? 65.5 : null);
    assert.equal(r.userId, flags & 8 ? 7 : null);
    assert.equal(r.measurementStatus?.raw ?? null, flags & 16 ? 5 : null);
    assert.equal(r.time.kind, flags & 2 ? "device-calendar" : "receipt-only");
    assert.equal(r.time.measuredAtMs, null);
    assert.equal(r.provenance.receivedAtMs, receipt);
    if (flags & 16)
      assert.ok(
        r.quality.issues.includes("body-movement") &&
          r.quality.issues.includes("irregular-pulse"),
      );
  });
test("calendar is device local, leap day retained and unknown parts not filled", () => {
  const r = parse([2, ...basicBp.slice(1), ...date(0, 0, 0, 3, 4, 5)], bp);
  assert.deepEqual(r.time, {
    kind: "device-calendar",
    measuredAtMs: null,
    clockStatus: "unverified",
    components: {
      year: null,
      month: null,
      day: null,
      hour: 3,
      minute: 4,
      second: 5,
    },
  });
});
for (const d of [
  date(2023, 2, 29),
  date(2024, 4, 31),
  date(1500, 1, 1),
  date(2024, 13),
  date(2024, 1, 1, 24),
  date(2024, 1, 1, 0, 60),
  date(2024, 1, 1, 0, 0, 60),
])
  test(`invalid calendar ${d.join("-")} rejected instead of roll-over`, () =>
    assert.throws(
      () => parse([2, ...basicBp.slice(1), ...d], bp),
      /invalid device calendar/i,
    ));
test("unknown BLS user id and missing systolic stay unknown, MAP is not synthesized", () => {
  const r = parse([8, ...u16(0x07ff), ...sfloat(80), ...u16(0x0800), 255], bp);
  if (r.kind !== "blood-pressure") throw Error();
  assert.equal(r.userId, null);
  assert.equal(r.userIdRaw, 255);
  assert.equal(r.systolic.value, null);
  assert.equal(r.meanArterialPressure.value, null);
  assert.equal(r.quality.status, "unavailable");
});
for (const flags of [0x00, 0x02, 0x42, 0x22, 0x62, 0x7f])
  test(`BLS enhanced flags 0x${flags.toString(16)} parse raw 32-bit clocks`, () => {
    const raw = [
      flags,
      ...basicBp.slice(1),
      ...(flags & 2 ? u32(0xfefdfcfb) : []),
      ...(flags & 4 ? sfloat(70) : []),
      ...(flags & 8 ? [2] : []),
      ...(flags & 16 ? u16(0) : []),
      ...(flags & 32 ? u32(0x12345678) : []),
    ];
    const r = parse(raw, enhanced);
    if (r.kind !== "blood-pressure") throw Error();
    assert.equal(r.format, "enhanced");
    assert.equal(r.time.measuredAtMs, null);
    if (flags & 2) {
      assert.equal(r.time.kind, "device-epoch");
      if (r.time.kind !== "device-epoch") throw Error();
      assert.equal(r.time.epochYear, flags & 64 ? 2000 : 1900);
      assert.equal(r.time.seconds, 0xfefdfcfb);
      assert.equal(r.time.userFacingSeconds, flags & 32 ? 0x12345678 : null);
    }
  });
test("enhanced User Facing Time without base time fails closed", () =>
  assert.throws(
    () => parse([32, ...basicBp.slice(1), ...u32(123)], enhanced),
    /user facing time requires/i,
  ));

for (let flags = 0; flags < 32; flags++)
  test(`PLX spot flags ${flags.toString(16)} decode precise option sizes`, () => {
    const raw = [
      flags,
      ...sfloat(978, -1),
      ...sfloat(71),
      ...(flags & 1 ? date() : []),
      ...(flags & 2 ? u16(1 << 14) : []),
      ...(flags & 4 ? [0, 8, 0] : []),
      ...(flags & 8 ? sfloat(25, -1) : []),
    ];
    const r = parse(raw, spot);
    if (r.kind !== "pulse-oximeter") throw Error();
    assert.equal(r.format, "spot-check");
    assert.equal(r.normal.spo2.value, 97.8);
    assert.equal(r.normal.pulseRate.value, 71);
    assert.equal(r.measurementStatus?.raw ?? null, flags & 2 ? 16384 : null);
    assert.equal(r.deviceSensorStatus?.raw ?? null, flags & 4 ? 2048 : null);
    assert.equal(r.pulseAmplitudeIndex?.value ?? null, flags & 8 ? 2.5 : null);
    assert.equal(r.time.kind, flags & 1 ? "device-calendar" : "receipt-only");
    assert.equal(
      r.time.clockStatus,
      flags & 16 ? "not-set" : flags & 1 ? "unverified" : "not-provided",
    );
    assert.equal(r.time.measuredAtMs, null);
    if (flags & 4) assert.equal(r.quality.status, "poor-contact");
  });
for (let flags = 0; flags < 32; flags++)
  test(`PLX continuous flags ${flags.toString(16)} decode separate normal/fast/slow readings`, () => {
    const raw = [
      flags,
      ...sfloat(95),
      ...sfloat(75),
      ...(flags & 1 ? [...sfloat(94), ...sfloat(76)] : []),
      ...(flags & 2 ? [...sfloat(96), ...sfloat(74)] : []),
      ...(flags & 4 ? u16(1 << 10) : []),
      ...(flags & 8 ? [16, 0, 0] : []),
      ...(flags & 16 ? sfloat(14, -1) : []),
    ];
    const r = parse(raw, continuous);
    if (r.kind !== "pulse-oximeter") throw Error();
    assert.equal(r.format, "continuous");
    assert.equal(r.normal.spo2.value, 95);
    assert.equal(r.fast?.spo2.value ?? null, flags & 1 ? 94 : null);
    assert.equal(r.slow?.pulseRate.value ?? null, flags & 2 ? 74 : null);
    assert.equal(r.pulseAmplitudeIndex?.value ?? null, flags & 16 ? 1.4 : null);
    assert.equal(r.time.kind, "receipt-only");
    assert.equal(r.time.measuredAtMs, null);
    if (flags & 4) assert.ok(r.quality.issues.includes("demonstration-data"));
    if (flags & 8) assert.ok(r.quality.issues.includes("poor-signal"));
  });
test("oximeter special or out-of-domain percentage never appears as valid SpO2", () => {
  for (const word of [0x07ff, 0x0800, 0x07fe, 0x0802, 0x0801, 0, 101, 0x0fff]) {
    const r = parse([0, ...u16(word), ...sfloat(75)], spot);
    if (r.kind !== "pulse-oximeter") throw Error();
    assert.equal(r.normal.spo2.value, null);
    assert.equal(r.quality.status, "unavailable");
  }
});

for (let flags = 0; flags < 32; flags++)
  test(`HRS flags ${flags.toString(16)} contact and optional RR/energy`, () => {
    const raw = [
      flags,
      ...(flags & 1 ? u16(303) : [77]),
      ...(flags & 8 ? u16(65535) : []),
      ...(flags & 16 ? [...u16(1024), ...u16(768)] : []),
    ];
    const r = parse(raw, hr);
    if (r.kind !== "heart-rate") throw Error();
    const poor = (flags & 4) !== 0 && (flags & 2) === 0;
    assert.equal(r.reportedHeartRateBpm, flags & 1 ? 303 : 77);
    assert.equal(r.heartRateBpm, poor ? null : flags & 1 ? 303 : 77);
    assert.equal(
      r.sensorContact,
      flags & 4 ? (flags & 2 ? "detected" : "poor-contact") : "not-supported",
    );
    assert.equal(
      r.energyExpended?.kilojoules ?? null,
      flags & 8 ? 65535 : null,
    );
    assert.equal(r.energyExpended?.saturated ?? null, flags & 8 ? true : null);
    assert.deepEqual(r.rrIntervalsTicks, flags & 16 ? [1024, 768] : []);
    assert.deepEqual(r.rrIntervalsSeconds, flags & 16 ? [1, 0.75] : []);
    if (poor) assert.equal(r.quality.status, "poor-contact");
    assert.equal(r.time.kind, "receipt-only");
  });
for (const bad of [
  [16, 70],
  [16, 70, 1],
  [0, 70, 0],
  [1, 1],
  [8, 70, 1],
])
  test(`HRS malformed length ${bad.join("-")} rejected`, () =>
    assert.throws(() => parse(bad, hr), /truncated|trailing|RR-interval/i));
test("HRS zero BPM does not invent a pulse", () => {
  const r = parse([0, 0], hr);
  if (r.kind !== "heart-rate") throw Error();
  assert.equal(r.heartRateBpm, null);
  assert.equal(r.quality.status, "unavailable");
});

const maximalPackets: [HealthBleSource, number[]][] = [
  [bp, [0x1f, ...basicBp.slice(1), ...date(), ...sfloat(70), 7, ...u16(0)]],
  [
    enhanced,
    [
      0x7f,
      ...basicBp.slice(1),
      ...u32(1),
      ...sfloat(71),
      2,
      ...u16(0),
      ...u32(2),
    ],
  ],
  [
    spot,
    [
      0xf,
      ...sfloat(98),
      ...sfloat(72),
      ...date(),
      ...u16(0),
      0,
      0,
      0,
      ...sfloat(1),
    ],
  ],
  [
    continuous,
    [
      0x1f,
      ...sfloat(94),
      ...sfloat(70),
      ...sfloat(95),
      ...sfloat(71),
      ...sfloat(96),
      ...sfloat(72),
      ...u16(0),
      0,
      0,
      0,
      ...sfloat(1),
    ],
  ],
];
for (const [origin, raw] of maximalPackets) {
  for (let len = 0; len < raw.length; len++)
    test(`${origin.characteristicUuid} truncation at byte ${len}`, () =>
      assert.throws(
        () => parse(raw.slice(0, len), origin),
        /truncated|length/i,
      ));
  test(`${origin.characteristicUuid} refuses unexpected trailing byte`, () =>
    assert.throws(() => parse([...raw, 0], origin), /trailing/i));
}
test("RFU bits ignored per SIG and preserved as caution, not interpreted as fields", () => {
  const r = parse([0xe0, ...basicBp.slice(1)], bp);
  assert.equal(r.reservedFlags, 0xe0);
  assert.ok(r.quality.issues.includes("reserved-flags"));
});
test("reject UUID mismatch, intermediate cuff and unsupported manufacturer-specific GATT", () => {
  for (const origin of [
    source("180d", "2a35"),
    source("1810", "2a36"),
    source("1810", "2b36"),
    source("1810", "00002a35-1111-2222-3333-00805f9b34fb"),
  ])
    assert.throws(() => parse(basicBp, origin), /unsupported/i);
});
test("provenance canonical UUID, explicit receipt, exact DataView slice", () => {
  const packet = Uint8Array.from([99, ...basicBp, 88]);
  const r = parseHealthBleMeasurement(
    new DataView(packet.buffer, 1, basicBp.length),
    source("0x1810", "00002A35-0000-1000-8000-00805F9B34FB"),
  );
  assert.equal(r.kind, "blood-pressure");
  assert.deepEqual(r.provenance, {
    protocol: "bluetooth-sig-gatt",
    deviceId: "local-synthetic-device",
    receivedAtMs: receipt,
    serviceUuid: HEALTH_BLE_UUIDS.bloodPressureService,
    characteristicUuid: HEALTH_BLE_UUIDS.bloodPressureMeasurement,
  });
  assert.equal(r.time.measuredAtMs, null);
  assert.equal(r.quality.automaticImportAllowed, false);
});
for (const [label, invalid] of [
  ["empty device", { ...bp, deviceId: "" }],
  ["overlong device", { ...bp, deviceId: "x".repeat(257) }],
  ["nonfinite receipt", { ...bp, receivedAtMs: NaN }],
  ["negative receipt", { ...bp, receivedAtMs: -1 }],
] as const)
  test(`invalid provenance: ${label}`, () =>
    assert.throws(() => parse(basicBp, invalid), /provenance/i));
test("oversized ATT attribute fails before parsing", () =>
  assert.throws(
    () => parseHealthBleMeasurement(new Uint8Array(513), hr),
    /attribute length/i,
  ));

test("all BP status bits preserve only asserted flags, detect RFU and don't infer feature support", () => {
  const r = parse([16, ...basicBp.slice(1), ...u16(0xffbf)], bp);
  if (r.kind !== "blood-pressure") throw Error();
  assert.deepEqual(r.measurementStatus?.active, [
    "body-movement",
    "cuff-loose",
    "irregular-pulse",
    "improper-measurement-position",
  ]);
  assert.equal(r.measurementStatus?.pulseRateRange, "reserved");
  assert.equal(r.measurementStatus?.reservedBits, 0xff80);
  assert.ok(r.quality.issues.includes("reserved-pulse-range"));
  assert.ok(r.quality.issues.includes("reserved-measurement-status"));
  assert.equal(r.quality.automaticImportAllowed, false);
});
test("out-of-domain pressure and inconsistent reported pressure are not sanitized into plausible values", () => {
  const invalid = parse([0, ...sfloat(0), ...sfloat(80), ...sfloat(-2)], bp);
  if (invalid.kind !== "blood-pressure") throw Error();
  assert.equal(invalid.systolic.value, null);
  assert.equal(invalid.systolic.reportedValue, 0);
  assert.equal(invalid.meanArterialPressure.value, null);
  assert.equal(invalid.mmHg.systolic, null);
  const inverted = parse(
    [0, ...sfloat(80), ...sfloat(120), ...sfloat(160)],
    bp,
  );
  if (inverted.kind !== "blood-pressure") throw Error();
  assert.equal(inverted.quality.status, "questionable");
  assert.ok(inverted.quality.issues.includes("inconsistent-pressure-order"));
  assert.ok(inverted.quality.issues.includes("inconsistent-mean-pressure"));
});
test("PLX reports invalid/unavailable despite nonzero numbers and retains unknown status bits", () => {
  const r = parse(
    [6, ...sfloat(95), ...sfloat(70), ...u16(0xe001), 0, 0, 1],
    spot,
  );
  if (r.kind !== "pulse-oximeter") throw Error();
  assert.equal(r.measurementStatus?.reservedBits, 1);
  assert.equal(r.deviceSensorStatus?.reservedBits, 1 << 16);
  assert.equal(r.quality.status, "unavailable");
  assert.equal(r.normal.spo2.reportedValue, 95);
  assert.ok(r.quality.issues.includes("measurement-unavailable"));
  assert.ok(r.quality.issues.includes("invalid-measurement"));
  assert.ok(r.quality.issues.includes("reserved-device-status"));
});
test("PLX positive validated and fully qualified flags do not create medical verification", () => {
  const r = parse(
    [2, ...sfloat(97), ...sfloat(70), ...u16((1 << 7) | (1 << 8))],
    spot,
  );
  if (r.kind !== "pulse-oximeter") throw Error();
  assert.deepEqual(r.measurementStatus?.active, [
    "validated-data",
    "fully-qualified-data",
  ]);
  assert.equal(r.quality.status, "unverified");
  assert.equal(r.quality.automaticImportAllowed, false);
});
test("zero RR remains unknown while max ATT payload is supported and bounded", () => {
  const raw = [
    16,
    70,
    ...Array.from({ length: 255 }, (_, i) => u16(i === 0 ? 0 : 1024)).flat(),
  ];
  assert.equal(raw.length, 512);
  const r = parse(raw, hr);
  if (r.kind !== "heart-rate") throw Error();
  assert.equal(r.rrIntervalsTicks.length, 255);
  assert.equal(r.rrIntervalsSeconds[0], null);
  assert.equal(r.rrIntervalsSeconds.at(-1), 1);
  assert.ok(r.quality.issues.includes("zero-rr-interval"));
});
test("plain ArrayBuffer decoded and malformed JavaScript inputs fail without guessing", () => {
  assert.equal(
    parseHealthBleMeasurement(Uint8Array.from(basicBp).buffer, bp).kind,
    "blood-pressure",
  );
  assert.throws(
    () => parseHealthBleMeasurement(null as unknown as Uint8Array, bp),
    /packet type/i,
  );
  assert.throws(
    () => parse(basicBp, { ...bp, serviceUuid: 17 as unknown as string }),
    /unsupported/i,
  );
  assert.throws(
    () => parse(basicBp, { ...bp, deviceId: "bad\u0000id" }),
    /provenance/i,
  );
  assert.throws(
    () => parse(basicBp, { ...bp, receivedAtMs: Number.MAX_SAFE_INTEGER }),
    /provenance/i,
  );
  assert.throws(
    () => parse(basicBp, null as unknown as HealthBleSource),
    /provenance/i,
  );
});
