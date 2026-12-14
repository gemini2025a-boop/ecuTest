import type {
  BenchConfig,
  EcuTelemetry,
  FaultInjectionState,
  SensorChannelReading,
  TempPointReading,
} from '../types/bench';
import {
  THRUST_MAX_KGF,
  THRUST_MIN_KGF,
  TORQUE_MAX_NM,
  TORQUE_MIN_NM,
  evaluateSensorHealth,
  evaluateTempHealth,
} from './calculations';

export interface SimulatorPhysicsState {
  rpm: number;
  throttlePct: number;
  cylinderTemps: [number, number, number, number];
  tickIndex: number;
}

export function createInitialSimulatorPhysics(): SimulatorPhysicsState {
  return {
    rpm: 0,
    throttlePct: 0,
    cylinderTemps: [34.5, 33.8, 35.2, 34.1],
    tickIndex: 0,
  };
}

export interface SimulatorStepOutput {
  physics: SimulatorPhysicsState;
  torqueChannels: SensorChannelReading[];
  thrustChannels: SensorChannelReading[];
  ecu: EcuTelemetry;
}

/**
 * 台架物理与传感器仿真器：
 * 模拟航空活塞/涡轴发动机转速惯性、SBT851 多路扭矩、SBT-620 多路推力及 Horizon FQ41 ECU 数据，
 * 并支持在验收时注入超温、断线、超量程等故障。
 */
export function stepBenchSimulator(
  prev: SimulatorPhysicsState,
  dtSec: number,
  targetThrottlePct: number,
  enginePoweredOn: boolean,
  config: BenchConfig,
  faults: FaultInjectionState,
): SimulatorStepOutput {
  const tick = prev.tickIndex + 1;

  // 1. 油门与转速动态响应
  const desiredThrottle = enginePoweredOn ? Math.max(0, Math.min(100, targetThrottlePct)) : 0;
  const throttlePct = prev.throttlePct + (desiredThrottle - prev.throttlePct) * Math.min(1, dtSec * 4.2);

  const desiredRpm = enginePoweredOn ? 1150 + (throttlePct / 100) * 6350 : 0;
  const rpmAlpha = enginePoweredOn ? Math.min(1, dtSec * 1.9) : Math.min(1, dtSec * 1.4);
  const noiseRpm = enginePoweredOn ? Math.sin(tick * 0.7) * 14 + Math.cos(tick * 1.3) * 8 : 0;
  const rpm = Math.max(0, prev.rpm + (desiredRpm - prev.rpm) * rpmAlpha + noiseRpm * 0.15);

  // 2. 4路缸温动态模型 + 验收热故障注入
  const baseOffsets: [number, number, number, number] = [1.2, -1.8, 4.4, 0.5];
  const nextTemps: [number, number, number, number] = [...prev.cylinderTemps];

  for (let i = 0; i < 4; i++) {
    let targetTemp = enginePoweredOn
      ? 68 + (throttlePct / 100) * 86 + baseOffsets[i]
      : 28 + baseOffsets[i] * 0.3;

    let rate = dtSec * 0.16;

    if (faults.thermalOverride === 'heat_160') {
      targetTemp = 165.5 + baseOffsets[i] * 0.6;
      rate = dtSec * 1.35;
    } else if (faults.thermalOverride === 'heat_170') {
      targetTemp = 175.8 + baseOffsets[i] * 0.5;
      rate = dtSec * 1.6;
    } else if (faults.thermalOverride === 'cool_down') {
      targetTemp = 96.0 + baseOffsets[i] * 0.6;
      rate = dtSec * 1.45;
    }

    const jitter = Math.sin(tick * 0.35 + i * 1.7) * 0.12;
    nextTemps[i] = Number(
      Math.max(22, prev.cylinderTemps[i] + (targetTemp - prev.cylinderTemps[i]) * Math.min(0.85, rate) + jitter).toFixed(1),
    );
  }

  // 3. 构造 ECU 4路温度测点（含断线/无效值注入）
  const temps: TempPointReading[] = config.tempPoints.map((tp, idx) => {
    const isDisconnected = faults.disconnectedTempIds.includes(tp.id);
    const isInvalid = faults.invalidTempIds.includes(tp.id);
    let rawValue: number | null = nextTemps[idx] ?? 35;
    if (isDisconnected) rawValue = null;
    else if (isInvalid) rawValue = 999.9;

    const health = evaluateTempHealth(rawValue, isDisconnected);
    return {
      id: tp.id,
      name: tp.name,
      location: tp.location,
      value: health === 'disconnected' ? null : rawValue,
      health,
      protectionEnabled: tp.protectionEnabled,
    };
  });

  // 4. 外特性扭矩曲线模型 (SBT851 0-500 N·m)
  const normRpm = Math.max(0, Math.min(1, (rpm - 1100) / 6400));
  const baseTorqueNm =
    enginePoweredOn && rpm > 400
      ? (72 + 248 * Math.sin(normRpm * Math.PI * 0.78) + 22 * normRpm) *
        (0.28 + 0.72 * (throttlePct / 100))
      : 0;

  const torqueChannels: SensorChannelReading[] = Array.from(
    { length: config.torqueChannelCount },
    (_, i) => {
      const chIndex = i + 1;
      const isDisconnected = faults.disconnectedTorqueChannels.includes(chIndex);
      const isOverrange = faults.overrangeTorqueChannels.includes(chIndex);

      let rawValue: number | null;
      if (isDisconnected) {
        rawValue = null;
      } else if (isOverrange) {
        rawValue = 528.6 + i * 3.1;
      } else {
        const channelBias = enginePoweredOn && rpm > 200 ? (i - 0.5) * 1.8 : 0;
        const ripple = enginePoweredOn && rpm > 200 ? Math.sin(tick * 0.55 + i * 2.1) * 1.9 : 0;
        rawValue = Number(Math.max(0, baseTorqueNm + channelBias + ripple).toFixed(2));
      }

      const health = evaluateSensorHealth(rawValue, TORQUE_MIN_NM, TORQUE_MAX_NM, isDisconnected);
      return {
        id: `torque-${chIndex}`,
        index: chIndex,
        kind: 'torque',
        name: config.torqueChannelNames[i] ?? `扭矩 CH${chIndex}`,
        model: 'SBT851',
        transmitter: 'SBT-908D',
        rs485Address: `0x0${chIndex}`,
        unit: 'N·m',
        minRange: TORQUE_MIN_NM,
        maxRange: TORQUE_MAX_NM,
        value: health === 'disconnected' ? null : rawValue,
        health,
      };
    },
  );

  // 5. 推力模型 (SBT-620 0-250 kgf)
  const baseThrustKgf =
    enginePoweredOn && rpm > 400
      ? (14 + 192 * Math.pow(rpm / 7500, 1.85)) * (0.35 + 0.65 * (throttlePct / 100))
      : 0;

  const thrustChannels: SensorChannelReading[] = Array.from(
    { length: config.thrustChannelCount },
    (_, i) => {
      const chIndex = i + 1;
      const isDisconnected = faults.disconnectedThrustChannels.includes(chIndex);
      const isOverrange = faults.overrangeThrustChannels.includes(chIndex);

      let rawValue: number | null;
      if (isDisconnected) {
        rawValue = null;
      } else if (isOverrange) {
        rawValue = 264.8 + i * 2.4;
      } else {
        const channelBias = enginePoweredOn && rpm > 200 ? (i - 0.5) * 1.1 : 0;
        const ripple = enginePoweredOn && rpm > 200 ? Math.cos(tick * 0.45 + i * 1.9) * 1.1 : 0;
        rawValue = Number(Math.max(0, baseThrustKgf + channelBias + ripple).toFixed(2));
      }

      const health = evaluateSensorHealth(rawValue, THRUST_MIN_KGF, THRUST_MAX_KGF, isDisconnected);
      return {
        id: `thrust-${chIndex}`,
        index: chIndex,
        kind: 'thrust',
        name: config.thrustChannelNames[i] ?? `推力 CH${chIndex}`,
        model: 'SBT-620',
        transmitter: 'SBT-908D',
        rs485Address: `0x0${config.torqueChannelCount + chIndex}`,
        unit: 'kgf',
        minRange: THRUST_MIN_KGF,
        maxRange: THRUST_MAX_KGF,
        value: health === 'disconnected' ? null : rawValue,
        health,
      };
    },
  );

  const ecu: EcuTelemetry = {
    rpm: Math.round(rpm),
    throttlePct: Number(throttlePct.toFixed(1)),
    temps,
    ambientTempC: 23.4,
    barometricHpa: 1012.8,
    oilPressureKpa: enginePoweredOn ? Number((195 + (rpm / 7500) * 310).toFixed(1)) : 0,
    fuelFlowLph: enginePoweredOn ? Number((3.6 + (throttlePct / 100) * 35.8).toFixed(2)) : 0,
    heaterTempC: enginePoweredOn ? Number((46.5 + (throttlePct / 100) * 12).toFixed(1)) : 24.1,
    supplyVoltageV: enginePoweredOn ? 27.9 : 27.4,
    v28VoltageV: enginePoweredOn ? 28.1 : 27.6,
    v28CurrentA: enginePoweredOn ? Number((5.2 + (rpm / 7500) * 5.8).toFixed(1)) : 0.8,
    v100VoltageV: enginePoweredOn ? 99.6 : 0,
    v100CurrentA: enginePoweredOn ? Number((1.4 + (rpm / 7500) * 9.2).toFixed(1)) : 0,
    gen100VEnabled: enginePoweredOn,
    protocol: config.ecuProtocol || 'FQ41',
    checksumErrors: 0,
  };

  return {
    physics: {
      rpm,
      throttlePct,
      cylinderTemps: nextTemps,
      tickIndex: tick,
    },
    torqueChannels,
    thrustChannels,
    ecu,
  };
}
