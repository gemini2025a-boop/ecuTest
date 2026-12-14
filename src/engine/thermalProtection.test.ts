import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THRUST_MAX_KGF,
  THRUST_MIN_KGF,
  TORQUE_MAX_NM,
  TORQUE_MIN_NM,
  aggregateHealthyChannels,
  buildExternalCharacteristicCurve,
  calculatePowerKw,
  createSeedAcceptanceRunLog,
  evaluateSensorHealth,
  evaluateTempHealth,
  extractProtectionMarkers,
  resolveCommandedThrottle,
  serializeRunLogToCsv,
  validateDualSerialPorts,
} from './calculations';
import {
  createInitialThermalState,
  stepThermalController,
  type ThermalProtectionConfig,
} from './thermalProtection';
import type { SensorChannelReading, TempPointReading } from '../types/bench';

const DEFAULT_PROTECT: ThermalProtectionConfig = {
  overTempThresholdC: 160,
  overTempHoldSec: 2,
  recoveryTempThresholdC: 120,
  recoveryHoldSec: 5,
  criticalTempThresholdC: 170,
};

function makeTemps(
  values: [number | null, number | null, number | null, number | null],
  enabledFlags: [boolean, boolean, boolean, boolean] = [true, true, true, true],
): TempPointReading[] {
  return values.map((val, idx) => ({
    id: idx + 1,
    name: `缸温 ${idx + 1}`,
    location: `${idx + 1}号缸头`,
    value: val,
    health: evaluateTempHealth(val, val === null),
    protectionEnabled: enabledFlags[idx],
  }));
}

test('calculatePowerKw computes P = T * rpm / 9550 accurately', () => {
  // 200 N·m @ 4775 rpm => 200 * 4775 / 9550 = 100.000 kW
  assert.equal(calculatePowerKw(200, 4775), 100);
  assert.equal(calculatePowerKw(300, 6000), Number(((300 * 6000) / 9550).toFixed(3)));
  assert.equal(calculatePowerKw(null, 5000), null);
});

test('sensor health detects disconnect and over-range while isolating healthy channels', () => {
  assert.equal(evaluateSensorHealth(250, TORQUE_MIN_NM, TORQUE_MAX_NM), 'ok');
  assert.equal(evaluateSensorHealth(501, TORQUE_MIN_NM, TORQUE_MAX_NM), 'overrange');
  assert.equal(evaluateSensorHealth(-2, TORQUE_MIN_NM, TORQUE_MAX_NM), 'overrange');
  assert.equal(evaluateSensorHealth(null, TORQUE_MIN_NM, TORQUE_MAX_NM), 'disconnected');

  assert.equal(evaluateSensorHealth(250, THRUST_MIN_KGF, THRUST_MAX_KGF), 'ok');
  assert.equal(evaluateSensorHealth(250.5, THRUST_MIN_KGF, THRUST_MAX_KGF), 'overrange');

  const channels: SensorChannelReading[] = [
    {
      id: 'torque-1',
      index: 1,
      kind: 'torque',
      name: 'CH1',
      model: 'SBT851',
      transmitter: 'SBT-908D',
      rs485Address: '0x01',
      unit: 'N·m',
      minRange: 0,
      maxRange: 500,
      value: null,
      health: 'disconnected',
    },
    {
      id: 'torque-2',
      index: 2,
      kind: 'torque',
      name: 'CH2',
      model: 'SBT851',
      transmitter: 'SBT-908D',
      rs485Address: '0x02',
      unit: 'N·m',
      minRange: 0,
      maxRange: 500,
      value: 245.5,
      health: 'ok',
    },
  ];
  assert.equal(aggregateHealthyChannels(channels), 245.5);
});

test('over-temperature >=160C for 2s triggers cooling, pauses timer, and <120C for 5s recovers and finishes exact duration', () => {
  let state = createInitialThermalState('condition', 8, 1, 10);
  let ts = 1_000_000;
  const dt = 0.5;

  // Step 1: Run normally for 4.0 seconds (8 steps @ 110C)
  for (let i = 0; i < 8; i++) {
    ts += 500;
    const res = stepThermalController(state, {
      dtSec: dt,
      timestampMs: ts,
      temps: makeTemps([110, 112, 115, 111]),
      config: DEFAULT_PROTECT,
    });
    state = res.state;
  }
  assert.equal(state.status, 'running');
  assert.equal(state.effectiveRunSec, 4);
  assert.equal(state.currentGear, 8);

  // Step 2: Brief spike >=160C for 1.5s (<2s) then drops -> must NOT trigger cooling
  for (let i = 0; i < 3; i++) {
    ts += 500;
    state = stepThermalController(state, {
      dtSec: dt,
      timestampMs: ts,
      temps: makeTemps([140, 145, 162, 141]),
      config: DEFAULT_PROTECT,
    }).state;
  }
  assert.equal(state.status, 'running');
  // Drops below 160C resets accumulator
  ts += 500;
  state = stepThermalController(state, {
    dtSec: dt,
    timestampMs: ts,
    temps: makeTemps([140, 145, 155, 141]),
    config: DEFAULT_PROTECT,
  }).state;
  assert.equal(state.overTempAccumSec, 0);
  assert.equal(state.effectiveRunSec, 6);

  // Step 3: Sustained >=160C for 2.0s (4 steps) -> triggers cooling on 4th step
  let triggeredEvents = 0;
  for (let i = 0; i < 4; i++) {
    ts += 500;
    const res = stepThermalController(state, {
      dtSec: dt,
      timestampMs: ts,
      temps: makeTemps([150, 152, 161.5, 151]),
      config: DEFAULT_PROTECT,
    });
    state = res.state;
    if (res.events.some((e) => e.code === 'TEMP_PROTECT_TRIGGER')) {
      triggeredEvents += 1;
    }
  }
  assert.equal(triggeredEvents, 1);
  assert.equal(state.status, 'cooling');
  assert.equal(state.currentGear, 1);
  const pausedEffectiveSec = state.effectiveRunSec;

  // Step 4: While cooling at 135C for 3s -> effectiveRunSec MUST stay paused
  for (let i = 0; i < 6; i++) {
    ts += 500;
    state = stepThermalController(state, {
      dtSec: dt,
      timestampMs: ts,
      temps: makeTemps([130, 128, 135, 129]),
      config: DEFAULT_PROTECT,
    }).state;
  }
  assert.equal(state.status, 'cooling');
  assert.equal(state.effectiveRunSec, pausedEffectiveSec);

  // Step 5: Below 120C for 4.5s (<5s) -> still cooling; then 0.5s more -> recovers to gear 8!
  let recoverEvents = 0;
  for (let i = 0; i < 9; i++) {
    ts += 500;
    state = stepThermalController(state, {
      dtSec: dt,
      timestampMs: ts,
      temps: makeTemps([110, 112, 118.5, 114]),
      config: DEFAULT_PROTECT,
    }).state;
  }
  assert.equal(state.status, 'cooling');
  assert.equal(state.effectiveRunSec, pausedEffectiveSec);

  ts += 500;
  const recRes = stepThermalController(state, {
    dtSec: dt,
    timestampMs: ts,
    temps: makeTemps([109, 111, 117.0, 113]),
    config: DEFAULT_PROTECT,
  });
  state = recRes.state;
  if (recRes.events.some((e) => e.code === 'TEMP_PROTECT_RECOVER')) {
    recoverEvents += 1;
  }
  assert.equal(recoverEvents, 1);
  assert.equal(state.status, 'running');
  assert.equal(state.currentGear, 8);

  // Step 6: Finish remaining effective run seconds -> completes cleanly with effectiveRunSec === 10
  for (let i = 0; i < 20 && state.status !== 'completed'; i++) {
    ts += 500;
    state = stepThermalController(state, {
      dtSec: dt,
      timestampMs: ts,
      temps: makeTemps([115, 116, 118, 114]),
      config: DEFAULT_PROTECT,
    }).state;
  }
  assert.equal(state.status, 'completed');
  assert.equal(state.effectiveRunSec, 10);
  assert.ok(state.elapsedSec > 10, 'Total elapsed time includes paused cooling period');
});

test('temperature anomaly (disconnected/invalid) on enabled point is treated as over-temperature, disabled point is ignored', () => {
  let state = createInitialThermalState('condition', 6, 2, 30);
  let ts = 2_000_000;

  // Disabled point #4 disconnected -> ignored
  for (let i = 0; i < 6; i++) {
    ts += 500;
    state = stepThermalController(state, {
      dtSec: 0.5,
      timestampMs: ts,
      temps: makeTemps([100, 102, 101, null], [true, true, true, false]),
      config: DEFAULT_PROTECT,
    }).state;
  }
  assert.equal(state.status, 'running');

  // Enabled point #2 disconnected for 2s -> treated as over-temp -> drops to coolingGear (2)
  let anomalyCount = 0;
  let protectCount = 0;
  for (let i = 0; i < 4; i++) {
    ts += 500;
    const res = stepThermalController(state, {
      dtSec: 0.5,
      timestampMs: ts,
      temps: makeTemps([100, null, 101, 100], [true, true, true, true]),
      config: DEFAULT_PROTECT,
    });
    state = res.state;
    anomalyCount += res.events.filter((e) => e.code === 'TEMP_SENSOR_ANOMALY').length;
    protectCount += res.events.filter((e) => e.code === 'TEMP_PROTECT_TRIGGER').length;
  }
  assert.equal(anomalyCount, 1);
  assert.equal(protectCount, 1);
  assert.equal(state.status, 'cooling');
  assert.equal(state.currentGear, 2);
});

test('temperature reaching >=170C triggers critical shutdown alarm immediately', () => {
  let state = createInitialThermalState('condition', 9, 1, 60);
  const res = stepThermalController(state, {
    dtSec: 0.5,
    timestampMs: 3_000_000,
    temps: makeTemps([162, 165, 171.2, 164]),
    config: DEFAULT_PROTECT,
  });
  state = res.state;
  assert.equal(state.status, 'alarm');
  assert.equal(state.currentGear, 1);
  assert.equal(res.events.some((e) => e.code === 'TEMP_CRITICAL_170' && e.level === 'critical'), true);
});

test('seed acceptance run produces valid external curve, thermal markers, and CSV export', () => {
  const seed = createSeedAcceptanceRunLog();
  const curve = buildExternalCharacteristicCurve(seed.samples);
  assert.ok(curve.length >= 10, 'External curve should have multiple RPM bins');
  for (const pt of curve) {
    assert.equal(pt.powerKw, calculatePowerKw(pt.torqueNm, pt.rpm));
  }
  const markers = extractProtectionMarkers(seed.alarms);
  assert.equal(markers.some((m) => m.type === 'overtemp_trigger'), true);
  assert.equal(markers.some((m) => m.type === 'recovery'), true);

  const csv = serializeRunLogToCsv(seed);
  assert.ok(csv.includes('轴功率(kW)'));
  assert.ok(csv.includes('缸温3(℃)'));
});

test('validateDualSerialPorts enforces separate serial ports for ECU and Torque/Thrust RS485', () => {
  assert.equal(validateDualSerialPorts('COM3', 'COM4').valid, true);
  assert.equal(validateDualSerialPorts('COM3', 'com3').valid, false);
  assert.equal(validateDualSerialPorts('  COM4 ', 'COM4').valid, false);
  assert.equal(validateDualSerialPorts('', 'COM4').valid, false);
  assert.equal(validateDualSerialPorts('COM3', '').valid, false);
});

test('resolveCommandedThrottle prioritizes alarm lockout and cooling protection over manual control', () => {
  // Alarm forces 0% even if manual is enabled
  assert.deepEqual(
    resolveCommandedThrottle({
      status: 'alarm',
      autoGearThrottlePct: 72,
      coolingGearThrottlePct: 12,
      manualEnabled: true,
      manualThrottlePct: 85,
    }),
    { enginePoweredOn: false, throttlePct: 0, source: 'locked' },
  );

  // Cooling protection overrides manual throttle to cooling gear
  assert.deepEqual(
    resolveCommandedThrottle({
      status: 'cooling',
      autoGearThrottlePct: 72,
      coolingGearThrottlePct: 12,
      manualEnabled: true,
      manualThrottlePct: 85,
    }),
    { enginePoweredOn: true, throttlePct: 12, source: 'protection' },
  );

  // Manual throttle works in standby when > 0%
  assert.deepEqual(
    resolveCommandedThrottle({
      status: 'standby',
      autoGearThrottlePct: 72,
      coolingGearThrottlePct: 12,
      manualEnabled: true,
      manualThrottlePct: 45,
    }),
    { enginePoweredOn: true, throttlePct: 45, source: 'manual' },
  );

  // Auto gear applies during running when manual is disabled
  assert.deepEqual(
    resolveCommandedThrottle({
      status: 'running',
      autoGearThrottlePct: 72,
      coolingGearThrottlePct: 12,
      manualEnabled: false,
      manualThrottlePct: 45,
    }),
    { enginePoweredOn: true, throttlePct: 72, source: 'auto' },
  );
});
