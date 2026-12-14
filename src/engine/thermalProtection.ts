import type {
  AlarmEvent,
  RunStatus,
  TempPointReading,
} from '../types/bench';

export interface ThermalProtectionConfig {
  overTempThresholdC: number; // default 160
  overTempHoldSec: number; // default 2
  recoveryTempThresholdC: number; // default 120
  recoveryHoldSec: number; // default 5
  criticalTempThresholdC: number; // default 170
}

export interface ThermalControllerState {
  status: RunStatus;
  mode: 'condition' | 'manual_log';
  targetGear: number;
  coolingGear: number;
  currentGear: number;
  targetDurationSec: number;
  elapsedSec: number;
  effectiveRunSec: number;
  overTempAccumSec: number;
  recoveryAccumSec: number;
  criticalAlarmTriggered: boolean;
  lastTempAnomalyActive: boolean;
}

export interface ThermalStepInput {
  dtSec: number;
  timestampMs: number;
  temps: TempPointReading[];
  config: ThermalProtectionConfig;
}

export interface ThermalStepResult {
  state: ThermalControllerState;
  events: AlarmEvent[];
  maxEnabledTempC: number | null;
  hasTempAnomaly: boolean;
}

let eventCounter = 1;
function makeEventId(timestampMs: number): string {
  eventCounter += 1;
  return `evt-${timestampMs}-${eventCounter}`;
}

export function createInitialThermalState(
  mode: 'condition' | 'manual_log',
  targetGear: number,
  coolingGear: number,
  targetDurationSec: number,
): ThermalControllerState {
  return {
    status: 'running',
    mode,
    targetGear,
    coolingGear,
    currentGear: targetGear,
    targetDurationSec: Math.max(1, targetDurationSec),
    elapsedSec: 0,
    effectiveRunSec: 0,
    overTempAccumSec: 0,
    recoveryAccumSec: 0,
    criticalAlarmTriggered: false,
    lastTempAnomalyActive: false,
  };
}

/**
 * 工况运行与超温保护核心状态机（纯函数，支持高确定性单元测试）：
 * 1. 任一已启用温度测点 >= 160℃ 并持续 2s -> 降至降温档位，状态切换为 cooling，有效计时暂停
 * 2. 任一已启用温度测点断线或无效值 -> 按超温处理，触发报警并进入保护逻辑
 * 3. 降温中：全部已启用测点有效且 < 120℃ 并稳定 5s -> 恢复原目标档位，状态切换回 running，有效计时继续
 * 4. 任一已启用温度测点 >= 170℃ -> 触发停机报警（status = alarm），降至降温档位，提示人工停机（上位机非安全级设备）
 * 5. 工况模式下，有效运行计时达到设定时长 -> 自动结束（status = completed）
 */
export function stepThermalController(
  prev: ThermalControllerState,
  input: ThermalStepInput,
): ThermalStepResult {
  const { dtSec, timestampMs, temps, config } = input;
  const events: AlarmEvent[] = [];

  // 如果处于待机或已完成，保持不推进
  if (prev.status === 'standby' || prev.status === 'completed') {
    return {
      state: prev,
      events,
      maxEnabledTempC: computeMaxEnabledTemp(temps),
      hasTempAnomaly: false,
    };
  }

  const next: ThermalControllerState = {
    ...prev,
    elapsedSec: Number((prev.elapsedSec + dtSec).toFixed(3)),
  };

  const enabledTemps = temps.filter((t) => t.protectionEnabled);
  const anomalousPoints = enabledTemps.filter(
    (t) => t.health !== 'ok' || t.value === null || !Number.isFinite(t.value),
  );
  const validValues = enabledTemps
    .filter((t) => t.health === 'ok' && t.value !== null && Number.isFinite(t.value))
    .map((t) => ({ point: t, value: t.value as number }));

  const hasTempAnomaly = anomalousPoints.length > 0;
  const maxEntry = validValues.reduce<{ point: TempPointReading; value: number } | null>(
    (acc, cur) => (acc === null || cur.value > acc.value ? cur : acc),
    null,
  );
  const maxEnabledTempC = maxEntry ? maxEntry.value : null;

  // 记录温度异常出现事件（仅在状态变化边沿记录一次，避免刷屏）
  if (hasTempAnomaly && !prev.lastTempAnomalyActive) {
    const names = anomalousPoints.map((p) => `${p.name}(${p.health === 'disconnected' ? '断线' : '无效值'})`).join('、');
    events.push({
      id: makeEventId(timestampMs),
      timestampMs,
      elapsedSec: next.elapsedSec,
      level: 'warning',
      category: 'thermal',
      code: 'TEMP_SENSOR_ANOMALY',
      title: '温度测点数据异常（按超温处理）',
      detail: `${names} 采集异常，系统按超温保护策略计入超温判据。`,
      acknowledged: false,
    });
  }
  next.lastTempAnomalyActive = hasTempAnomaly;

  // 规则 6：温度 >= 170℃ 仍无法下降 -> 触发停机报警
  if (maxEntry && maxEntry.value >= config.criticalTempThresholdC) {
    next.status = 'alarm';
    next.currentGear = next.coolingGear;
    next.recoveryAccumSec = 0;

    if (!prev.criticalAlarmTriggered) {
      next.criticalAlarmTriggered = true;
      events.push({
        id: makeEventId(timestampMs),
        timestampMs,
        elapsedSec: next.elapsedSec,
        level: 'critical',
        category: 'thermal',
        code: 'TEMP_CRITICAL_170',
        title: `紧急超温报警（≥ ${config.criticalTempThresholdC}℃）请立即停机`,
        detail: `${maxEntry.point.name} 已升至 ${maxEntry.value.toFixed(1)}℃，油门已强降至 ${next.coolingGear}档。请注意：上位机不作为安全级设备，请立即执行台架物理停机！`,
        acknowledged: false,
      });
    }

    return {
      state: next,
      events,
      maxEnabledTempC,
      hasTempAnomaly,
    };
  }

  // 若已处于 alarm（170℃停机报警锁定状态），需人工停机/复位，不自动恢复运行
  if (prev.status === 'alarm') {
    next.currentGear = next.coolingGear;
    return {
      state: next,
      events,
      maxEnabledTempC,
      hasTempAnomaly,
    };
  }

  // 判断当前步是否满足超温条件（任一启用测点 >= 160℃ 或存在温度异常）
  const isOverTempCondition =
    hasTempAnomaly || (maxEntry !== null && maxEntry.value >= config.overTempThresholdC);

  if (prev.status === 'running') {
    if (isOverTempCondition) {
      next.overTempAccumSec = Number((prev.overTempAccumSec + dtSec).toFixed(3));
      if (next.overTempAccumSec >= config.overTempHoldSec) {
        // 触发超温保护 -> 进入降温中，降至预设降温档位，暂停有效计时
        next.status = 'cooling';
        next.currentGear = next.coolingGear;
        next.overTempAccumSec = 0;
        next.recoveryAccumSec = 0;

        const reasonText = hasTempAnomaly
          ? `温度测点异常（${anomalousPoints.map((p) => p.name).join('、')}）持续 ${config.overTempHoldSec}s`
          : `${maxEntry?.point.name} 持续 ${config.overTempHoldSec}s ≥ ${config.overTempThresholdC}℃（当前 ${maxEntry?.value.toFixed(1)}℃）`;

        events.push({
          id: makeEventId(timestampMs),
          timestampMs,
          elapsedSec: next.elapsedSec,
          level: 'warning',
          category: 'thermal',
          code: 'TEMP_PROTECT_TRIGGER',
          title: '触发超温保护：自动降至降温档位',
          detail: `${reasonText}，油门已自动降至 ${next.coolingGear}档，有效运行计时暂停。`,
          acknowledged: false,
        });

        return {
          state: next,
          events,
          maxEnabledTempC,
          hasTempAnomaly,
        };
      }
    } else {
      next.overTempAccumSec = 0;
    }

    // 正常 running 状态累加有效运行计时
    next.currentGear = next.targetGear;
    next.effectiveRunSec = Number((prev.effectiveRunSec + dtSec).toFixed(3));

    // 工况模式下检查是否达到设定有效运行时长
    if (next.mode === 'condition' && next.effectiveRunSec >= next.targetDurationSec) {
      next.effectiveRunSec = next.targetDurationSec;
      next.status = 'completed';
      next.currentGear = next.coolingGear;
      events.push({
        id: makeEventId(timestampMs),
        timestampMs,
        elapsedSec: next.elapsedSec,
        level: 'info',
        category: 'system',
        code: 'RUN_COMPLETED',
        title: '工况运行自动完成',
        detail: `累计有效运行时长已达 ${next.targetDurationSec}s（总耗时 ${next.elapsedSec.toFixed(1)}s），已自动结束工况并归档日志。`,
        acknowledged: false,
      });
    }

    return {
      state: next,
      events,
      maxEnabledTempC,
      hasTempAnomaly,
    };
  }

  // 降温中状态（cooling）：有效计时暂停，等待全部启用测点有效且 < 120℃ 持续 5 秒
  if (prev.status === 'cooling') {
    next.currentGear = next.coolingGear;

    const allValidAndCooled =
      !hasTempAnomaly &&
      (enabledTemps.length === 0 ||
        (maxEntry !== null && maxEntry.value < config.recoveryTempThresholdC));

    if (allValidAndCooled) {
      next.recoveryAccumSec = Number((prev.recoveryAccumSec + dtSec).toFixed(3));
      if (next.recoveryAccumSec >= config.recoveryHoldSec) {
        next.status = 'running';
        next.currentGear = next.targetGear;
        next.recoveryAccumSec = 0;
        next.overTempAccumSec = 0;
        events.push({
          id: makeEventId(timestampMs),
          timestampMs,
          elapsedSec: next.elapsedSec,
          level: 'info',
          category: 'thermal',
          code: 'TEMP_PROTECT_RECOVER',
          title: '温度回落稳定：自动恢复原工况档位',
          detail: `全部测点已稳定 ${config.recoveryHoldSec}s < ${config.recoveryTempThresholdC}℃（最高 ${maxEntry ? maxEntry.value.toFixed(1) : '--'}℃），已恢复至 ${next.targetGear}档并继续计时。`,
          acknowledged: false,
        });
      }
    } else {
      next.recoveryAccumSec = 0;
    }

    return {
      state: next,
      events,
      maxEnabledTempC,
      hasTempAnomaly,
    };
  }

  return {
    state: next,
    events,
    maxEnabledTempC,
    hasTempAnomaly,
  };
}

function computeMaxEnabledTemp(temps: TempPointReading[]): number | null {
  const vals = temps
    .filter((t) => t.protectionEnabled && t.health === 'ok' && t.value !== null)
    .map((t) => t.value as number);
  return vals.length > 0 ? Math.max(...vals) : null;
}
