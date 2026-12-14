export type RunStatus = 'standby' | 'running' | 'cooling' | 'completed' | 'alarm';

export type ChannelHealth = 'ok' | 'disconnected' | 'overrange';

export type TempHealth = 'ok' | 'disconnected' | 'invalid';

export type AlarmLevel = 'info' | 'warning' | 'critical';

export type AlarmCategory = 'thermal' | 'sensor' | 'ecu' | 'system';

export type DataSourceMode = 'simulator' | 'serial';

export interface SensorChannelReading {
  id: string;
  index: number;
  kind: 'torque' | 'thrust';
  name: string;
  model: string;
  transmitter: string;
  rs485Address: string;
  unit: 'N·m' | 'kgf';
  minRange: number;
  maxRange: number;
  value: number | null;
  health: ChannelHealth;
}

export interface TempPointReading {
  id: number;
  name: string;
  location: string;
  value: number | null;
  health: TempHealth;
  protectionEnabled: boolean;
}

export interface EcuTelemetry {
  rpm: number;
  throttlePct: number;
  temps: TempPointReading[];
  ambientTempC: number;
  barometricHpa: number;
  oilPressureKpa: number;
  fuelFlowLph: number;
  heaterTempC: number;
  supplyVoltageV: number;
  v28VoltageV: number;
  v28CurrentA: number;
  v100VoltageV: number;
  v100CurrentA: number;
  gen100VEnabled: boolean;
  protocol: string;
  checksumErrors: number;
}

export interface TelemetrySample {
  timestampMs: number;
  elapsedSec: number;
  effectiveRunSec: number;
  status: RunStatus;
  targetGear: number;
  currentGear: number;
  targetThrottlePct: number;
  torqueChannels: SensorChannelReading[];
  thrustChannels: SensorChannelReading[];
  activeTorqueNm: number | null;
  activeThrustKgf: number | null;
  shaftPowerKw: number | null;
  maxEnabledTempC: number | null;
  ecu: EcuTelemetry;
}

export interface AlarmEvent {
  id: string;
  timestampMs: number;
  elapsedSec: number;
  level: AlarmLevel;
  category: AlarmCategory;
  code: string;
  title: string;
  detail: string;
  acknowledged: boolean;
}

export interface GearMapping {
  gear: number;
  label: string;
  throttlePct: number;
}

export interface TempPointConfig {
  id: number;
  name: string;
  location: string;
  protectionEnabled: boolean;
}

export interface BenchConfig {
  torqueChannelCount: number;
  thrustChannelCount: number;
  torqueChannelNames: string[];
  thrustChannelNames: string[];
  tempPoints: TempPointConfig[];
  gearTable: GearMapping[];
  defaultCoolingGear: number;
  sampleRateHz: number;
  logDirectory: string;
  overTempThresholdC: number;
  overTempHoldSec: number;
  recoveryTempThresholdC: number;
  recoveryHoldSec: number;
  criticalTempThresholdC: number;
  rs485Port: string;
  rs485Baud: number;
  ecuPort: string;
  ecuBaud: number;
  ecuProtocol: string;
}

export interface SerialLinkState {
  connected: boolean;
  statusText: string;
}

export interface RunConditionPlan {
  targetGear: number;
  durationSec: number;
  coolingGear: number;
  mode: 'condition' | 'manual_log';
}

export interface ProtectionMarker {
  elapsedSec: number;
  type: 'overtemp_trigger' | 'recovery' | 'critical_alarm';
  label: string;
  tempC: number | null;
}

export interface RunLogSummary {
  id: string;
  filename: string;
  directory: string;
  createdAt: string;
  finishedAt?: string;
  status: RunStatus;
  mode: 'condition' | 'manual_log';
  targetGear: number;
  coolingGear: number;
  targetDurationSec: number;
  effectiveRunSec: number;
  totalElapsedSec: number;
  sampleCount: number;
  alarmCount: number;
  peakRpm: number;
  peakTorqueNm: number;
  peakPowerKw: number;
  peakTempC: number;
  note?: string;
}

export interface RunLogRecord {
  summary: RunLogSummary;
  samples: TelemetrySample[];
  alarms: AlarmEvent[];
}

export interface FaultInjectionState {
  thermalOverride: 'none' | 'heat_160' | 'heat_170' | 'cool_down';
  disconnectedTorqueChannels: number[];
  overrangeTorqueChannels: number[];
  disconnectedThrustChannels: number[];
  overrangeThrustChannels: number[];
  disconnectedTempIds: number[];
  invalidTempIds: number[];
}

export const RUN_STATUS_META: Record<
  RunStatus,
  { label: string; glyph: string; toneClass: string; borderClass: string }
> = {
  standby: {
    label: '待机',
    glyph: '○',
    toneClass: 'text-slate-300',
    borderClass: 'border-slate-700',
  },
  running: {
    label: '运行中',
    glyph: '●',
    toneClass: 'text-emerald-400',
    borderClass: 'border-emerald-500/40',
  },
  cooling: {
    label: '降温中',
    glyph: '▲',
    toneClass: 'text-amber-400',
    borderClass: 'border-amber-500/50',
  },
  completed: {
    label: '已完成',
    glyph: '✓',
    toneClass: 'text-cyan-400',
    borderClass: 'border-cyan-500/40',
  },
  alarm: {
    label: '报警',
    glyph: '✖',
    toneClass: 'text-rose-400',
    borderClass: 'border-rose-500/60',
  },
};
