/** Pure decoders for Bluetooth SIG measurement characteristics. This module
 * performs no GATT operation, medical interpretation, account binding or storage.
 * See docs/health-ble.md for the pinned protocol references and safety boundaries.
 */
const baseUuid = "-0000-1000-8000-00805f9b34fb";
const uuid = (short: string) => `0000${short}${baseUuid}`;
export const HEALTH_BLE_UUIDS = {
  bloodPressureService: uuid("1810"),
  bloodPressureMeasurement: uuid("2a35"),
  enhancedBloodPressureMeasurement: uuid("2b34"),
  intermediateCuffPressure: uuid("2a36"),
  enhancedIntermediateCuffPressure: uuid("2b35"),
  bloodPressureRecord: uuid("2b36"),
  pulseOximeterService: uuid("1822"),
  plxSpotCheckMeasurement: uuid("2a5e"),
  plxContinuousMeasurement: uuid("2a5f"),
  heartRateService: uuid("180d"),
  heartRateMeasurement: uuid("2a37"),
} as const;

/** The caller supplies acquisition metadata, never a guessed patient identity. */
export interface HealthBleSource {
  deviceId: string;
  serviceUuid: string;
  characteristicUuid: string;
  receivedAtMs: number;
}
export interface HealthBleProvenance extends HealthBleSource {
  protocol: "bluetooth-sig-gatt";
}
export type BleScalarReason =
  | "not-a-number"
  | "not-at-resolution"
  | "positive-infinity"
  | "negative-infinity"
  | "reserved"
  | "out-of-domain";
export type BleScalar = {
  /** Original IEEE-11073 word permits later audit without manufacturing a value. */
  rawWord: number;
  reportedValue: number | null;
  value: number | null;
  reason: BleScalarReason | null;
};
export type DeviceCalendar = {
  year: number | null;
  month: number | null;
  day: number | null;
  hour: number;
  minute: number;
  second: number;
};
/** Never convert uncertain device clocks or notification arrival into a measurement time. */
export type HealthBleTime =
  | {
      kind: "receipt-only";
      clockStatus: "not-provided" | "not-set";
      measuredAtMs: null;
    }
  | {
      kind: "device-calendar";
      clockStatus: "unverified" | "not-set";
      measuredAtMs: null;
      components: DeviceCalendar;
    }
  | {
      kind: "device-epoch";
      clockStatus: "unverified";
      measuredAtMs: null;
      epochYear: 1900 | 2000;
      seconds: number;
      userFacingSeconds: number | null;
    };
export type HealthBleQuality = {
  status: "unavailable" | "poor-contact" | "questionable" | "unverified";
  issues: string[];
  /** Deliberately false: parsed packets still require source, user, time and quality review. */
  automaticImportAllowed: false;
};
interface BaseMeasurement {
  provenance: HealthBleProvenance;
  flags: number;
  reservedFlags: number;
  time: HealthBleTime;
  quality: HealthBleQuality;
}
interface FlagsStatus {
  raw: number;
  reservedBits: number;
  active: string[];
}
export interface BloodPressureBleMeasurement extends BaseMeasurement {
  kind: "blood-pressure";
  format: "standard" | "enhanced";
  unit: "mmHg" | "kPa";
  systolic: BleScalar;
  diastolic: BleScalar;
  meanArterialPressure: BleScalar;
  mmHg: {
    systolic: number | null;
    diastolic: number | null;
    meanArterialPressure: number | null;
  };
  pulseRate: BleScalar | null;
  /** Device-local user ID; never a person/account ID. Unknown 0xff remains null. */
  userId: number | null;
  userIdRaw: number | null;
  measurementStatus:
    | (FlagsStatus & {
        pulseRateRange:
          | "not-flagged"
          | "above-device-range"
          | "below-device-range"
          | "reserved";
      })
    | null;
}
export interface OximeterPair {
  spo2: BleScalar;
  pulseRate: BleScalar;
}
export interface PulseOximeterBleMeasurement extends BaseMeasurement {
  kind: "pulse-oximeter";
  format: "spot-check" | "continuous";
  normal: OximeterPair;
  fast: OximeterPair | null;
  slow: OximeterPair | null;
  measurementStatus: FlagsStatus | null;
  deviceSensorStatus: FlagsStatus | null;
  pulseAmplitudeIndex: BleScalar | null;
}
export interface HeartRateBleMeasurement extends BaseMeasurement {
  kind: "heart-rate";
  reportedHeartRateBpm: number;
  heartRateBpm: number | null;
  sensorContact: "not-supported" | "detected" | "poor-contact";
  energyExpended: { kilojoules: number; saturated: boolean } | null;
  rrIntervalsTicks: number[];
  rrIntervalsSeconds: (number | null)[];
}
export type HealthBleMeasurement =
  | BloodPressureBleMeasurement
  | PulseOximeterBleMeasurement
  | HeartRateBleMeasurement;

export function decodeIeee11073Sfloat(raw: number): BleScalar {
  if (!Number.isInteger(raw) || raw < 0 || raw > 0xffff)
    throw new RangeError("Invalid SFLOAT word");
  const special: Record<number, BleScalarReason> = {
    0x07ff: "not-a-number",
    0x0800: "not-at-resolution",
    0x07fe: "positive-infinity",
    0x0802: "negative-infinity",
    0x0801: "reserved",
  };
  if (special[raw])
    return {
      rawWord: raw,
      reportedValue: null,
      value: null,
      reason: special[raw],
    };
  const m = raw & 0x0fff;
  const e = raw >>> 12;
  const mantissa = m >= 0x800 ? m - 0x1000 : m;
  const exponent = e >= 8 ? e - 16 : e;
  const value = Number(`${mantissa}e${exponent}`);
  return { rawWord: raw, reportedValue: value, value, reason: null };
}

class PacketReader {
  private offset = 0;
  private readonly view: DataView;
  constructor(packet: ArrayBuffer | ArrayBufferView) {
    let buffer: Uint8Array;
    if (ArrayBuffer.isView(packet))
      buffer = new Uint8Array(
        packet.buffer,
        packet.byteOffset,
        packet.byteLength,
      );
    else if (packet instanceof ArrayBuffer) buffer = new Uint8Array(packet);
    else throw new Error("Invalid BLE packet type");
    // ATT limits an attribute value to 512 octets. Reject before allocating a copy.
    if (buffer.byteLength < 1 || buffer.byteLength > 512)
      throw new Error("Invalid ATT attribute length");
    this.view = new DataView(buffer.slice().buffer);
  }
  get remaining() {
    return this.view.byteLength - this.offset;
  }
  private require(n: number) {
    if (this.remaining < n) throw new Error("Truncated BLE measurement");
  }
  u8() {
    this.require(1);
    return this.view.getUint8(this.offset++);
  }
  u16() {
    this.require(2);
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }
  u24() {
    this.require(3);
    return this.u16() + this.u8() * 65536;
  }
  u32() {
    this.require(4);
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }
  end() {
    if (this.remaining !== 0)
      throw new Error("Unexpected trailing BLE measurement bytes");
  }
}
function normalizeUuid(value: string): string {
  if (typeof value !== "string")
    throw new Error("Unsupported BLE service or characteristic UUID");
  const normalized = value.toLowerCase();
  const short = /^(?:0x)?([0-9a-f]{4})$/.exec(normalized);
  if (short) return uuid(short[1]);
  if (/^0000[0-9a-f]{4}-0000-1000-8000-00805f9b34fb$/.test(normalized))
    return normalized;
  throw new Error("Unsupported BLE service or characteristic UUID");
}
function getProvenance(source: HealthBleSource): HealthBleProvenance {
  if (
    !source ||
    typeof source.deviceId !== "string" ||
    !source.deviceId.trim() ||
    source.deviceId.length > 256 ||
    /[\u0000-\u001f\u007f]/.test(source.deviceId) ||
    !Number.isSafeInteger(source.receivedAtMs) ||
    source.receivedAtMs < 0 ||
    source.receivedAtMs > 8_640_000_000_000_000
  )
    throw new Error("Invalid BLE provenance");
  return {
    protocol: "bluetooth-sig-gatt",
    deviceId: source.deviceId,
    receivedAtMs: source.receivedAtMs,
    serviceUuid: normalizeUuid(source.serviceUuid),
    characteristicUuid: normalizeUuid(source.characteristicUuid),
  };
}
const has = (raw: number, bit: number) => (raw & (1 << bit)) !== 0;
function receiptOnly(clockNotSet = false): HealthBleTime {
  return {
    kind: "receipt-only",
    clockStatus: clockNotSet ? "not-set" : "not-provided",
    measuredAtMs: null,
  };
}
function calendar(reader: PacketReader, clockNotSet = false): HealthBleTime {
  const y = reader.u16(),
    m = reader.u8(),
    d = reader.u8(),
    hour = reader.u8(),
    minute = reader.u8(),
    second = reader.u8();
  const leap = y === 0 || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0));
  const maxDay =
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ?? 31;
  if (
    (y !== 0 && (y < 1582 || y > 9999)) ||
    m > 12 ||
    d > maxDay ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    throw new Error("Invalid device calendar");
  return {
    kind: "device-calendar",
    components: {
      year: y || null,
      month: m || null,
      day: d || null,
      hour,
      minute,
      second,
    },
    clockStatus: clockNotSet ? "not-set" : "unverified",
    measuredAtMs: null,
  };
}
function scalar(
  reader: PacketReader,
  predicate: (value: number) => boolean,
): BleScalar {
  const decoded = decodeIeee11073Sfloat(reader.u16());
  return decoded.value !== null && !predicate(decoded.value)
    ? { ...decoded, value: null, reason: "out-of-domain" }
    : decoded;
}
const positive = (value: number) => value > 0;
const percentage = (value: number) => value >= 0 && value <= 100;
function statusFlags(
  raw: number,
  definitions: readonly (readonly [number, string])[],
): FlagsStatus {
  const recognized = definitions.reduce((mask, [bit]) => mask | (1 << bit), 0);
  return {
    raw,
    reservedBits: raw & ~recognized,
    active: definitions
      .filter(([bit]) => has(raw, bit))
      .map(([, name]) => name),
  };
}
function quality(
  issues: string[],
  unavailable: boolean,
  poorContact = false,
): HealthBleQuality {
  return {
    status: unavailable
      ? "unavailable"
      : poorContact
        ? "poor-contact"
        : issues.length
          ? "questionable"
          : "unverified",
    issues: [...new Set(issues)],
    automaticImportAllowed: false,
  };
}
function scalarIssues(issues: string[], scalars: (BleScalar | null)[]) {
  for (const value of scalars)
    if (value && value.reason !== null)
      issues.push(
        value.reason === "out-of-domain"
          ? "value-out-of-domain"
          : "value-unavailable",
      );
}
function base(provenance: HealthBleProvenance, flags: number, allowed: number) {
  // SIG RFU bits are processed as zero; the original bits are retained for audit.
  const reservedFlags = flags & ~allowed;
  return {
    provenance,
    flags,
    reservedFlags,
    issues: reservedFlags ? ["reserved-flags"] : ([] as string[]),
  };
}
function bpParse(
  reader: PacketReader,
  provenance: HealthBleProvenance,
  enhanced: boolean,
): BloodPressureBleMeasurement {
  const flags = reader.u8();
  const { reservedFlags, issues } = base(
    provenance,
    flags,
    enhanced ? 0x7f : 0x1f,
  );
  const unit = has(flags, 0) ? "kPa" : "mmHg";
  const systolic = scalar(reader, positive),
    diastolic = scalar(reader, positive),
    meanArterialPressure = scalar(reader, positive);
  if (enhanced && has(flags, 5) && !has(flags, 1))
    throw new Error("User Facing Time requires base timestamp");
  let time: HealthBleTime =
    has(flags, 1) && !enhanced ? calendar(reader) : receiptOnly();
  if (enhanced && has(flags, 1))
    time = {
      kind: "device-epoch",
      epochYear: has(flags, 6) ? 2000 : 1900,
      seconds: reader.u32(),
      userFacingSeconds: null,
      clockStatus: "unverified",
      measuredAtMs: null,
    };
  const pulseRate = has(flags, 2) ? scalar(reader, positive) : null;
  const userIdRaw = has(flags, 3) ? reader.u8() : null;
  const rawStatus = has(flags, 4) ? reader.u16() : null;
  let measurementStatus: BloodPressureBleMeasurement["measurementStatus"] =
    null;
  if (rawStatus !== null) {
    const decoded = statusFlags(rawStatus, [
      [0, "body-movement"],
      [1, "cuff-loose"],
      [2, "irregular-pulse"],
      [5, "improper-measurement-position"],
    ]);
    // Bits 3–4 are one enumeration, not independent boolean flags.
    const range = (rawStatus >>> 3) & 3;
    const pulseRateRange = (
      [
        "not-flagged",
        "above-device-range",
        "below-device-range",
        "reserved",
      ] as const
    )[range];
    measurementStatus = {
      ...decoded,
      reservedBits: rawStatus & ~0x3f,
      pulseRateRange,
    };
    issues.push(...decoded.active);
    if (range)
      issues.push(range === 3 ? "reserved-pulse-range" : pulseRateRange);
    if (measurementStatus.reservedBits)
      issues.push("reserved-measurement-status");
  }
  if (time.kind === "device-epoch" && has(flags, 5))
    time = { ...time, userFacingSeconds: reader.u32() };
  reader.end();
  if (userIdRaw === 255) issues.push("unknown-device-user");
  scalarIssues(issues, [systolic, diastolic, meanArterialPressure, pulseRate]);
  if (
    systolic.value !== null &&
    diastolic.value !== null &&
    systolic.value <= diastolic.value
  )
    issues.push("inconsistent-pressure-order");
  if (
    meanArterialPressure.value !== null &&
    systolic.value !== null &&
    diastolic.value !== null &&
    (meanArterialPressure.value < diastolic.value ||
      meanArterialPressure.value > systolic.value)
  )
    issues.push("inconsistent-mean-pressure");
  // NIST pressure conversion (documented independently); raw units remain present.
  const asMmHg = (reading: BleScalar) =>
    reading.value === null
      ? null
      : unit === "kPa"
        ? reading.value / 0.1333224
        : reading.value;
  return {
    kind: "blood-pressure",
    format: enhanced ? "enhanced" : "standard",
    provenance,
    flags,
    reservedFlags,
    time,
    quality: quality(
      issues,
      systolic.value === null || diastolic.value === null,
    ),
    unit,
    systolic,
    diastolic,
    meanArterialPressure,
    mmHg: {
      systolic: asMmHg(systolic),
      diastolic: asMmHg(diastolic),
      meanArterialPressure: asMmHg(meanArterialPressure),
    },
    pulseRate,
    userId: userIdRaw === 255 ? null : userIdRaw,
    userIdRaw,
    measurementStatus,
  };
}
const plxMeasurementBits = [
  [5, "measurement-ongoing"],
  [6, "early-estimated-data"],
  [7, "validated-data"],
  [8, "fully-qualified-data"],
  [9, "stored-data"],
  [10, "demonstration-data"],
  [11, "test-data"],
  [12, "calibration-ongoing"],
  [13, "measurement-unavailable"],
  [14, "questionable-measurement"],
  [15, "invalid-measurement"],
] as const;
const plxDeviceBits = [
  [0, "display-update-ongoing"],
  [1, "equipment-malfunction"],
  [2, "signal-processing-irregularity"],
  [3, "inadequate-signal"],
  [4, "poor-signal"],
  [5, "low-perfusion"],
  [6, "erratic-signal"],
  [7, "non-pulsatile-signal"],
  [8, "questionable-pulse"],
  [9, "signal-analysis-ongoing"],
  [10, "sensor-interference"],
  [11, "sensor-unconnected-to-user"],
  [12, "unknown-sensor"],
  [13, "sensor-displaced"],
  [14, "sensor-malfunction"],
  [15, "sensor-disconnected"],
] as const;
const plxInformative = new Set([
  "validated-data",
  "fully-qualified-data",
  "stored-data",
]);
function pair(reader: PacketReader): OximeterPair {
  return {
    spo2: scalar(reader, (value) => value > 0 && value <= 100),
    pulseRate: scalar(reader, positive),
  };
}
function plxParse(
  reader: PacketReader,
  provenance: HealthBleProvenance,
  continuous: boolean,
): PulseOximeterBleMeasurement {
  const flags = reader.u8();
  const { reservedFlags, issues } = base(provenance, flags, 0x1f);
  const normal = pair(reader);
  const fast = continuous && has(flags, 0) ? pair(reader) : null,
    slow = continuous && has(flags, 1) ? pair(reader) : null;
  const clockNotSet = !continuous && has(flags, 4);
  const time =
    !continuous && has(flags, 0)
      ? calendar(reader, clockNotSet)
      : receiptOnly(clockNotSet);
  const measurementStatus = has(flags, continuous ? 2 : 1)
    ? statusFlags(reader.u16(), plxMeasurementBits)
    : null;
  const deviceSensorStatus = has(flags, continuous ? 3 : 2)
    ? statusFlags(reader.u24(), plxDeviceBits)
    : null;
  const pulseAmplitudeIndex = has(flags, continuous ? 4 : 3)
    ? scalar(reader, percentage)
    : null;
  reader.end();
  scalarIssues(issues, [
    normal.spo2,
    normal.pulseRate,
    fast?.spo2 ?? null,
    fast?.pulseRate ?? null,
    slow?.spo2 ?? null,
    slow?.pulseRate ?? null,
    pulseAmplitudeIndex,
  ]);
  if (measurementStatus) {
    issues.push(
      ...measurementStatus.active.filter((x) => !plxInformative.has(x)),
    );
    if (measurementStatus.reservedBits)
      issues.push("reserved-measurement-status");
  }
  if (deviceSensorStatus) {
    issues.push(...deviceSensorStatus.active);
    if (deviceSensorStatus.reservedBits) issues.push("reserved-device-status");
  }
  const poorContact = !!deviceSensorStatus?.active.some((x) =>
    [
      "sensor-unconnected-to-user",
      "sensor-displaced",
      "sensor-disconnected",
    ].includes(x),
  );
  const unavailable =
    normal.spo2.value === null ||
    normal.pulseRate.value === null ||
    !!measurementStatus?.active.some((x) =>
      ["measurement-unavailable", "invalid-measurement"].includes(x),
    );
  return {
    kind: "pulse-oximeter",
    format: continuous ? "continuous" : "spot-check",
    provenance,
    flags,
    reservedFlags,
    time,
    quality: quality(issues, unavailable, poorContact),
    normal,
    fast,
    slow,
    measurementStatus,
    deviceSensorStatus,
    pulseAmplitudeIndex,
  };
}
function hrParse(
  reader: PacketReader,
  provenance: HealthBleProvenance,
): HeartRateBleMeasurement {
  const flags = reader.u8();
  const { reservedFlags, issues } = base(provenance, flags, 0x1f);
  const reportedHeartRateBpm = has(flags, 0) ? reader.u16() : reader.u8();
  const sensorContact = has(flags, 2)
    ? has(flags, 1)
      ? "detected"
      : "poor-contact"
    : "not-supported";
  const energy = has(flags, 3) ? reader.u16() : null;
  const rrIntervalsTicks: number[] = [];
  if (has(flags, 4)) {
    if (reader.remaining < 2 || reader.remaining % 2 !== 0)
      throw new Error("Invalid RR-interval field length");
    while (reader.remaining) rrIntervalsTicks.push(reader.u16());
  }
  reader.end();
  const poorContact = sensorContact === "poor-contact";
  if (poorContact) issues.push("poor-sensor-contact");
  if (reportedHeartRateBpm === 0) issues.push("zero-heart-rate");
  if (rrIntervalsTicks.includes(0)) issues.push("zero-rr-interval");
  return {
    kind: "heart-rate",
    provenance,
    flags,
    reservedFlags,
    time: receiptOnly(),
    quality: quality(issues, reportedHeartRateBpm === 0, poorContact),
    reportedHeartRateBpm,
    heartRateBpm:
      poorContact || reportedHeartRateBpm === 0 ? null : reportedHeartRateBpm,
    sensorContact,
    energyExpended:
      energy === null
        ? null
        : { kilojoules: energy, saturated: energy === 65535 },
    rrIntervalsTicks,
    rrIntervalsSeconds: rrIntervalsTicks.map((ticks) =>
      ticks === 0 ? null : ticks / 1024,
    ),
  };
}

/** Decode one complete characteristic value. Unknown service/characteristic
 * combinations (including intermediate cuff pressure and record envelopes)
 * cannot silently masquerade as final measurements.
 */
export function parseHealthBleMeasurement(
  packet: ArrayBuffer | ArrayBufferView,
  source: HealthBleSource,
): HealthBleMeasurement {
  const provenance = getProvenance(source);
  const { serviceUuid, characteristicUuid } = provenance;
  const ids = HEALTH_BLE_UUIDS;
  if (
    serviceUuid === ids.bloodPressureService &&
    (characteristicUuid === ids.bloodPressureMeasurement ||
      characteristicUuid === ids.enhancedBloodPressureMeasurement)
  )
    return bpParse(
      new PacketReader(packet),
      provenance,
      characteristicUuid === ids.enhancedBloodPressureMeasurement,
    );
  if (
    serviceUuid === ids.pulseOximeterService &&
    (characteristicUuid === ids.plxSpotCheckMeasurement ||
      characteristicUuid === ids.plxContinuousMeasurement)
  )
    return plxParse(
      new PacketReader(packet),
      provenance,
      characteristicUuid === ids.plxContinuousMeasurement,
    );
  if (
    serviceUuid === ids.heartRateService &&
    characteristicUuid === ids.heartRateMeasurement
  )
    return hrParse(new PacketReader(packet), provenance);
  throw new Error("Unsupported BLE service or measurement characteristic");
}
