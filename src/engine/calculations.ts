import type {
  AlarmEvent,
  BenchConfig,
  ChannelHealth,
  GearMapping,
  ProtectionMarker,
  RunLogRecord,
  SensorChannelReading,
  TelemetrySample,
  TempHealth,
} from '../types/bench';

export const TORQUE_MIN_NM = 0;
export const TORQUE_MAX_NM = 500;
export const THRUST_MIN_KGF = 0;
export const THRUST_MAX_KGF = 250;
export const TEMP_VALID_MIN_C = -40;
export const TEMP_VALID_MAX_C = 350;

export const DEFAULT_GEAR_TABLE: GearMapping[] = [
  { gear: 1, label: '1档 (怠速/降温)', throttlePct: 12 },
  { gear: 2, label: '2档', throttlePct: 22 },
  { gear: 3, label: '3档', throttlePct: 32 },
  { gear: 4, label: '4档', throttlePct: 42 },
  { gear: 5, label: '5档 (巡航低)', throttlePct: 52 },
  { gear: 6, label: '6档 (巡航中)', throttlePct: 62 },
  { gear: 7, label: '7档 (高负荷)', throttlePct: 72 },
  { gear: 8, label: '8档', throttlePct: 82 },
  { gear: 9, label: '9档', throttlePct: 91 },
  { gear: 10, label: '10档 (满油门)', throttlePct: 100 },
];

export const DEFAULT_BENCH_CONFIG: BenchConfig = {
  torqueChannelCount: 2,
  thrustChannelCount: 2,
  torqueChannelNames: ['扭矩 CH1 (主轴左)', '扭矩 CH2 (主轴右)', '扭矩 CH3 (备用)', '扭矩 CH4 (备用)'],
  thrustChannelNames: ['推力 CH1 (拉压左)', '推力 CH2 (拉压右)', '推力 CH3 (备用)', '推力 CH4 (备用)'],
  tempPoints: [
    { id: 1, name: '缸温 1', location: '1号缸头测点', protectionEnabled: true },
    { id: 2, name: '缸温 2', location: '2号缸头测点', protectionEnabled: true },
    { id: 3, name: '缸温 3', location: '3号缸头测点', protectionEnabled: true },
    { id: 4, name: '缸温 4', location: '4号缸头测点', protectionEnabled: true },
  ],
  gearTable: DEFAULT_GEAR_TABLE,
  defaultCoolingGear: 1,
  sampleRateHz: 5,
  logDirectory: './logs',
  overTempThresholdC: 160,
  overTempHoldSec: 2,
  recoveryTempThresholdC: 120,
  recoveryHoldSec: 5,
  criticalTempThresholdC: 170,
  rs485Port: 'COM4',
  rs485Baud: 115200,
  ecuPort: 'COM3',
  ecuBaud: 115200,
  ecuProtocol: 'FQ41',
};

/**
 * 校验双串口独立配置：ECU 占用一个串口，扭矩与推力共用另一个 RS485 串口，两者不得冲突
 */
export function validateDualSerialPorts(
  ecuPort: string,
  rs485Port: string,
): { valid: boolean; error?: string } {
  const ecu = ecuPort.trim();
  const sensor = rs485Port.trim();
  if (!ecu) {
    return { valid: false, error: '请填写 ECU 专用串口号（例如 COM3）。' };
  }
  if (!sensor) {
    return { valid: false, error: '请填写扭矩/推力 RS485 专用串口号（例如 COM4）。' };
  }
  if (ecu.toLowerCase() === sensor.toLowerCase()) {
    return {
      valid: false,
      error: `串口冲突：ECU 串口（${ecu}）与扭矩/推力 RS485 串口（${sensor}）必须分别占用独立串口。`,
    };
  }
  return { valid: true };
}

/**
 * 油门指令优先级仲裁：
 * 1. 报警停机锁定 (alarm) -> 强制 0% 断油
 * 2. 超温保护降温中 (cooling) -> 强制执行降温档位油门（禁止手动越权）
 * 3. 操作员启用手动油门 (manualEnabled) -> 执行操作员手动设定开度 (0-100%)
 * 4. 正常自动工况运行 (running) -> 执行目标档位映射油门
 * 5. 待机/已完成且未启用手动油门 -> 0%
 */
export function resolveCommandedThrottle(params: {
  status: 'standby' | 'running' | 'cooling' | 'completed' | 'alarm';
  autoGearThrottlePct: number;
  coolingGearThrottlePct: number;
  manualEnabled: boolean;
  manualThrottlePct: number;
}): { enginePoweredOn: boolean; throttlePct: number; source: 'locked' | 'protection' | 'manual' | 'auto' | 'idle' } {
  const { status, autoGearThrottlePct, coolingGearThrottlePct, manualEnabled, manualThrottlePct } = params;
  const clampedManual = Math.max(0, Math.min(100, Number.isFinite(manualThrottlePct) ? manualThrottlePct : 0));

  if (status === 'alarm') {
    return { enginePoweredOn: false, throttlePct: 0, source: 'locked' };
  }
  if (status === 'cooling') {
    return { enginePoweredOn: true, throttlePct: coolingGearThrottlePct, source: 'protection' };
  }
  if (manualEnabled) {
    return {
      enginePoweredOn: status === 'running' || clampedManual > 0,
      throttlePct: clampedManual,
      source: 'manual',
    };
  }
  if (status === 'running') {
    return { enginePoweredOn: true, throttlePct: autoGearThrottlePct, source: 'auto' };
  }
  return { enginePoweredOn: false, throttlePct: 0, source: 'idle' };
}

/**
 * 功率计算公式：功率 (kW) = 扭矩 (N·m) × 转速 (rpm) ÷ 9550
 */
export function calculatePowerKw(torqueNm: number | null, rpm: number): number | null {
  if (torqueNm === null || !Number.isFinite(torqueNm) || !Number.isFinite(rpm)) {
    return null;
  }
  const kw = (torqueNm * Math.max(0, rpm)) / 9550;
  return Number(kw.toFixed(3));
}

/**
 * 校验 SBT851 扭矩或 SBT-620 推力传感器通道状态
 */
export function evaluateSensorHealth(
  value: number | null | undefined,
  minRange: number,
  maxRange: number,
  isDisconnected = false,
): ChannelHealth {
  if (isDisconnected || value === null || value === undefined || !Number.isFinite(value)) {
    return 'disconnected';
  }
  if (value < minRange || value > maxRange) {
    return 'overrange';
  }
  return 'ok';
}

/**
 * 校验 ECU 温度测点有效性（断线或超出合理物理范围均视为异常）
 */
export function evaluateTempHealth(
  value: number | null | undefined,
  isDisconnected = false,
): TempHealth {
  if (isDisconnected || value === null || value === undefined) {
    return 'disconnected';
  }
  if (!Number.isFinite(value) || value < TEMP_VALID_MIN_C || value > TEMP_VALID_MAX_C) {
    return 'invalid';
  }
  return 'ok';
}

/**
 * 计算有效（未断线且未超量程）传感器通道的均值
 */
export function aggregateHealthyChannels(channels: SensorChannelReading[]): number | null {
  const valid = channels.filter((ch) => ch.health === 'ok' && ch.value !== null);
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, ch) => acc + (ch.value ?? 0), 0);
  return Number((sum / valid.length).toFixed(2));
}

export function getThrottleForGear(gearTable: GearMapping[], gear: number): number {
  const found = gearTable.find((item) => item.gear === gear);
  if (found) return found.throttlePct;
  const sorted = [...gearTable].sort((a, b) => a.gear - b.gear);
  if (sorted.length === 0) return 0;
  if (gear <= sorted[0].gear) return sorted[0].throttlePct;
  return sorted[sorted.length - 1].throttlePct;
}

export interface ExternalCurvePoint {
  rpm: number;
  torqueNm: number;
  powerKw: number;
  thrustKgf: number;
  elapsedSec: number;
  sampleCount: number;
}

/**
 * 从日志采样序列生成外特性曲线点（按转速分箱聚合，兼顾动态过渡与稳态工况）
 */
export function buildExternalCharacteristicCurve(
  samples: TelemetrySample[],
  torqueChannelIndex: number | 'avg' = 'avg',
  rpmBinSize = 150,
): ExternalCurvePoint[] {
  // 外特性曲线应优先采用正常加载运行（running）工况采样，剔除超温降档减速（cooling）引起的伪谷值
  const runningSamples = samples.filter((s) => s.status === 'running' && s.ecu.rpm >= 300);
  const sourceSamples = runningSamples.length >= 5 ? runningSamples : samples;

  const buckets = new Map<
    number,
    { rpmSum: number; torqueSum: number; thrustSum: number; elapsedSum: number; count: number }
  >();

  for (const s of sourceSamples) {
    if (s.ecu.rpm < 300) continue;
    let torqueVal: number | null = null;
    if (torqueChannelIndex === 'avg') {
      torqueVal = s.activeTorqueNm;
    } else {
      const ch = s.torqueChannels.find((c) => c.index === torqueChannelIndex);
      torqueVal = ch && ch.health === 'ok' ? ch.value : null;
    }
    if (torqueVal === null || torqueVal < 0) continue;

    const bin = Math.round(s.ecu.rpm / rpmBinSize) * rpmBinSize;
    const entry = buckets.get(bin) ?? {
      rpmSum: 0,
      torqueSum: 0,
      thrustSum: 0,
      elapsedSum: 0,
      count: 0,
    };
    entry.rpmSum += s.ecu.rpm;
    entry.torqueSum += torqueVal;
    entry.thrustSum += s.activeThrustKgf ?? 0;
    entry.elapsedSum += s.elapsedSec;
    entry.count += 1;
    buckets.set(bin, entry);
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, b]) => {
      const rpm = Math.round(b.rpmSum / b.count);
      const torqueNm = Number((b.torqueSum / b.count).toFixed(2));
      const powerKw = calculatePowerKw(torqueNm, rpm) ?? 0;
      const thrustKgf = Number((b.thrustSum / b.count).toFixed(2));
      return {
        rpm,
        torqueNm,
        powerKw,
        thrustKgf,
        elapsedSec: Number((b.elapsedSum / b.count).toFixed(1)),
        sampleCount: b.count,
      };
    });
}

/**
 * 提取热特性保护触发、恢复与停机报警时间标记
 */
export function extractProtectionMarkers(alarms: AlarmEvent[]): ProtectionMarker[] {
  const markers: ProtectionMarker[] = [];
  for (const alarm of alarms) {
    if (alarm.code === 'TEMP_PROTECT_TRIGGER') {
      const match = alarm.detail.match(/([\d.]+)\s*℃/);
      markers.push({
        elapsedSec: alarm.elapsedSec,
        type: 'overtemp_trigger',
        label: '超温降档',
        tempC: match ? Number(match[1]) : 160,
      });
    } else if (alarm.code === 'TEMP_PROTECT_RECOVER') {
      const match = alarm.detail.match(/([\d.]+)\s*℃/);
      markers.push({
        elapsedSec: alarm.elapsedSec,
        type: 'recovery',
        label: '恢复原档',
        tempC: match ? Number(match[1]) : 120,
      });
    } else if (alarm.code === 'TEMP_CRITICAL_170') {
      const match = alarm.detail.match(/([\d.]+)\s*℃/);
      markers.push({
        elapsedSec: alarm.elapsedSec,
        type: 'critical_alarm',
        label: '170℃停机报警',
        tempC: match ? Number(match[1]) : 170,
      });
    }
  }
  return markers;
}

/**
 * 格式化时间为 MM:SS.d 或 HH:MM:SS
 */
export function formatDurationSec(seconds: number, showTenths = false): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return showTenths ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

export function formatClockTime(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * 将日志转换为带 UTF-8 BOM 的 CSV 字符串，便于 Excel 直接打开追溯
 */
export function serializeRunLogToCsv(record: RunLogRecord): string {
  const maxTorqueCols = Math.max(
    2,
    ...record.samples.map((s) => s.torqueChannels.length),
  );
  const maxThrustCols = Math.max(
    2,
    ...record.samples.map((s) => s.thrustChannels.length),
  );

  const headers: string[] = [
    '时间戳',
    '总耗时(s)',
    '有效运行计时(s)',
    '运行状态',
    '目标档位',
    '当前档位',
    '执行油门(%)',
    '转速(rpm)',
    '合成扭矩(N·m)',
    '轴功率(kW)',
    '合成推力(kgf)',
  ];

  for (let i = 1; i <= maxTorqueCols; i++) {
    headers.push(`扭矩CH${i}(N·m)`, `扭矩CH${i}状态`);
  }
  for (let i = 1; i <= maxThrustCols; i++) {
    headers.push(`推力CH${i}(kgf)`, `推力CH${i}状态`);
  }

  headers.push(
    '缸温1(℃)',
    '缸温2(℃)',
    '缸温3(℃)',
    '缸温4(℃)',
    '油压(kPa)',
    '油耗量(L/h)',
    '气温(℃)',
    '气压(hPa)',
    '电源电压(V)',
    '报警/事件记录',
  );

  const alarmBySec = new Map<number, string[]>();
  for (const a of record.alarms) {
    const key = Math.round(a.elapsedSec * 2) / 2;
    const list = alarmBySec.get(key) ?? [];
    list.push(`[${a.code}] ${a.title}`);
    alarmBySec.set(key, list);
  }

  const lines: string[] = [headers.join(',')];
  for (const s of record.samples) {
    const row: (string | number)[] = [
      formatClockTime(s.timestampMs),
      s.elapsedSec.toFixed(2),
      s.effectiveRunSec.toFixed(2),
      s.status,
      s.targetGear,
      s.currentGear,
      s.ecu.throttlePct.toFixed(1),
      Math.round(s.ecu.rpm),
      s.activeTorqueNm !== null ? s.activeTorqueNm.toFixed(2) : '',
      s.shaftPowerKw !== null ? s.shaftPowerKw.toFixed(3) : '',
      s.activeThrustKgf !== null ? s.activeThrustKgf.toFixed(2) : '',
    ];

    for (let i = 0; i < maxTorqueCols; i++) {
      const ch = s.torqueChannels[i];
      row.push(ch && ch.value !== null ? ch.value.toFixed(2) : '', ch ? ch.health : '');
    }
    for (let i = 0; i < maxThrustCols; i++) {
      const ch = s.thrustChannels[i];
      row.push(ch && ch.value !== null ? ch.value.toFixed(2) : '', ch ? ch.health : '');
    }

    for (let i = 0; i < 4; i++) {
      const tp = s.ecu.temps[i];
      row.push(tp && tp.value !== null ? tp.value.toFixed(1) : tp ? tp.health : '');
    }

    const secKey = Math.round(s.elapsedSec * 2) / 2;
    const evts = alarmBySec.get(secKey);
    const eventCell = evts ? `"${evts.join(' | ').replace(/"/g, '""')}"` : '';

    row.push(
      s.ecu.oilPressureKpa.toFixed(1),
      s.ecu.fuelFlowLph.toFixed(2),
      s.ecu.ambientTempC.toFixed(1),
      s.ecu.barometricHpa.toFixed(1),
      s.ecu.supplyVoltageV.toFixed(1),
      eventCell,
    );

    lines.push(row.join(','));
  }

  return `\uFEFF${lines.join('\n')}\n`;
}

/**
 * 生成一条完整的历史验收试车日志（含外特性扫频段 + 160℃超温降档保护 + <120℃恢复原档 + 计时暂停/恢复）
 * 确保首次打开曲线回放页面即可立即查看、缩放、读取具体数值与导出图片
 */
export function createSeedAcceptanceRunLog(): RunLogRecord {
  const startMs = new Date('2026-12-14T08:30:00Z').getTime();
  const samples: TelemetrySample[] = [];
  const alarms: AlarmEvent[] = [];

  const dt = 0.5;
  const totalSec = 95;
  let effectiveRunSec = 0;
  let currentTemp1 = 76;
  let currentTemp2 = 74;
  let currentTemp3 = 79;
  let currentTemp4 = 75;
  let rpm = 1400;

  let status: TelemetrySample['status'] = 'running';
  let currentGear = 8;
  const targetGear = 8;
  const coolingGear = 1;

  for (let i = 0; i <= Math.round(totalSec / dt); i++) {
    const elapsedSec = Number((i * dt).toFixed(2));
    const ts = startMs + elapsedSec * 1000;

    // 阶段1 (0-18s): 阶梯扫频升速至8档，覆盖完整外特性转速区间 1600 -> 7200 rpm
    // 阶段2 (18-44s): 8档高负荷持续运行，缸温3在42s达到160℃并持续2s，44s触发超温保护降1档
    // 阶段3 (44-67s): 降温中（有效计时暂停），62s全缸温<120℃，持续5s至67s自动恢复8档
    // 阶段4 (67-95s): 恢复8档继续运行，直到有效计时达到72s自动结束
    let targetRpm = 6800;
    let targetThrottle = 82;

    if (elapsedSec < 18) {
      const ratio = elapsedSec / 18;
      currentGear = Math.min(8, Math.max(2, Math.round(2 + ratio * 6)));
      targetRpm = 1800 + ratio * 5100;
      targetThrottle = 22 + ratio * 60;
      status = 'running';
    } else if (elapsedSec < 44) {
      currentGear = targetGear;
      targetRpm = 6900 + Math.sin(elapsedSec * 0.4) * 90;
      targetThrottle = 82;
      status = 'running';
    } else if (elapsedSec < 67) {
      currentGear = coolingGear;
      targetRpm = 1850;
      targetThrottle = 12;
      status = 'cooling';
    } else if (elapsedSec < 95) {
      currentGear = targetGear;
      targetRpm = 6850 + Math.cos(elapsedSec * 0.3) * 80;
      targetThrottle = 82;
      status = 'running';
    } else {
      currentGear = 1;
      targetRpm = 1400;
      targetThrottle = 12;
      status = 'completed';
    }

    rpm += (targetRpm - rpm) * 0.35;

    // 缸温演变模型（确保 42s 达 160℃ -> 44s 触发保护；62s 降至 <120℃ -> 67s 恢复）
    if (elapsedSec < 44) {
      const heatRate = elapsedSec < 18 ? 1.75 : 2.15;
      currentTemp3 = Math.min(163.8, currentTemp3 + heatRate * dt);
      currentTemp1 = Math.min(156.2, currentTemp1 + heatRate * 0.92 * dt);
      currentTemp2 = Math.min(153.5, currentTemp2 + heatRate * 0.88 * dt);
      currentTemp4 = Math.min(158.1, currentTemp4 + heatRate * 0.95 * dt);
    } else if (elapsedSec < 67) {
      currentTemp3 = Math.max(106.4, currentTemp3 - 2.65 * dt);
      currentTemp1 = Math.max(101.2, currentTemp1 - 2.55 * dt);
      currentTemp2 = Math.max(99.5, currentTemp2 - 2.45 * dt);
      currentTemp4 = Math.max(103.8, currentTemp4 - 2.6 * dt);
    } else {
      currentTemp3 = Math.min(148.5, currentTemp3 + 1.45 * dt);
      currentTemp1 = Math.min(142.0, currentTemp1 + 1.38 * dt);
      currentTemp2 = Math.min(139.2, currentTemp2 + 1.32 * dt);
      currentTemp4 = Math.min(144.8, currentTemp4 + 1.42 * dt);
    }

    if (status === 'running') {
      effectiveRunSec = Number((effectiveRunSec + dt).toFixed(2));
    }

    // 真实外特性扭矩曲线：在 ~5200 rpm 附近达到峰值扭矩 ~318 N·m，随后平缓下降，功率在 ~6900 rpm 达峰
    const normRpm = Math.max(0, Math.min(1, (rpm - 1200) / 6200));
    const baseTorque =
      (78 + 245 * Math.sin(normRpm * Math.PI * 0.78) + 25 * normRpm) *
      (0.32 + 0.68 * (targetThrottle / 100));
    const t1 = Number(Math.max(5, Math.min(495, baseTorque + Math.sin(i * 0.7) * 2.1)).toFixed(2));
    const t2 = Number(Math.max(5, Math.min(495, baseTorque - 1.4 + Math.cos(i * 0.5) * 1.9)).toFixed(2));
    const activeTorque = Number(((t1 + t2) / 2).toFixed(2));

    const baseThrust = 18 + 185 * Math.pow(rpm / 7500, 1.85) * (0.4 + 0.6 * (targetThrottle / 100));
    const f1 = Number(Math.max(2, Math.min(248, baseThrust + Math.sin(i * 0.6) * 1.2)).toFixed(2));
    const f2 = Number(Math.max(2, Math.min(248, baseThrust + 0.8 + Math.cos(i * 0.4) * 1.1)).toFixed(2));
    const activeThrust = Number(((f1 + f2) / 2).toFixed(2));

    const powerKw = calculatePowerKw(activeTorque, rpm);

    const temps = [
      { id: 1, name: '缸温 1', location: '1号缸头测点', value: Number(currentTemp1.toFixed(1)), health: 'ok' as const, protectionEnabled: true },
      { id: 2, name: '缸温 2', location: '2号缸头测点', value: Number(currentTemp2.toFixed(1)), health: 'ok' as const, protectionEnabled: true },
      { id: 3, name: '缸温 3', location: '3号缸头测点', value: Number(currentTemp3.toFixed(1)), health: 'ok' as const, protectionEnabled: true },
      { id: 4, name: '缸温 4', location: '4号缸头测点', value: Number(currentTemp4.toFixed(1)), health: 'ok' as const, protectionEnabled: true },
    ];

    samples.push({
      timestampMs: ts,
      elapsedSec,
      effectiveRunSec,
      status,
      targetGear,
      currentGear,
      targetThrottlePct: Number(targetThrottle.toFixed(1)),
      torqueChannels: [
        {
          id: 'torque-1',
          index: 1,
          kind: 'torque',
          name: '扭矩 CH1 (主轴左)',
          model: 'SBT851',
          transmitter: 'SBT-908D',
          rs485Address: '0x01',
          unit: 'N·m',
          minRange: TORQUE_MIN_NM,
          maxRange: TORQUE_MAX_NM,
          value: t1,
          health: 'ok',
        },
        {
          id: 'torque-2',
          index: 2,
          kind: 'torque',
          name: '扭矩 CH2 (主轴右)',
          model: 'SBT851',
          transmitter: 'SBT-908D',
          rs485Address: '0x02',
          unit: 'N·m',
          minRange: TORQUE_MIN_NM,
          maxRange: TORQUE_MAX_NM,
          value: t2,
          health: 'ok',
        },
      ],
      thrustChannels: [
        {
          id: 'thrust-1',
          index: 1,
          kind: 'thrust',
          name: '推力 CH1 (拉压左)',
          model: 'SBT-620',
          transmitter: 'SBT-908D',
          rs485Address: '0x03',
          unit: 'kgf',
          minRange: THRUST_MIN_KGF,
          maxRange: THRUST_MAX_KGF,
          value: f1,
          health: 'ok',
        },
        {
          id: 'thrust-2',
          index: 2,
          kind: 'thrust',
          name: '推力 CH2 (拉压右)',
          model: 'SBT-620',
          transmitter: 'SBT-908D',
          rs485Address: '0x04',
          unit: 'kgf',
          minRange: THRUST_MIN_KGF,
          maxRange: THRUST_MAX_KGF,
          value: f2,
          health: 'ok',
        },
      ],
      activeTorqueNm: activeTorque,
      activeThrustKgf: activeThrust,
      shaftPowerKw: powerKw,
      maxEnabledTempC: Math.max(...temps.map((t) => t.value)),
      ecu: {
        rpm: Math.round(rpm),
        throttlePct: Number(targetThrottle.toFixed(1)),
        temps,
        ambientTempC: 23.4,
        barometricHpa: 1012.8,
        oilPressureKpa: Number((260 + (rpm / 7500) * 240).toFixed(1)),
        fuelFlowLph: Number((4.5 + (targetThrottle / 100) * 34.2).toFixed(2)),
        heaterTempC: 48.2,
        supplyVoltageV: 27.9,
        v28VoltageV: 28.1,
        v28CurrentA: Number((6.2 + (rpm / 7500) * 4.5).toFixed(1)),
        v100VoltageV: 99.6,
        v100CurrentA: Number((1.8 + (rpm / 7500) * 8.4).toFixed(1)),
        gen100VEnabled: true,
        protocol: 'FQ41',
        checksumErrors: 0,
      },
    });
  }

  alarms.push(
    {
      id: 'seed-evt-1',
      timestampMs: startMs,
      elapsedSec: 0,
      level: 'info',
      category: 'system',
      code: 'RUN_START',
      title: '自动工况运行启动',
      detail: '目标档位 8档 (82%)，设定有效运行时长 72s，降温档位 1档 (12%)。',
      acknowledged: true,
    },
    {
      id: 'seed-evt-2',
      timestampMs: startMs + 44000,
      elapsedSec: 44.0,
      level: 'warning',
      category: 'thermal',
      code: 'TEMP_PROTECT_TRIGGER',
      title: '触发超温保护：自动降至降温档位',
      detail: '缸温 3 持续 2.0s ≥ 160℃（当前 163.8℃），油门自动降至 1档 (12%)，有效运行计时暂停。',
      acknowledged: true,
    },
    {
      id: 'seed-evt-3',
      timestampMs: startMs + 67000,
      elapsedSec: 67.0,
      level: 'info',
      category: 'thermal',
      code: 'TEMP_PROTECT_RECOVER',
      title: '温度恢复正常：自动切回原工况档位',
      detail: '全测点温度持续 5.0s < 120℃（最高 106.4℃），自动恢复至 8档 (82%)，有效计时继续。',
      acknowledged: true,
    },
    {
      id: 'seed-evt-4',
      timestampMs: startMs + 95000,
      elapsedSec: 95.0,
      level: 'info',
      category: 'system',
      code: 'RUN_COMPLETED',
      title: '工况运行自动结束',
      detail: '累计有效运行时长已达到 72.0s，已自动归档日志文件。',
      acknowledged: true,
    },
  );

  const peakRpm = Math.max(...samples.map((s) => s.ecu.rpm));
  const peakTorqueNm = Math.max(...samples.map((s) => s.activeTorqueNm ?? 0));
  const peakPowerKw = Math.max(...samples.map((s) => s.shaftPowerKw ?? 0));
  const peakTempC = Math.max(...samples.map((s) => s.maxEnabledTempC ?? 0));

  return {
    summary: {
      id: 'bench_run_20261214_sample',
      filename: 'bench_run_20261214_083000_sample.csv',
      directory: './logs',
      createdAt: new Date(startMs).toISOString(),
      finishedAt: new Date(startMs + 95000).toISOString(),
      status: 'completed',
      mode: 'condition',
      targetGear: 8,
      coolingGear: 1,
      targetDurationSec: 72,
      effectiveRunSec: 72,
      totalElapsedSec: 95,
      sampleCount: samples.length,
      alarmCount: alarms.length,
      peakRpm,
      peakTorqueNm: Number(peakTorqueNm.toFixed(2)),
      peakPowerKw: Number(peakPowerKw.toFixed(2)),
      peakTempC: Number(peakTempC.toFixed(1)),
      note: '预置验收示范日志（含外特性扫频与 160℃/120℃ 超温保护全过程）',
    },
    samples,
    alarms,
  };
}
