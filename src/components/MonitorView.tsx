import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  Download,
  Flame,
  Gauge,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  Thermometer,
  Usb,
  Wrench,
} from 'lucide-react';
import type {
  BenchConfig,
  DataSourceMode,
  FaultInjectionState,
  RunLogSummary,
  RunStatus,
  SerialLinkState,
  TelemetrySample,
} from '../types/bench';
import { RUN_STATUS_META } from '../types/bench';
import {
  formatDurationSec,
  getThrottleForGear,
} from '../engine/calculations';
import { RpmGauge } from './RpmGauge';
import { LiveMiniSparkline } from './LiveMiniSparkline';

interface MonitorViewProps {
  config: BenchConfig;
  status: RunStatus;
  sample: TelemetrySample;
  history: TelemetrySample[];
  activeLogSummary: RunLogSummary | null;
  lastCompletedLogId: string | null;
  targetGear: number;
  durationSec: number;
  coolingGear: number;
  effectiveRunSec: number;
  elapsedSec: number;
  overTempAccumSec: number;
  recoveryAccumSec: number;
  runMode: 'condition' | 'manual_log';
  manualThrottleEnabled: boolean;
  manualThrottlePct: number;
  dataSource: DataSourceMode;
  ecuSerial: SerialLinkState;
  sensorSerial: SerialLinkState;
  simSpeed: number;
  faults: FaultInjectionState;
  onTargetGearChange: (gear: number) => void;
  onDurationSecChange: (sec: number) => void;
  onCoolingGearChange: (gear: number) => void;
  onManualThrottleEnabledChange: (enabled: boolean, overridePct?: number) => void;
  onManualThrottlePctChange: (pct: number) => void;
  onStartConditionRun: () => void;
  onStartManualLogging: () => void;
  onStopRun: (isEmergency?: boolean) => void;
  onResetAlarm: () => void;
  onDataSourceChange: (mode: DataSourceMode) => void;
  onConnectEcuSerial: () => void;
  onDisconnectEcuSerial: () => void;
  onConnectSensorSerial: () => void;
  onDisconnectSensorSerial: () => void;
  onSimSpeedChange: (speed: number) => void;
  onFaultsChange: (updater: (prev: FaultInjectionState) => FaultInjectionState) => void;
  onOpenPlayback: (logId?: string) => void;
  onExportCurrentCsv: () => void;
}

export const MonitorView: React.FC<MonitorViewProps> = ({
  config,
  status,
  sample,
  history,
  activeLogSummary,
  lastCompletedLogId,
  targetGear,
  durationSec,
  coolingGear,
  effectiveRunSec,
  elapsedSec,
  overTempAccumSec,
  recoveryAccumSec,
  runMode,
  manualThrottleEnabled,
  manualThrottlePct,
  dataSource,
  ecuSerial,
  sensorSerial,
  simSpeed,
  faults,
  onTargetGearChange,
  onDurationSecChange,
  onCoolingGearChange,
  onManualThrottleEnabledChange,
  onManualThrottlePctChange,
  onStartConditionRun,
  onStartManualLogging,
  onStopRun,
  onResetAlarm,
  onDataSourceChange,
  onConnectEcuSerial,
  onDisconnectEcuSerial,
  onConnectSensorSerial,
  onDisconnectSensorSerial,
  onSimSpeedChange,
  onFaultsChange,
  onOpenPlayback,
  onExportCurrentCsv,
}) => {
  const statusMeta = RUN_STATUS_META[status];
  const isRunningOrCooling = status === 'running' || status === 'cooling';
  const remainingSec =
    runMode === 'condition' ? Math.max(0, durationSec - effectiveRunSec) : 0;
  const progressPct =
    runMode === 'condition' && durationSec > 0
      ? Math.min(100, (effectiveRunSec / durationSec) * 100)
      : 0;

  const targetThrottle = getThrottleForGear(config.gearTable, targetGear);
  const coolingThrottle = getThrottleForGear(config.gearTable, coolingGear);

  const toggleIndex = (list: number[], idx: number) =>
    list.includes(idx) ? list.filter((i) => i !== idx) : [...list, idx];

  const hasAnyFaultInjected =
    faults.thermalOverride !== 'none' ||
    faults.disconnectedTorqueChannels.length > 0 ||
    faults.overrangeTorqueChannels.length > 0 ||
    faults.disconnectedThrustChannels.length > 0 ||
    faults.overrangeThrustChannels.length > 0 ||
    faults.disconnectedTempIds.length > 0 ||
    faults.invalidTempIds.length > 0;

  return (
    <div className="space-y-4">
      {/* 170℃ Critical Shutdown Warning Banner */}
      {status === 'alarm' && (
        <div
          role="alert"
          className="bg-rose-950/80 border border-rose-500/70 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-rose-200">
                紧急超温报警：缸温持续上升 ≥ {config.criticalTempThresholdC}℃，请立即执行台架物理停机
              </div>
              <p className="text-xs text-rose-200/80 mt-0.5">
                上位机已将执行油门强制降至 {coolingGear}档 ({coolingThrottle}%)，但上位机不作为安全级设备，请现场操作员立即检查冷却与油路并人工停机。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onResetAlarm}
            className="px-4 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-rose-300"
          >
            确认停机并复位报警
          </button>
        </div>
      )}

      {/* Top Telemetry Status Ribbon */}
      <section
        aria-label="运行状态与计时总览"
        className="bg-[#11161F] border border-slate-800 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <div className="text-xs text-slate-400">运行状态</div>
            <div
              className={`font-mono text-base font-bold ${statusMeta.toneClass}`}
              data-testid="run-status-label"
            >
              {statusMeta.glyph} {statusMeta.label}
              {status === 'cooling' && (
                <span className="text-xs font-normal text-amber-300 ml-2">
                  （有效计时已暂停）
                </span>
              )}
            </div>
          </div>

          <div className="h-8 w-px bg-slate-800 hidden sm:block" aria-hidden="true" />

          <div>
            <div className="text-xs text-slate-400">当前档位 / 目标档位</div>
            <div className="font-mono text-base font-semibold text-slate-100" data-testid="current-gear-display">
              {manualThrottleEnabled && status !== 'cooling' && status !== 'alarm' ? (
                <span className="text-cyan-300">手动 {manualThrottlePct.toFixed(0)}%</span>
              ) : status === 'standby' ? (
                '--'
              ) : (
                `${sample.currentGear}档`
              )}
              <span className="text-slate-500 mx-1.5">/</span>
              <span className="text-cyan-400">{targetGear}档</span>
              <span className="text-xs text-slate-400 ml-1.5">
                ({targetThrottle}%)
              </span>
            </div>
          </div>

          <div className="h-8 w-px bg-slate-800 hidden sm:block" aria-hidden="true" />

          <div>
            <div className="text-xs text-slate-400">
              {runMode === 'condition' ? '有效运行 / 剩余时间' : '采集已运行时间'}
            </div>
            <div className="font-mono text-base font-semibold text-slate-100" data-testid="run-timer-display">
              <span>{formatDurationSec(effectiveRunSec, true)}</span>
              {runMode === 'condition' && (
                <>
                  <span className="text-slate-500 mx-1.5">/</span>
                  <span className={status === 'cooling' ? 'text-amber-400' : 'text-cyan-400'}>
                    余 {formatDurationSec(remainingSec, true)}
                  </span>
                </>
              )}
              <span className="text-xs text-slate-400 ml-2">
                总耗时 {formatDurationSec(elapsedSec)}
              </span>
            </div>
          </div>

          {/* Protection hold countdown indicators */}
          {overTempAccumSec > 0 && status === 'running' && (
            <div className="text-xs font-mono text-amber-300 border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 rounded">
              ▲ 超温判据计时：{overTempAccumSec.toFixed(1)}s / {config.overTempHoldSec}s
            </div>
          )}
          {status === 'cooling' && (
            <div className="text-xs font-mono text-cyan-300 border border-cyan-500/40 bg-cyan-950/40 px-2.5 py-1 rounded">
              ● 降温恢复稳定计时：{recoveryAccumSec.toFixed(1)}s / {config.recoveryHoldSec}s（需全点 &lt;{config.recoveryTempThresholdC}℃）
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="text-slate-400 font-mono">
            日志目录：{config.logDirectory}/
            <span className="text-slate-200">
              {activeLogSummary ? activeLogSummary.filename : '未创建（启动后自动生成）'}
            </span>
          </div>

          {activeLogSummary && (
            <button
              type="button"
              onClick={onExportCurrentCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              导出 CSV
            </button>
          )}

          {(status === 'completed' || lastCompletedLogId) && (
            <button
              type="button"
              onClick={() => onOpenPlayback(lastCompletedLogId ?? undefined)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-semibold rounded transition-colors whitespace-nowrap shrink-0"
            >
              查看回放曲线
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </section>

      {/* Condition Progress Bar */}
      {runMode === 'condition' && (isRunningOrCooling || status === 'completed') && (
        <div className="w-full h-1.5 bg-slate-800/90 rounded overflow-hidden">
          <div
            className={`h-full transition-all duration-200 ${
              status === 'cooling'
                ? 'bg-amber-500'
                : status === 'completed'
                  ? 'bg-cyan-400'
                  : 'bg-emerald-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      {/* Main Asymmetric Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-[336px_minmax(0,1fr)] gap-4 items-start">
        {/* LEFT CONTROL & PARAMETER COLUMN */}
        <aside className="space-y-4">
          {/* Condition Control Panel */}
          <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-100">工况运行与超温保护</h2>
              <span className="text-xs font-mono text-slate-400">自动控制</span>
            </div>

            {/* Target Gear */}
            <div className="space-y-1.5">
              <label
                htmlFor="target-gear-select"
                className="flex items-center justify-between text-xs text-slate-300"
              >
                <span>目标油门档位</span>
                <span className="font-mono text-cyan-400">{targetThrottle}% 开度</span>
              </label>
              <select
                id="target-gear-select"
                value={targetGear}
                onChange={(e) => onTargetGearChange(Number(e.target.value))}
                disabled={isRunningOrCooling}
                className="w-full bg-[#090C11] border border-slate-700 rounded px-3 py-2 text-sm font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
              >
                {config.gearTable.map((g) => (
                  <option key={g.gear} value={g.gear}>
                    {g.label} — {g.throttlePct}%
                  </option>
                ))}
              </select>
            </div>

            {/* Target Duration */}
            <div className="space-y-1.5">
              <label
                htmlFor="duration-sec-input"
                className="flex items-center justify-between text-xs text-slate-300"
              >
                <span>设定有效运行时长（秒）</span>
                <span className="font-mono text-slate-400">
                  {formatDurationSec(durationSec)}
                </span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="duration-sec-input"
                  type="number"
                  min={5}
                  max={7200}
                  step={5}
                  value={durationSec}
                  onChange={(e) => onDurationSecChange(Math.max(5, Number(e.target.value) || 5))}
                  disabled={isRunningOrCooling}
                  className="w-full bg-[#090C11] border border-slate-700 rounded px-3 py-2 text-sm font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
                />
                <div className="flex items-center gap-1 shrink-0">
                  {[15, 60, 300].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      disabled={isRunningOrCooling}
                      onClick={() => onDurationSecChange(sec)}
                      className={`px-2 py-2 text-xs font-mono rounded border transition-colors whitespace-nowrap ${
                        durationSec === sec
                          ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-300'
                          : 'bg-[#090C11] border-slate-700 text-slate-400 hover:text-slate-200'
                      } disabled:opacity-50`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Cooling Gear */}
            <div className="space-y-1.5">
              <label
                htmlFor="cooling-gear-select"
                className="flex items-center justify-between text-xs text-slate-300"
              >
                <span>超温降温档位（默认最低档）</span>
                <span className="font-mono text-amber-400">{coolingThrottle}% 开度</span>
              </label>
              <select
                id="cooling-gear-select"
                value={coolingGear}
                onChange={(e) => onCoolingGearChange(Number(e.target.value))}
                disabled={isRunningOrCooling}
                className="w-full bg-[#090C11] border border-slate-700 rounded px-3 py-2 text-sm font-mono text-slate-100 focus:border-amber-500 focus:outline-none disabled:opacity-50"
              >
                {config.gearTable.map((g) => (
                  <option key={g.gear} value={g.gear}>
                    {g.label} — {g.throttlePct}%
                  </option>
                ))}
              </select>
            </div>

            {/* Thermal Protection Rules Summary */}
            <div className="bg-[#090C11] border border-slate-800 rounded p-3 space-y-1 text-xs text-slate-400">
              <div className="flex justify-between">
                <span>超温降档判据</span>
                <span className="font-mono text-amber-300">
                  ≥ {config.overTempThresholdC}℃ 持续 {config.overTempHoldSec}s
                </span>
              </div>
              <div className="flex justify-between">
                <span>恢复原档判据</span>
                <span className="font-mono text-emerald-300">
                  &lt; {config.recoveryTempThresholdC}℃ 稳定 {config.recoveryHoldSec}s
                </span>
              </div>
              <div className="flex justify-between">
                <span>停机报警阈值</span>
                <span className="font-mono text-rose-400">
                  ≥ {config.criticalTempThresholdC}℃（人工停机）
                </span>
              </div>
              <div className="flex justify-between">
                <span>温度异常策略</span>
                <span className="text-slate-300">断线 / 无效值按超温处理</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-1">
              {!isRunningOrCooling ? (
                <>
                  <button
                    type="button"
                    onClick={onStartConditionRun}
                    disabled={status === 'alarm'}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-semibold text-sm rounded transition-colors whitespace-nowrap"
                  >
                    <Play className="w-4 h-4" aria-hidden="true" />
                    开始工况运行
                  </button>
                  <button
                    type="button"
                    onClick={onStartManualLogging}
                    disabled={status === 'alarm'}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-medium text-xs rounded transition-colors whitespace-nowrap"
                  >
                    仅多通道采集并记录日志
                  </button>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onStopRun(false)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-xs rounded transition-colors whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" aria-hidden="true" />
                    结束并保存
                  </button>
                  <button
                    type="button"
                    onClick={() => onStopRun(true)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs rounded transition-colors whitespace-nowrap"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    紧急停机
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Operator Manual Throttle Control Panel */}
          <section
            aria-label="手动油门控制"
            data-testid="manual-throttle-panel"
            className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-1.5">
                <Gauge className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-100">手动油门控制</h2>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={manualThrottleEnabled}
                disabled={status === 'alarm' || status === 'cooling'}
                onClick={() => onManualThrottleEnabledChange(!manualThrottleEnabled)}
                className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors whitespace-nowrap disabled:opacity-40 ${
                  manualThrottleEnabled
                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                    : 'bg-[#090C11] border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                {manualThrottleEnabled ? '● 手动接管中' : '○ 启用手动控制'}
              </button>
            </div>

            {status === 'cooling' || status === 'alarm' ? (
              <div className="bg-amber-950/40 border border-amber-500/40 rounded px-3 py-2 text-xs text-amber-200">
                {status === 'alarm'
                  ? '紧急报警锁定中：油门已强制切断至 0%，请先复位报警。'
                  : `超温保护生效中：油门已由系统强制降至 ${coolingGear}档 (${coolingThrottle}%)，降温恢复前暂停手动接管。`}
              </div>
            ) : null}

            {/* Target Throttle Value & Direct Input */}
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-xs text-slate-400">手动指令油门</div>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span
                    className={`font-mono text-2xl font-bold ${
                      manualThrottleEnabled ? 'text-cyan-400' : 'text-slate-400'
                    }`}
                    data-testid="manual-throttle-readout"
                  >
                    {manualThrottlePct.toFixed(0)}
                  </span>
                  <span className="font-mono text-xs text-slate-400">%</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor="manual-throttle-number" className="sr-only">
                  输入手动油门百分比
                </label>
                <input
                  id="manual-throttle-number"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={manualThrottlePct}
                  disabled={status === 'alarm' || status === 'cooling'}
                  onChange={(e) => {
                    const next = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    if (!manualThrottleEnabled) {
                      onManualThrottleEnabledChange(true, next);
                    } else {
                      onManualThrottlePctChange(next);
                    }
                  }}
                  className="w-16 bg-[#090C11] border border-slate-700 rounded px-2 py-1 text-right text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-40"
                />
                <span className="font-mono text-xs text-slate-500">%</span>
              </div>
            </div>

            {/* Precision Slider */}
            <div className="space-y-1">
              <label htmlFor="manual-throttle-slider" className="sr-only">
                手动油门开度滑块
              </label>
              <input
                id="manual-throttle-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={manualThrottlePct}
                disabled={status === 'alarm' || status === 'cooling'}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!manualThrottleEnabled) {
                    onManualThrottleEnabledChange(true, next);
                  } else {
                    onManualThrottlePctChange(next);
                  }
                }}
                className="w-full bench-slider disabled:opacity-40"
              />
              <div className="flex justify-between font-mono text-[10px] text-slate-500">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100%</span>
              </div>
            </div>

            {/* Fine Steppers */}
            <div className="grid grid-cols-4 gap-1.5">
              {[-5, -1, 1, 5].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  disabled={status === 'alarm' || status === 'cooling'}
                  onClick={() => {
                    const next = Math.max(0, Math.min(100, manualThrottlePct + delta));
                    if (!manualThrottleEnabled) {
                      onManualThrottleEnabledChange(true, next);
                    } else {
                      onManualThrottlePctChange(next);
                    }
                  }}
                  className="py-1.5 text-xs font-mono bg-[#090C11] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded transition-colors disabled:opacity-40"
                >
                  {delta > 0 ? `+${delta}%` : `${delta}%`}
                </button>
              ))}
            </div>

            {/* Quick Throttle Presets */}
            <div className="grid grid-cols-5 gap-1">
              {[
                { label: '归零', pct: 0 },
                { label: '怠速', pct: getThrottleForGear(config.gearTable, 1) },
                { label: '50%', pct: 50 },
                { label: '80%', pct: 80 },
                { label: '满油', pct: 100 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={status === 'alarm' || status === 'cooling'}
                  onClick={() => {
                    if (preset.pct === 0 && !isRunningOrCooling) {
                      onManualThrottlePctChange(0);
                    } else if (!manualThrottleEnabled) {
                      onManualThrottleEnabledChange(true, preset.pct);
                    } else {
                      onManualThrottlePctChange(preset.pct);
                    }
                  }}
                  className={`py-1.5 px-1 text-[11px] rounded border transition-colors whitespace-nowrap disabled:opacity-40 ${
                    manualThrottleEnabled && manualThrottlePct === preset.pct
                      ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200 font-medium'
                      : 'bg-[#090C11] border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </section>

        </aside>

        {/* MAIN TELEMETRY STAGE */}
        <div className="space-y-4 min-w-0">
          {/* Top Instrument Row: RPM Gauge + 4 Primary KPIs + Live Sparkline */}
          <div className="grid grid-cols-1 xl:grid-cols-[310px_minmax(0,1fr)] gap-4 items-stretch">
            <section className="bg-[#11161F] border border-slate-800 rounded-md p-4">
              <div className="flex items-center justify-between mb-1">
                <h2 className="text-xs font-semibold text-slate-300">发动机转速表</h2>
                <span className="font-mono text-xs text-slate-400">ECU · {sample.ecu.protocol}</span>
              </div>
              <RpmGauge
                rpm={sample.ecu.rpm}
                throttlePct={sample.ecu.throttlePct}
                status={status}
              />
            </section>

            <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 flex flex-col justify-between gap-4">
              {/* 4 Primary Derived & Aggregate Bench Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#090C11] border border-slate-800 rounded p-3">
                  <div className="text-xs text-slate-400">合成扭矩</div>
                  <div className="mt-1 flex items-baseline">
                    <span className="font-mono text-2xl font-bold text-slate-100" data-testid="kpi-torque">
                      {sample.activeTorqueNm !== null ? sample.activeTorqueNm.toFixed(1) : '--'}
                    </span>
                    <span className="font-mono text-xs text-slate-400 ml-1">N·m</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-1">
                    量程 0–500 N·m
                  </div>
                </div>

                <div className="bg-[#090C11] border border-slate-800 rounded p-3">
                  <div className="text-xs text-slate-400">实时轴功率</div>
                  <div className="mt-1 flex items-baseline">
                    <span className="font-mono text-2xl font-bold text-cyan-400" data-testid="kpi-power">
                      {sample.shaftPowerKw !== null ? sample.shaftPowerKw.toFixed(2) : '--'}
                    </span>
                    <span className="font-mono text-xs text-slate-400 ml-1">kW</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-1">
                    T × n ÷ 9550
                  </div>
                </div>

                <div className="bg-[#090C11] border border-slate-800 rounded p-3">
                  <div className="text-xs text-slate-400">合成推力</div>
                  <div className="mt-1 flex items-baseline">
                    <span className="font-mono text-2xl font-bold text-slate-100" data-testid="kpi-thrust">
                      {sample.activeThrustKgf !== null ? sample.activeThrustKgf.toFixed(1) : '--'}
                    </span>
                    <span className="font-mono text-xs text-slate-400 ml-1">kgf</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-1">
                    量程 0–250 kgf
                  </div>
                </div>

                <div className="bg-[#090C11] border border-slate-800 rounded p-3">
                  <div className="text-xs text-slate-400">最高启用缸温</div>
                  <div className="mt-1 flex items-baseline">
                    <span
                      className={`font-mono text-2xl font-bold ${
                        (sample.maxEnabledTempC ?? 0) >= config.criticalTempThresholdC
                          ? 'text-rose-400'
                          : (sample.maxEnabledTempC ?? 0) >= config.overTempThresholdC
                            ? 'text-amber-400'
                            : 'text-slate-100'
                      }`}
                      data-testid="kpi-peak-temp"
                    >
                      {sample.maxEnabledTempC !== null ? sample.maxEnabledTempC.toFixed(1) : '--'}
                    </span>
                    <span className="font-mono text-xs text-slate-400 ml-1">℃</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-1">
                    保护 {config.overTempThresholdC}℃ / 停机 {config.criticalTempThresholdC}℃
                  </div>
                </div>
              </div>

              <LiveMiniSparkline history={history} />
            </section>
          </div>

          {/* Multi-Channel RS485 Torque & Thrust Sensors */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* SBT851 Torque Channels */}
            <section
              aria-label="多通道扭矩采集"
              className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h2 className="text-sm font-semibold text-slate-100">
                  多通道扭矩采集（{sample.torqueChannels.length} 路）
                </h2>
                <span className="text-xs font-mono text-slate-400">
                  SBT851 · 0–500 N·m · RS485 {config.rs485Port}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="torque-channels-grid">
                {sample.torqueChannels.map((ch) => {
                  const pct =
                    ch.value !== null
                      ? Math.max(0, Math.min(100, (ch.value / ch.maxRange) * 100))
                      : 0;
                  const isFault = ch.health !== 'ok';
                  return (
                    <div
                      key={ch.id}
                      data-testid={`channel-${ch.id}`}
                      className={`bg-[#090C11] border rounded p-3 space-y-2 ${
                        ch.health === 'disconnected'
                          ? 'border-rose-500/70'
                          : ch.health === 'overrange'
                            ? 'border-amber-500/70'
                            : 'border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-200 truncate">{ch.name}</span>
                        <span className="font-mono text-slate-500 shrink-0">{ch.rs485Address}</span>
                      </div>

                      <div className="flex items-baseline justify-between">
                        <div className="flex items-baseline">
                          <span
                            className={`font-mono text-2xl font-bold ${
                              ch.health === 'disconnected'
                                ? 'text-rose-400'
                                : ch.health === 'overrange'
                                  ? 'text-amber-400'
                                  : 'text-slate-100'
                            }`}
                          >
                            {ch.health === 'disconnected'
                              ? '---.-'
                              : ch.value !== null
                                ? ch.value.toFixed(2)
                                : '---.-'}
                          </span>
                          <span className="font-mono text-xs text-slate-400 ml-1">{ch.unit}</span>
                        </div>

                        <span
                          className={`font-mono text-xs font-semibold ${
                            ch.health === 'disconnected'
                              ? 'text-rose-400'
                              : ch.health === 'overrange'
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          {ch.health === 'disconnected'
                            ? '✖ 断线'
                            : ch.health === 'overrange'
                              ? '▲ 超量程'
                              : '● 正常'}
                        </span>
                      </div>

                      <div className="w-full h-1.5 bg-slate-800 rounded overflow-hidden">
                        <div
                          className={`h-full ${
                            isFault ? 'bg-rose-500' : 'bg-cyan-500'
                          }`}
                          style={{ width: ch.health === 'disconnected' ? '0%' : `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SBT-620 Thrust Channels */}
            <section
              aria-label="多通道推力采集"
              className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h2 className="text-sm font-semibold text-slate-100">
                  多通道推力采集（{sample.thrustChannels.length} 路）
                </h2>
                <span className="text-xs font-mono text-slate-400">
                  SBT-620 · 0–250 kgf · RS485 {config.rs485Port}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="thrust-channels-grid">
                {sample.thrustChannels.map((ch) => {
                  const pct =
                    ch.value !== null
                      ? Math.max(0, Math.min(100, (ch.value / ch.maxRange) * 100))
                      : 0;
                  const isFault = ch.health !== 'ok';
                  return (
                    <div
                      key={ch.id}
                      data-testid={`channel-${ch.id}`}
                      className={`bg-[#090C11] border rounded p-3 space-y-2 ${
                        ch.health === 'disconnected'
                          ? 'border-rose-500/70'
                          : ch.health === 'overrange'
                            ? 'border-amber-500/70'
                            : 'border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-200 truncate">{ch.name}</span>
                        <span className="font-mono text-slate-500 shrink-0">{ch.rs485Address}</span>
                      </div>

                      <div className="flex items-baseline justify-between">
                        <div className="flex items-baseline">
                          <span
                            className={`font-mono text-2xl font-bold ${
                              ch.health === 'disconnected'
                                ? 'text-rose-400'
                                : ch.health === 'overrange'
                                  ? 'text-amber-400'
                                  : 'text-slate-100'
                            }`}
                          >
                            {ch.health === 'disconnected'
                              ? '---.-'
                              : ch.value !== null
                                ? ch.value.toFixed(2)
                                : '---.-'}
                          </span>
                          <span className="font-mono text-xs text-slate-400 ml-1">{ch.unit}</span>
                        </div>

                        <span
                          className={`font-mono text-xs font-semibold ${
                            ch.health === 'disconnected'
                              ? 'text-rose-400'
                              : ch.health === 'overrange'
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          {ch.health === 'disconnected'
                            ? '✖ 断线'
                            : ch.health === 'overrange'
                              ? '▲ 超量程'
                              : '● 正常'}
                        </span>
                      </div>

                      <div className="w-full h-1.5 bg-slate-800 rounded overflow-hidden">
                        <div
                          className={`h-full ${
                            isFault ? 'bg-amber-500' : 'bg-sky-400'
                          }`}
                          style={{ width: ch.health === 'disconnected' ? '0%' : `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* ECU Telemetry Panel (Directly aligned with Horizon Aero Engine Control Station fields) */}
          <section
            aria-label="ECU 实时参数与缸温监测"
            className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <Thermometer className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-100">
                  ECU 参数与温度测点监测
                </h2>
              </div>
              <div className="text-xs font-mono text-slate-400">
                ECU 串口：{config.ecuPort} · {sample.ecu.protocol} · 校验错误：{sample.ecu.checksumErrors} · 100V发电使能：
                <span className={sample.ecu.gen100VEnabled ? 'text-emerald-400' : 'text-slate-500'}>
                  {sample.ecu.gen100VEnabled ? '已使能' : '未使能'}
                </span>
              </div>
            </div>

            {/* 4 Cylinder Temp Points */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {sample.ecu.temps.map((tp) => {
                const isAnomaly = tp.health !== 'ok';
                const val = tp.value ?? 0;
                const isCrit = !isAnomaly && val >= config.criticalTempThresholdC;
                const isOver = !isAnomaly && val >= config.overTempThresholdC;
                const pct = isAnomaly ? 100 : Math.max(0, Math.min(100, (val / 200) * 100));

                return (
                  <div
                    key={tp.id}
                    data-testid={`temp-point-${tp.id}`}
                    className={`bg-[#090C11] border rounded p-3 space-y-2 ${
                      isAnomaly || isCrit
                        ? 'border-rose-500/70'
                        : isOver
                          ? 'border-amber-500/70'
                          : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">{tp.name}</span>
                      <span className={tp.protectionEnabled ? 'text-cyan-400' : 'text-slate-500'}>
                        {tp.protectionEnabled ? '超温判据' : '仅监测'}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between">
                      <div className="flex items-baseline">
                        <span
                          className={`font-mono text-2xl font-bold ${
                            isAnomaly || isCrit
                              ? 'text-rose-400'
                              : isOver
                                ? 'text-amber-400'
                                : 'text-slate-100'
                          }`}
                        >
                          {tp.health === 'disconnected'
                            ? '---.-'
                            : tp.value !== null
                              ? tp.value.toFixed(1)
                              : 'ERR'}
                        </span>
                        <span className="font-mono text-xs text-slate-400 ml-1">℃</span>
                      </div>

                      <span
                        className={`font-mono text-xs font-semibold ${
                          isAnomaly || isCrit
                            ? 'text-rose-400'
                            : isOver
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {tp.health === 'disconnected'
                          ? '✖ 断线'
                          : tp.health === 'invalid'
                            ? '✖ 无效值'
                            : isCrit
                              ? '✖ ≥170℃'
                              : isOver
                                ? '▲ 超温'
                                : '● 正常'}
                      </span>
                    </div>

                    <div className="relative w-full h-1.5 bg-slate-800 rounded overflow-hidden">
                      {/* 120C & 160C tick marks */}
                      <div
                        className="absolute top-0 bottom-0 w-px bg-emerald-400/70 z-10"
                        style={{ left: '60%' }}
                        title="120℃ 恢复阈值"
                      />
                      <div
                        className="absolute top-0 bottom-0 w-px bg-rose-400/90 z-10"
                        style={{ left: '80%' }}
                        title="160℃ 超温阈值"
                      />
                      <div
                        className={`h-full ${
                          isAnomaly || isCrit
                            ? 'bg-rose-500'
                            : isOver
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{tp.location}</div>
                  </div>
                );
              })}
            </div>

            {/* Auxiliary ECU Parameters Grid (Matching screenshot fields) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-5 gap-2.5 pt-1">
              {[
                { label: '油压', value: sample.ecu.oilPressureKpa.toFixed(1), unit: 'kPa' },
                { label: '油耗量', value: sample.ecu.fuelFlowLph.toFixed(2), unit: 'L/h' },
                { label: '气温', value: sample.ecu.ambientTempC.toFixed(1), unit: '℃' },
                { label: '气压', value: sample.ecu.barometricHpa.toFixed(1), unit: 'hPa' },
                { label: '加热器', value: sample.ecu.heaterTempC.toFixed(1), unit: '℃' },
                { label: '电源电压', value: sample.ecu.supplyVoltageV.toFixed(1), unit: 'V' },
                { label: '28V 电压', value: sample.ecu.v28VoltageV.toFixed(1), unit: 'V' },
                { label: '28V 电流', value: sample.ecu.v28CurrentA.toFixed(1), unit: 'A' },
                { label: '100V 电压', value: sample.ecu.v100VoltageV.toFixed(1), unit: 'V' },
                { label: '100V 电流', value: sample.ecu.v100CurrentA.toFixed(1), unit: 'A' },
              ].map((item) => (
                <div
                  key={item.label}
                  className="bg-[#090C11] border border-slate-800/80 rounded px-3 py-2 flex items-baseline justify-between gap-2"
                >
                  <span className="text-xs text-slate-400 whitespace-nowrap">{item.label}</span>
                  <div className="font-mono text-sm font-semibold text-slate-200 whitespace-nowrap">
                    {item.value}
                    <span className="text-[11px] font-normal text-slate-500 ml-1">
                      {item.unit}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Compact Horizontal Hardware Interface & Acceptance Test Simulator Strip */}
          <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-slate-100">采集源与验收模拟注入</h2>
                <span className="text-xs font-mono text-slate-400">{config.sampleRateHz} Hz</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Source Switcher */}
                <div className="inline-grid grid-cols-2 gap-1 p-0.5 bg-[#090C11] border border-slate-800 rounded">
                  <button
                    type="button"
                    onClick={() => onDataSourceChange('simulator')}
                    className={`inline-flex items-center justify-center gap-1.5 py-1 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      dataSource === 'simulator'
                        ? 'bg-slate-800 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                    台架仿真联调
                  </button>
                  <button
                    type="button"
                    onClick={() => onDataSourceChange('serial')}
                    className={`inline-flex items-center justify-center gap-1.5 py-1 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      dataSource === 'serial'
                        ? 'bg-slate-800 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Usb className="w-3.5 h-3.5" aria-hidden="true" />
                    真实 RS485/ECU
                  </button>
                </div>

                {dataSource === 'simulator' && (
                  <div className="flex items-center gap-1 text-xs">
                    <span className="text-slate-400 mr-1">倍率</span>
                    {[1, 2, 5].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => onSimSpeedChange(spd)}
                        className={`px-2 py-1 font-mono rounded border transition-colors ${
                          simSpeed === spd
                            ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-300'
                            : 'bg-[#090C11] border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                )}

                {dataSource === 'simulator' && hasAnyFaultInjected && (
                  <button
                    type="button"
                    onClick={() =>
                      onFaultsChange(() => ({
                        thermalOverride: 'none',
                        disconnectedTorqueChannels: [],
                        overrangeTorqueChannels: [],
                        disconnectedThrustChannels: [],
                        overrangeThrustChannels: [],
                        disconnectedTempIds: [],
                        invalidTempIds: [],
                      }))
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-1 px-2.5 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    清除模拟故障
                  </button>
                )}
              </div>
            </div>

            {dataSource === 'serial' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs" data-testid="dual-serial-panel">
                {/* Port 1: ECU Dedicated Serial Port */}
                <div className="bg-[#090C11] border border-slate-800 rounded p-3 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-cyan-300">串口 1 · ECU 专用</span>
                      <span
                        className={`font-mono ${
                          ecuSerial.connected ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {ecuSerial.connected ? '● 已连接' : '○ 未连接'}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-300">
                      {config.ecuPort} · {config.ecuBaud ?? 115200} bps · {config.ecuProtocol}
                    </div>
                    <div className="text-[11px] text-slate-400 leading-relaxed">
                      {ecuSerial.statusText}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={ecuSerial.connected ? onDisconnectEcuSerial : onConnectEcuSerial}
                    className={`w-full py-1.5 px-3 rounded text-xs font-medium transition-colors ${
                      ecuSerial.connected
                        ? 'bg-slate-800 hover:bg-slate-700 text-rose-300'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                    }`}
                  >
                    {ecuSerial.connected ? '断开 ECU 串口' : '连接 ECU 串口'}
                  </button>
                </div>

                {/* Port 2: Torque & Thrust Shared RS485 Serial Port */}
                <div className="bg-[#090C11] border border-slate-800 rounded p-3 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sky-300">串口 2 · 扭矩/推力 RS485</span>
                      <span
                        className={`font-mono ${
                          sensorSerial.connected ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {sensorSerial.connected ? '● 已连接' : '○ 未连接'}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-300">
                      {config.rs485Port} · {config.rs485Baud} bps · SBT-908D 总线
                    </div>
                    <div className="text-[11px] text-slate-400 leading-relaxed">
                      {sensorSerial.statusText}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={
                      sensorSerial.connected ? onDisconnectSensorSerial : onConnectSensorSerial
                    }
                    className={`w-full py-1.5 px-3 rounded text-xs font-medium transition-colors ${
                      sensorSerial.connected
                        ? 'bg-slate-800 hover:bg-slate-700 text-rose-300'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                    }`}
                  >
                    {sensorSerial.connected ? '断开扭矩/推力串口' : '连接扭矩/推力串口'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
                {/* Thermal Override Injection */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-slate-300">
                    <Flame className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                    <span>超温保护验收模拟</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onFaultsChange((prev) => ({
                          ...prev,
                          thermalOverride: prev.thermalOverride === 'heat_160' ? 'none' : 'heat_160',
                        }))
                      }
                      className={`px-2.5 py-2 text-xs rounded border text-center transition-colors whitespace-nowrap ${
                        faults.thermalOverride === 'heat_160'
                          ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-semibold'
                          : 'bg-[#090C11] border-slate-700 text-slate-300 hover:border-amber-500/50'
                      }`}
                    >
                      模拟升温 ≥160℃
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onFaultsChange((prev) => ({
                          ...prev,
                          thermalOverride: prev.thermalOverride === 'cool_down' ? 'none' : 'cool_down',
                        }))
                      }
                      className={`px-2.5 py-2 text-xs rounded border text-center transition-colors whitespace-nowrap ${
                        faults.thermalOverride === 'cool_down'
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-200 font-semibold'
                          : 'bg-[#090C11] border-slate-700 text-slate-300 hover:border-emerald-500/50'
                      }`}
                    >
                      模拟降温 &lt;120℃
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onFaultsChange((prev) => ({
                          ...prev,
                          thermalOverride: prev.thermalOverride === 'heat_170' ? 'none' : 'heat_170',
                        }))
                      }
                      className={`px-2.5 py-2 text-xs rounded border text-center transition-colors whitespace-nowrap ${
                        faults.thermalOverride === 'heat_170'
                          ? 'bg-rose-500/20 border-rose-500 text-rose-200 font-semibold'
                          : 'bg-[#090C11] border-slate-700 text-slate-300 hover:border-rose-500/50'
                      }`}
                    >
                      模拟升温 ≥170℃
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onFaultsChange((prev) => ({
                          ...prev,
                          disconnectedTempIds: toggleIndex(prev.disconnectedTempIds, 1),
                        }))
                      }
                      className={`px-2.5 py-2 text-xs rounded border text-center transition-colors whitespace-nowrap ${
                        faults.disconnectedTempIds.includes(1)
                          ? 'bg-rose-500/20 border-rose-500 text-rose-200 font-semibold'
                          : 'bg-[#090C11] border-slate-700 text-slate-300 hover:border-rose-500/50'
                      }`}
                    >
                      注入缸温1断线
                    </button>
                  </div>
                </div>

                {/* Sensor Fault Isolation Injection */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-slate-300">
                    <Wrench className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                    <span>传感器故障隔离测试</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onFaultsChange((prev) => ({
                          ...prev,
                          disconnectedTorqueChannels: toggleIndex(prev.disconnectedTorqueChannels, 1),
                        }))
                      }
                      className={`px-2.5 py-2 text-xs rounded border text-center transition-colors whitespace-nowrap ${
                        faults.disconnectedTorqueChannels.includes(1)
                          ? 'bg-rose-500/20 border-rose-500 text-rose-200 font-semibold'
                          : 'bg-[#090C11] border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      扭矩 CH1 断线
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onFaultsChange((prev) => ({
                          ...prev,
                          overrangeThrustChannels: toggleIndex(prev.overrangeThrustChannels, 1),
                        }))
                      }
                      className={`px-2.5 py-2 text-xs rounded border text-center transition-colors whitespace-nowrap ${
                        faults.overrangeThrustChannels.includes(1)
                          ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-semibold'
                          : 'bg-[#090C11] border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      推力 CH1 超量程
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
