import React, { useEffect, useState } from 'react';
import { Check, RotateCcw, Save } from 'lucide-react';
import type { BenchConfig } from '../types/bench';
import { DEFAULT_BENCH_CONFIG, validateDualSerialPorts } from '../engine/calculations';

interface ConfigViewProps {
  config: BenchConfig;
  isRunning: boolean;
  onSaveConfig: (next: BenchConfig) => Promise<void>;
}

export const ConfigView: React.FC<ConfigViewProps> = ({
  config,
  isRunning,
  onSaveConfig,
}) => {
  const [draft, setDraft] = useState<BenchConfig>(config);
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const portValidation = validateDualSerialPorts(draft.ecuPort, draft.rs485Port);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateDualSerialPorts(draft.ecuPort, draft.rs485Port);
    if (!check.valid) {
      setSaveError(check.error ?? '串口配置无效');
      return;
    }
    setSaveError(null);
    setSaving(true);
    try {
      await onSaveConfig(draft);
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2500);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存台架配置失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="bg-[#11161F] border border-slate-800 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">台架采集通道、测点与档位表配置</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            支持按现场台架灵活配置扭矩/推力通道数量、ECU 超温判据测点、1–10 档油门映射与默认降温档位，保存后写入 {draft.logDirectory}/bench_config.json。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isRunning}
            onClick={() => setDraft(DEFAULT_BENCH_CONFIG)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            恢复默认配置
          </button>
          <button
            type="submit"
            disabled={saving || isRunning}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {savedFeedback ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                配置已保存
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                {saving ? '保存中...' : '保存台架配置'}
              </>
            )}
          </button>
        </div>
      </div>

      {isRunning && (
        <div className="bg-amber-950/50 border border-amber-500/40 rounded-md px-4 py-2.5 text-xs text-amber-200">
          当前台架正在运行中，请先停止运行后再修改并保存台架配置。
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 1. Multi-channel Torque & Thrust Configuration */}
        <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-4">
          <div className="border-b border-slate-800 pb-2">
            <h3 className="text-sm font-semibold text-slate-100">
              1. 扭矩 / 推力传感器通道配置（SBT-908D RS485）
            </h3>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="cfg-torque-count" className="block text-xs text-slate-300">
                扭矩通道数量（SBT851 · 0–500 N·m）
              </label>
              <select
                id="cfg-torque-count"
                value={draft.torqueChannelCount}
                onChange={(e) =>
                  setDraft({ ...draft, torqueChannelCount: Number(e.target.value) })
                }
                disabled={isRunning}
                className="w-full bg-[#090C11] border border-slate-700 rounded px-3 py-2 text-sm font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} 路扭矩通道
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cfg-thrust-count" className="block text-xs text-slate-300">
                推力通道数量（SBT-620 · 0–250 kgf）
              </label>
              <select
                id="cfg-thrust-count"
                value={draft.thrustChannelCount}
                onChange={(e) =>
                  setDraft({ ...draft, thrustChannelCount: Number(e.target.value) })
                }
                disabled={isRunning}
                className="w-full bg-[#090C11] border border-slate-700 rounded px-3 py-2 text-sm font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} 路推力通道
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Channel Names */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              <div className="text-xs text-slate-400">扭矩通道名称</div>
              {Array.from({ length: draft.torqueChannelCount }, (_, i) => (
                <input
                  key={`t-name-${i}`}
                  aria-label={`扭矩通道 ${i + 1} 名称`}
                  type="text"
                  value={draft.torqueChannelNames[i] ?? `扭矩 CH${i + 1}`}
                  disabled={isRunning}
                  onChange={(e) => {
                    const next = [...draft.torqueChannelNames];
                    next[i] = e.target.value;
                    setDraft({ ...draft, torqueChannelNames: next });
                  }}
                  className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-xs text-slate-400">推力通道名称</div>
              {Array.from({ length: draft.thrustChannelCount }, (_, i) => (
                <input
                  key={`f-name-${i}`}
                  aria-label={`推力通道 ${i + 1} 名称`}
                  type="text"
                  value={draft.thrustChannelNames[i] ?? `推力 CH${i + 1}`}
                  disabled={isRunning}
                  onChange={(e) => {
                    const next = [...draft.thrustChannelNames];
                    next[i] = e.target.value;
                    setDraft({ ...draft, thrustChannelNames: next });
                  }}
                  className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              ))}
            </div>
          </div>

          {/* Dual Independent Serial Port Communication & Sample Rate */}
          <div className="space-y-3 pt-2 border-t border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-200">
                双串口独立分配（ECU 独占 1 路 · 扭矩/推力共用 1 路 RS485）
              </span>
              <span className="text-[11px] font-mono text-slate-500">端口不得冲突</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Serial Port 1: ECU Dedicated */}
              <div className="bg-[#090C11] border border-slate-800 rounded p-3 space-y-2">
                <div className="text-xs font-medium text-cyan-300">串口 1 · ECU 专用串口</div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="cfg-ecu-port" className="block text-[11px] text-slate-400">
                      ECU 串口号
                    </label>
                    <input
                      id="cfg-ecu-port"
                      type="text"
                      value={draft.ecuPort}
                      disabled={isRunning}
                      onChange={(e) => {
                        setSaveError(null);
                        setDraft({ ...draft, ecuPort: e.target.value });
                      }}
                      className="w-full bg-[#11161F] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="cfg-ecu-baud" className="block text-[11px] text-slate-400">
                      波特率 (bps)
                    </label>
                    <select
                      id="cfg-ecu-baud"
                      value={draft.ecuBaud ?? 115200}
                      disabled={isRunning}
                      onChange={(e) => setDraft({ ...draft, ecuBaud: Number(e.target.value) })}
                      className="w-full bg-[#11161F] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                    >
                      {[9600, 19200, 38400, 57600, 115200].map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  协议：{draft.ecuProtocol} · 传输转速、4路缸温、油门与电源参数
                </div>
              </div>

              {/* Serial Port 2: Torque + Thrust Shared RS485 */}
              <div className="bg-[#090C11] border border-slate-800 rounded p-3 space-y-2">
                <div className="text-xs font-medium text-sky-300">
                  串口 2 · 扭矩 / 推力共用 RS485
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="cfg-rs485-port" className="block text-[11px] text-slate-400">
                      传感器串口号
                    </label>
                    <input
                      id="cfg-rs485-port"
                      type="text"
                      value={draft.rs485Port}
                      disabled={isRunning}
                      onChange={(e) => {
                        setSaveError(null);
                        setDraft({ ...draft, rs485Port: e.target.value });
                      }}
                      className="w-full bg-[#11161F] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="cfg-rs485-baud" className="block text-[11px] text-slate-400">
                      波特率 (bps)
                    </label>
                    <select
                      id="cfg-rs485-baud"
                      value={draft.rs485Baud}
                      disabled={isRunning}
                      onChange={(e) => setDraft({ ...draft, rs485Baud: Number(e.target.value) })}
                      className="w-full bg-[#11161F] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                    >
                      {[9600, 19200, 38400, 57600, 115200].map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  SBT-908D 总线 · 共用轮询多路 SBT851 扭矩与 SBT-620 推力
                </div>
              </div>
            </div>

            {(!portValidation.valid || saveError) && (
              <div
                role="alert"
                className="bg-rose-950/60 border border-rose-500/60 rounded px-3 py-2 text-xs text-rose-200"
              >
                {saveError ?? portValidation.error}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="cfg-sample-rate" className="block text-xs text-slate-400">
                日志采样频率（每秒记录次数）
              </label>
              <select
                id="cfg-sample-rate"
                value={draft.sampleRateHz}
                disabled={isRunning}
                onChange={(e) => setDraft({ ...draft, sampleRateHz: Number(e.target.value) })}
                className="w-full sm:w-1/2 bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              >
                {[1, 2, 5, 10].map((hz) => (
                  <option key={hz} value={hz}>
                    {hz} Hz（每秒 {hz} 次）
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* 2. ECU Temp Points & Thermal Protection Strategy */}
        <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-4">
          <div className="border-b border-slate-800 pb-2">
            <h3 className="text-sm font-semibold text-slate-100">
              2. ECU 温度测点与超温保护策略
            </h3>
          </div>

          <div className="space-y-2">
            {draft.tempPoints.map((tp, idx) => (
              <div
                key={tp.id}
                className="bg-[#090C11] border border-slate-800 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                  <span className="font-mono text-xs text-slate-200 w-12 shrink-0">
                    {tp.name}
                  </span>
                  <input
                    aria-label={`${tp.name} 测点位置说明`}
                    type="text"
                    value={tp.location}
                    disabled={isRunning}
                    onChange={(e) => {
                      const next = [...draft.tempPoints];
                      next[idx] = { ...tp, location: e.target.value };
                      setDraft({ ...draft, tempPoints: next });
                    }}
                    className="flex-1 bg-[#11161F] border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={tp.protectionEnabled}
                    disabled={isRunning}
                    onChange={(e) => {
                      const next = [...draft.tempPoints];
                      next[idx] = { ...tp, protectionEnabled: e.target.checked };
                      setDraft({ ...draft, tempPoints: next });
                    }}
                    className="accent-cyan-500 w-4 h-4"
                  />
                  参与超温判据
                </label>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
            <div className="space-y-1">
              <label htmlFor="cfg-default-cool-gear" className="block text-xs text-slate-400">
                默认降温档位
              </label>
              <select
                id="cfg-default-cool-gear"
                value={draft.defaultCoolingGear}
                disabled={isRunning}
                onChange={(e) =>
                  setDraft({ ...draft, defaultCoolingGear: Number(e.target.value) })
                }
                className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              >
                {draft.gearTable.map((g) => (
                  <option key={g.gear} value={g.gear}>
                    {g.gear}档 ({g.throttlePct}%)
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="cfg-over-temp" className="block text-xs text-slate-400">
                超温降档阈值 (℃)
              </label>
              <input
                id="cfg-over-temp"
                type="number"
                min={100}
                max={220}
                value={draft.overTempThresholdC}
                disabled={isRunning}
                onChange={(e) =>
                  setDraft({ ...draft, overTempThresholdC: Number(e.target.value) || 160 })
                }
                className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="cfg-recover-temp" className="block text-xs text-slate-400">
                恢复运行阈值 (℃)
              </label>
              <input
                id="cfg-recover-temp"
                type="number"
                min={60}
                max={155}
                value={draft.recoveryTempThresholdC}
                disabled={isRunning}
                onChange={(e) =>
                  setDraft({ ...draft, recoveryTempThresholdC: Number(e.target.value) || 120 })
                }
                className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="cfg-critical-temp" className="block text-xs text-slate-400">
                停机报警阈值 (℃)
              </label>
              <input
                id="cfg-critical-temp"
                type="number"
                min={150}
                max={250}
                value={draft.criticalTempThresholdC}
                disabled={isRunning}
                onChange={(e) =>
                  setDraft({ ...draft, criticalTempThresholdC: Number(e.target.value) || 170 })
                }
                className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="cfg-over-hold" className="block text-xs text-slate-400">
                超温持续确认 (s)
              </label>
              <input
                id="cfg-over-hold"
                type="number"
                min={1}
                max={10}
                value={draft.overTempHoldSec}
                disabled={isRunning}
                onChange={(e) =>
                  setDraft({ ...draft, overTempHoldSec: Number(e.target.value) || 2 })
                }
                className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="cfg-recover-hold" className="block text-xs text-slate-400">
                降温稳定确认 (s)
              </label>
              <input
                id="cfg-recover-hold"
                type="number"
                min={1}
                max={30}
                value={draft.recoveryHoldSec}
                disabled={isRunning}
                onChange={(e) =>
                  setDraft({ ...draft, recoveryHoldSec: Number(e.target.value) || 5 })
                }
                className="w-full bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>
          </div>
        </section>
      </div>

      {/* 3. 1-10 Throttle Gear Table */}
      <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800 pb-2">
          <h3 className="text-sm font-semibold text-slate-100">
            3. 油门档位映射表（1–10 档）
          </h3>
          <span className="text-xs font-mono text-slate-400">
            每档对应一个油门开度百分比（0–100%）
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {draft.gearTable.map((g, idx) => (
            <div
              key={g.gear}
              className="bg-[#090C11] border border-slate-800 rounded p-3 space-y-2"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-semibold text-slate-200">{g.gear} 档</span>
                {g.gear === draft.defaultCoolingGear && (
                  <span className="text-amber-400 font-mono">降温档</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  aria-label={`${g.gear}档油门开度百分比`}
                  type="number"
                  min={0}
                  max={100}
                  value={g.throttlePct}
                  disabled={isRunning}
                  onChange={(e) => {
                    const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    const next = [...draft.gearTable];
                    next[idx] = { ...g, throttlePct: val };
                    setDraft({ ...draft, gearTable: next });
                  }}
                  className="w-full bg-[#11161F] border border-slate-700 rounded px-2 py-1 text-sm font-mono text-cyan-400 focus:border-cyan-500 focus:outline-none"
                />
                <span className="font-mono text-xs text-slate-400">%</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </form>
  );
};
