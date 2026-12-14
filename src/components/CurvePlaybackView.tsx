import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Image as ImageIcon,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BenchConfig, RunLogRecord, RunLogSummary } from '../types/bench';
import { RUN_STATUS_META } from '../types/bench';
import {
  buildExternalCharacteristicCurve,
  extractProtectionMarkers,
  formatClockTime,
  formatDurationSec,
} from '../engine/calculations';
import { exportExternalCurvePng, exportThermalCurvePng } from '../utils/chartExport';
import { getLogCsvExportUrl } from '../services/benchApi';

interface CurvePlaybackViewProps {
  config: BenchConfig;
  logs: RunLogSummary[];
  selectedLogId: string | null;
  logRecord: RunLogRecord | null;
  loading: boolean;
  onSelectLog: (id: string) => void;
}

const TEMP_COLORS = ['#06B6D4', '#38BDF8', '#F97316', '#A78BFA'];

export const CurvePlaybackView: React.FC<CurvePlaybackViewProps> = ({
  config,
  logs,
  selectedLogId,
  logRecord,
  loading,
  onSelectLog,
}) => {
  const [torqueChannelChoice, setTorqueChannelChoice] = useState<'avg' | number>('avg');
  const [visibleTempIds, setVisibleTempIds] = useState<number[]>([1, 2, 3, 4]);

  // Zoom domains
  const [extZoom, setExtZoom] = useState<[number, number] | null>(null);
  const [thermZoom, setThermZoom] = useState<[number, number] | null>(null);

  // Drag brush state
  const [extBrush, setExtBrush] = useState<{ startX: number; currX: number } | null>(null);
  const [thermBrush, setThermBrush] = useState<{ startX: number; currX: number } | null>(null);

  // Hover crosshair state
  const [extHoverRpm, setExtHoverRpm] = useState<number | null>(null);
  const [thermHoverSec, setThermHoverSec] = useState<number | null>(null);

  const extSvgRef = useRef<SVGSVGElement | null>(null);
  const thermSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setExtZoom(null);
    setThermZoom(null);
    setExtHoverRpm(null);
    setThermHoverSec(null);
  }, [selectedLogId]);

  const samples = logRecord?.samples ?? [];
  const alarms = logRecord?.alarms ?? [];

  const availableTorqueChannels = useMemo(() => {
    const first = samples[0];
    return first ? first.torqueChannels : [];
  }, [samples]);

  const externalPoints = useMemo(
    () => buildExternalCharacteristicCurve(samples, torqueChannelChoice, 150),
    [samples, torqueChannelChoice],
  );

  const protectionMarkers = useMemo(() => extractProtectionMarkers(alarms), [alarms]);

  // Base domains
  const extFullDomain: [number, number] = useMemo(() => {
    if (externalPoints.length === 0) return [1000, 7500];
    const minR = Math.max(0, Math.floor((externalPoints[0].rpm - 200) / 500) * 500);
    const maxR = Math.ceil((externalPoints[externalPoints.length - 1].rpm + 200) / 500) * 500;
    return [minR, Math.max(minR + 500, maxR)];
  }, [externalPoints]);

  const thermFullDomain: [number, number] = useMemo(() => {
    if (samples.length === 0) return [0, 60];
    const maxSec = Math.max(5, samples[samples.length - 1].elapsedSec);
    return [0, Number(maxSec.toFixed(1))];
  }, [samples]);

  const extDomain = extZoom ?? extFullDomain;
  const thermDomain = thermZoom ?? thermFullDomain;

  const visibleExtPoints = useMemo(
    () => externalPoints.filter((p) => p.rpm >= extDomain[0] && p.rpm <= extDomain[1]),
    [externalPoints, extDomain],
  );

  const maxTorqueAxis = useMemo(() => {
    const peak = Math.max(50, ...visibleExtPoints.map((p) => p.torqueNm));
    return Math.ceil((peak * 1.15) / 50) * 50;
  }, [visibleExtPoints]);

  const maxPowerAxis = useMemo(() => {
    const peak = Math.max(10, ...visibleExtPoints.map((p) => p.powerKw));
    return Math.ceil((peak * 1.15) / 20) * 20;
  }, [visibleExtPoints]);

  // Zoom helper
  const applyZoomFactor = (
    current: [number, number],
    full: [number, number],
    factor: number,
    setter: (d: [number, number] | null) => void,
  ) => {
    const span = current[1] - current[0];
    const center = (current[0] + current[1]) / 2;
    const fullSpan = full[1] - full[0];
    const nextSpan = Math.min(fullSpan, Math.max(fullSpan * 0.08, span * factor));
    let lo = center - nextSpan / 2;
    let hi = center + nextSpan / 2;
    if (lo < full[0]) {
      hi += full[0] - lo;
      lo = full[0];
    }
    if (hi > full[1]) {
      lo -= hi - full[1];
      hi = full[1];
    }
    if (nextSpan >= fullSpan * 0.99) {
      setter(null);
    } else {
      setter([Number(lo.toFixed(1)), Number(hi.toFixed(1))]);
    }
  };

  // Chart dimensions
  const chartW = 920;
  const chartH = 330;
  const padL = 62;
  const padR = 64;
  const padT = 30;
  const padB = 42;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const extX = (rpm: number) =>
    padL + ((rpm - extDomain[0]) / Math.max(1, extDomain[1] - extDomain[0])) * plotW;
  const extYTorque = (t: number) => padT + plotH - (t / maxTorqueAxis) * plotH;
  const extYPower = (p: number) => padT + plotH - (p / maxPowerAxis) * plotH;

  const thermX = (sec: number) =>
    padL + ((sec - thermDomain[0]) / Math.max(0.5, thermDomain[1] - thermDomain[0])) * plotW;
  const thermY = (temp: number) =>
    padT + plotH - (Math.max(0, Math.min(200, temp)) / 200) * plotH;

  // Nearest hover point for External curve
  const extHoveredPoint = useMemo(() => {
    if (extHoverRpm === null || visibleExtPoints.length === 0) return null;
    let best = visibleExtPoints[0];
    let bestDist = Math.abs(best.rpm - extHoverRpm);
    for (const p of visibleExtPoints) {
      const d = Math.abs(p.rpm - extHoverRpm);
      if (d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }, [extHoverRpm, visibleExtPoints]);

  // Nearest hover sample for Thermal curve
  const thermHoveredSample = useMemo(() => {
    if (thermHoverSec === null || samples.length === 0) return null;
    let best = samples[0];
    let bestDist = Math.abs(best.elapsedSec - thermHoverSec);
    for (const s of samples) {
      const d = Math.abs(s.elapsedSec - thermHoverSec);
      if (d < bestDist) {
        best = s;
        bestDist = d;
      }
    }
    return best;
  }, [thermHoverSec, samples]);

  const getSvgX = (
    e: React.MouseEvent<SVGSVGElement>,
    ref: React.RefObject<SVGSVGElement | null>,
  ): number => {
    const svg = ref.current;
    if (!svg) return padL;
    const rect = svg.getBoundingClientRect();
    return ((e.clientX - rect.left) / rect.width) * chartW;
  };

  const toggleTempVisibility = (id: number) => {
    setVisibleTempIds((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((t) => t !== id)
          : prev
        : [...prev, id].sort(),
    );
  };

  const torqueChannelLabel =
    torqueChannelChoice === 'avg'
      ? '合成扭矩 (有效通道均值)'
      : availableTorqueChannels.find((c) => c.index === torqueChannelChoice)?.name ??
        `扭矩 CH${torqueChannelChoice}`;

  return (
    <div className="space-y-4">
      {/* Log Selector & Summary Bar */}
      <section className="bg-[#11161F] border border-slate-800 rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <label htmlFor="playback-log-select" className="text-xs font-medium text-slate-300 whitespace-nowrap">
            选择回放日志
          </label>
          <select
            id="playback-log-select"
            value={selectedLogId ?? ''}
            onChange={(e) => onSelectLog(e.target.value)}
            className="bg-[#090C11] border border-slate-700 rounded px-3 py-2 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none min-w-[280px] max-w-full"
          >
            {logs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.filename} ({RUN_STATUS_META[l.status].label} · 有效 {l.effectiveRunSec.toFixed(0)}s · {l.sampleCount}点)
              </option>
            ))}
          </select>
        </div>

        {logRecord && (
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-slate-400">
            <span>
              峰值转速 <strong className="text-slate-100">{logRecord.summary.peakRpm}</strong> rpm
            </span>
            <span aria-hidden="true">·</span>
            <span>
              峰值扭矩 <strong className="text-cyan-400">{logRecord.summary.peakTorqueNm.toFixed(1)}</strong> N·m
            </span>
            <span aria-hidden="true">·</span>
            <span>
              峰值功率 <strong className="text-emerald-400">{logRecord.summary.peakPowerKw.toFixed(2)}</strong> kW
            </span>
            <span aria-hidden="true">·</span>
            <span>
              峰值缸温 <strong className="text-amber-400">{logRecord.summary.peakTempC.toFixed(1)}</strong> ℃
            </span>
            <a
              href={getLogCsvExportUrl(logRecord.summary.id)}
              download={logRecord.summary.filename}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              导出原始 CSV
            </a>
          </div>
        )}
      </section>

      {loading || !logRecord ? (
        <div className="bg-[#11161F] border border-slate-800 rounded-md p-10 text-center text-sm text-slate-400">
          {loading ? '正在加载运行日志并构建特性曲线...' : '暂无可回放日志，请先在实时监控页执行一次工况运行或采集。'}
        </div>
      ) : (
        <>
          {/* CHART 1: EXTERNAL CHARACTERISTIC CURVE */}
          <section
            aria-label="外特性曲线"
            className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  外特性曲线（转速 rpm — 扭矩 N·m / 轴功率 kW）
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  功率 = 扭矩 × 转速 ÷ 9550 · 拖拽框选或点击缩放按钮可局部放大，鼠标悬停查看精确数值
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="ext-torque-channel" className="sr-only">
                  选择扭矩通道
                </label>
                <select
                  id="ext-torque-channel"
                  value={torqueChannelChoice}
                  onChange={(e) =>
                    setTorqueChannelChoice(e.target.value === 'avg' ? 'avg' : Number(e.target.value))
                  }
                  className="bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
                >
                  <option value="avg">合成扭矩 (均值)</option>
                  {availableTorqueChannels.map((ch) => (
                    <option key={ch.id} value={ch.index}>
                      {ch.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  aria-label="放大外特性曲线"
                  onClick={() => applyZoomFactor(extDomain, extFullDomain, 0.7, setExtZoom)}
                  className="p-1.5 bg-[#090C11] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors"
                >
                  <ZoomIn className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="缩小外特性曲线"
                  onClick={() => applyZoomFactor(extDomain, extFullDomain, 1.4, setExtZoom)}
                  className="p-1.5 bg-[#090C11] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors"
                >
                  <ZoomOut className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setExtZoom(null)}
                  disabled={!extZoom}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-[#090C11] border border-slate-700 hover:border-slate-500 text-slate-200 rounded disabled:opacity-40 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  重置缩放
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportExternalCurvePng({
                      summary: logRecord.summary,
                      points: externalPoints,
                      xDomain: extDomain,
                      torqueChannelLabel,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded transition-colors whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  导出图片
                </button>
              </div>
            </div>

            {/* Live Crosshair Readout Strip */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 bg-[#090C11] border border-slate-800 rounded px-3 py-2 text-xs font-mono"
              data-testid="external-curve-readout"
            >
              <div className="flex items-center gap-4">
                <span className="text-cyan-400">━━ 扭矩 (N·m)</span>
                <span className="text-emerald-400">╍╍ 轴功率 (kW)</span>
                <span className="text-slate-500">
                  显示转速区间：{Math.round(extDomain[0])} – {Math.round(extDomain[1])} rpm
                </span>
              </div>
              {extHoveredPoint ? (
                <div className="flex flex-wrap items-center gap-4 text-slate-200">
                  <span>
                    转速 <strong className="text-white">{extHoveredPoint.rpm}</strong> rpm
                  </span>
                  <span>
                    扭矩 <strong className="text-cyan-400">{extHoveredPoint.torqueNm.toFixed(2)}</strong> N·m
                  </span>
                  <span>
                    功率 <strong className="text-emerald-400">{extHoveredPoint.powerKw.toFixed(3)}</strong> kW
                  </span>
                  <span>
                    推力 <strong className="text-sky-300">{extHoveredPoint.thrustKgf.toFixed(1)}</strong> kgf
                  </span>
                </div>
              ) : (
                <span className="text-slate-500">将鼠标移至曲线区域查看精确数值</span>
              )}
            </div>

            {/* Interactive SVG Plot */}
            <div className="w-full overflow-hidden">
              <svg
                ref={extSvgRef}
                viewBox={`0 0 ${chartW} ${chartH}`}
                data-testid="external-curve-svg"
                className="w-full h-auto bg-[#090C11] border border-slate-800 rounded cursor-crosshair select-none"
                onMouseMove={(e) => {
                  const x = getSvgX(e, extSvgRef);
                  if (x >= padL && x <= padL + plotW) {
                    const rpm =
                      extDomain[0] + ((x - padL) / plotW) * (extDomain[1] - extDomain[0]);
                    setExtHoverRpm(rpm);
                    if (extBrush) {
                      setExtBrush({ ...extBrush, currX: x });
                    }
                  }
                }}
                onMouseDown={(e) => {
                  const x = getSvgX(e, extSvgRef);
                  if (x >= padL && x <= padL + plotW) {
                    setExtBrush({ startX: x, currX: x });
                  }
                }}
                onMouseUp={() => {
                  if (extBrush && Math.abs(extBrush.currX - extBrush.startX) > 16) {
                    const x1 = Math.min(extBrush.startX, extBrush.currX);
                    const x2 = Math.max(extBrush.startX, extBrush.currX);
                    const lo =
                      extDomain[0] + ((x1 - padL) / plotW) * (extDomain[1] - extDomain[0]);
                    const hi =
                      extDomain[0] + ((x2 - padL) / plotW) * (extDomain[1] - extDomain[0]);
                    setExtZoom([Math.round(lo), Math.round(hi)]);
                  }
                  setExtBrush(null);
                }}
                onMouseLeave={() => {
                  setExtHoverRpm(null);
                  setExtBrush(null);
                }}
              >
                <defs>
                  <clipPath id="ext-plot-clip">
                    <rect x={padL} y={padT} width={plotW} height={plotH} />
                  </clipPath>
                </defs>

                {/* Horizontal Grid + Dual Y Axis Labels */}
                {[0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => {
                  const y = padT + plotH - r * plotH;
                  return (
                    <g key={r}>
                      <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="#1E293B" strokeWidth="1" />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#22D3EE"
                        className="font-mono text-[10px]"
                      >
                        {Math.round(maxTorqueAxis * r)}
                      </text>
                      <text
                        x={padL + plotW + 8}
                        y={y + 4}
                        textAnchor="start"
                        fill="#34D399"
                        className="font-mono text-[10px]"
                      >
                        {Math.round(maxPowerAxis * r)}
                      </text>
                    </g>
                  );
                })}

                {/* Vertical X Grid */}
                {[0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => {
                  const x = padL + r * plotW;
                  const rpmVal = extDomain[0] + r * (extDomain[1] - extDomain[0]);
                  return (
                    <g key={r}>
                      <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#1E293B" strokeWidth="1" />
                      <text
                        x={x}
                        y={padT + plotH + 18}
                        textAnchor="middle"
                        fill="#94A3B8"
                        className="font-mono text-[10px]"
                      >
                        {Math.round(rpmVal)}
                      </text>
                    </g>
                  );
                })}

                {/* Axis Titles */}
                <text
                  x={padL + plotW / 2}
                  y={chartH - 6}
                  textAnchor="middle"
                  fill="#CBD5E1"
                  className="text-[11px] font-medium"
                >
                  转速 (rpm)
                </text>
                <text x={12} y={16} textAnchor="start" fill="#22D3EE" className="font-mono text-[10px]">
                  扭矩 (N·m)
                </text>
                <text x={chartW - 12} y={16} textAnchor="end" fill="#34D399" className="font-mono text-[10px]">
                  功率 (kW)
                </text>

                {/* Curves */}
                <g clipPath="url(#ext-plot-clip)">
                  {visibleExtPoints.length >= 2 && (
                    <>
                      <polyline
                        fill="none"
                        stroke="#06B6D4"
                        strokeWidth="2.4"
                        points={visibleExtPoints
                          .map((p) => `${extX(p.rpm).toFixed(1)},${extYTorque(p.torqueNm).toFixed(1)}`)
                          .join(' ')}
                      />
                      <polyline
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="2.4"
                        strokeDasharray="7 4"
                        points={visibleExtPoints
                          .map((p) => `${extX(p.rpm).toFixed(1)},${extYPower(p.powerKw).toFixed(1)}`)
                          .join(' ')}
                      />
                    </>
                  )}

                  {visibleExtPoints.map((p) => (
                    <g key={p.rpm}>
                      <circle cx={extX(p.rpm)} cy={extYTorque(p.torqueNm)} r="3.2" fill="#06B6D4" />
                      <circle cx={extX(p.rpm)} cy={extYPower(p.powerKw)} r="3.2" fill="#10B981" />
                    </g>
                  ))}

                  {/* Brush Selection */}
                  {extBrush && (
                    <rect
                      x={Math.min(extBrush.startX, extBrush.currX)}
                      y={padT}
                      width={Math.abs(extBrush.currX - extBrush.startX)}
                      height={plotH}
                      fill="#06B6D4"
                      fillOpacity="0.16"
                      stroke="#22D3EE"
                      strokeWidth="1"
                    />
                  )}

                  {/* Crosshair */}
                  {extHoveredPoint && (
                    <g>
                      <line
                        x1={extX(extHoveredPoint.rpm)}
                        y1={padT}
                        x2={extX(extHoveredPoint.rpm)}
                        y2={padT + plotH}
                        stroke="#94A3B8"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={extX(extHoveredPoint.rpm)}
                        cy={extYTorque(extHoveredPoint.torqueNm)}
                        r="5.5"
                        fill="#090C11"
                        stroke="#22D3EE"
                        strokeWidth="2"
                      />
                      <circle
                        cx={extX(extHoveredPoint.rpm)}
                        cy={extYPower(extHoveredPoint.powerKw)}
                        r="5.5"
                        fill="#090C11"
                        stroke="#34D399"
                        strokeWidth="2"
                      />
                    </g>
                  )}
                </g>

                {visibleExtPoints.length === 0 && (
                  <text
                    x={padL + plotW / 2}
                    y={padT + plotH / 2}
                    textAnchor="middle"
                    fill="#64748B"
                    className="text-xs"
                  >
                    当前区间无有效外特性采样点（需转速 &gt; 300 rpm）
                  </text>
                )}
              </svg>
            </div>
          </section>

          {/* CHART 2: THERMAL CHARACTERISTIC CURVE */}
          <section
            aria-label="热特性曲线"
            className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  热特性曲线（时间 s — 缸温 ℃ 与保护触发时刻）
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  已标注 {config.overTempThresholdC}℃ 超温降档阈值、{config.recoveryTempThresholdC}℃ 恢复阈值、{config.criticalTempThresholdC}℃ 停机报警阈值及保护事件时刻
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Toggle temp points */}
                <div className="flex items-center gap-1 bg-[#090C11] border border-slate-800 rounded p-0.5">
                  {[1, 2, 3, 4].map((tid, idx) => {
                    const active = visibleTempIds.includes(tid);
                    return (
                      <button
                        key={tid}
                        type="button"
                        onClick={() => toggleTempVisibility(tid)}
                        className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap ${
                          active ? 'bg-slate-800 text-slate-100' : 'text-slate-500 hover:text-slate-300'
                        }`}
                      >
                        <span style={{ color: TEMP_COLORS[idx] }}>■</span> 缸温{tid}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-label="放大热特性曲线"
                  onClick={() => applyZoomFactor(thermDomain, thermFullDomain, 0.7, setThermZoom)}
                  className="p-1.5 bg-[#090C11] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors"
                >
                  <ZoomIn className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="缩小热特性曲线"
                  onClick={() => applyZoomFactor(thermDomain, thermFullDomain, 1.4, setThermZoom)}
                  className="p-1.5 bg-[#090C11] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors"
                >
                  <ZoomOut className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setThermZoom(null)}
                  disabled={!thermZoom}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-[#090C11] border border-slate-700 hover:border-slate-500 text-slate-200 rounded disabled:opacity-40 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  重置缩放
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportThermalCurvePng({
                      summary: logRecord.summary,
                      samples,
                      markers: protectionMarkers,
                      xDomain: thermDomain,
                      visibleTempIds,
                      thresholds: {
                        over: config.overTempThresholdC,
                        recover: config.recoveryTempThresholdC,
                        critical: config.criticalTempThresholdC,
                      },
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 rounded transition-colors whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  导出图片
                </button>
              </div>
            </div>

            {/* Live Thermal Crosshair Readout */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 bg-[#090C11] border border-slate-800 rounded px-3 py-2 text-xs font-mono"
              data-testid="thermal-curve-readout"
            >
              <div className="text-slate-400">
                时间窗口：{thermDomain[0].toFixed(1)}s – {thermDomain[1].toFixed(1)}s · 保护事件 {protectionMarkers.length} 次
              </div>
              {thermHoveredSample ? (
                <div className="flex flex-wrap items-center gap-3 text-slate-200">
                  <span>
                    T+<strong>{thermHoveredSample.elapsedSec.toFixed(1)}s</strong>
                  </span>
                  <span className={RUN_STATUS_META[thermHoveredSample.status].toneClass}>
                    {RUN_STATUS_META[thermHoveredSample.status].label} ({thermHoveredSample.currentGear}档)
                  </span>
                  {thermHoveredSample.ecu.temps.map((t, idx) => (
                    <span key={t.id}>
                      <span style={{ color: TEMP_COLORS[idx] }}>缸{t.id}</span>{' '}
                      <strong>{t.value !== null ? `${t.value.toFixed(1)}℃` : '异常'}</strong>
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-slate-500">将鼠标移至曲线区域查看各缸精确温度</span>
              )}
            </div>

            {/* Interactive Thermal SVG */}
            <div className="w-full overflow-hidden">
              <svg
                ref={thermSvgRef}
                viewBox={`0 0 ${chartW} ${chartH}`}
                data-testid="thermal-curve-svg"
                className="w-full h-auto bg-[#090C11] border border-slate-800 rounded cursor-crosshair select-none"
                onMouseMove={(e) => {
                  const x = getSvgX(e, thermSvgRef);
                  if (x >= padL && x <= padL + plotW) {
                    const sec =
                      thermDomain[0] +
                      ((x - padL) / plotW) * (thermDomain[1] - thermDomain[0]);
                    setThermHoverSec(sec);
                    if (thermBrush) {
                      setThermBrush({ ...thermBrush, currX: x });
                    }
                  }
                }}
                onMouseDown={(e) => {
                  const x = getSvgX(e, thermSvgRef);
                  if (x >= padL && x <= padL + plotW) {
                    setThermBrush({ startX: x, currX: x });
                  }
                }}
                onMouseUp={() => {
                  if (thermBrush && Math.abs(thermBrush.currX - thermBrush.startX) > 16) {
                    const x1 = Math.min(thermBrush.startX, thermBrush.currX);
                    const x2 = Math.max(thermBrush.startX, thermBrush.currX);
                    const lo =
                      thermDomain[0] +
                      ((x1 - padL) / plotW) * (thermDomain[1] - thermDomain[0]);
                    const hi =
                      thermDomain[0] +
                      ((x2 - padL) / plotW) * (thermDomain[1] - thermDomain[0]);
                    setThermZoom([Number(lo.toFixed(1)), Number(hi.toFixed(1))]);
                  }
                  setThermBrush(null);
                }}
                onMouseLeave={() => {
                  setThermHoverSec(null);
                  setThermBrush(null);
                }}
              >
                <defs>
                  <clipPath id="therm-plot-clip">
                    <rect x={padL} y={padT} width={plotW} height={plotH} />
                  </clipPath>
                </defs>

                {/* Horizontal Temp Grid */}
                {[0, 40, 80, 120, 160, 200].map((temp) => {
                  const y = thermY(temp);
                  return (
                    <g key={temp}>
                      <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="#1E293B" strokeWidth="1" />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#94A3B8"
                        className="font-mono text-[10px]"
                      >
                        {temp}℃
                      </text>
                    </g>
                  );
                })}

                {/* Vertical Time Grid */}
                {[0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => {
                  const x = padL + r * plotW;
                  const sec = thermDomain[0] + r * (thermDomain[1] - thermDomain[0]);
                  return (
                    <g key={r}>
                      <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#1E293B" strokeWidth="1" />
                      <text
                        x={x}
                        y={padT + plotH + 18}
                        textAnchor="middle"
                        fill="#94A3B8"
                        className="font-mono text-[10px]"
                      >
                        {sec.toFixed(1)}s
                      </text>
                    </g>
                  );
                })}

                <text
                  x={padL + plotW / 2}
                  y={chartH - 6}
                  textAnchor="middle"
                  fill="#CBD5E1"
                  className="text-[11px] font-medium"
                >
                  运行时间 (s)
                </text>
                <text x={12} y={16} textAnchor="start" fill="#CBD5E1" className="font-mono text-[10px]">
                  温度 (℃)
                </text>

                {/* Threshold Lines: 170C, 160C, 120C */}
                <g>
                  <line
                    x1={padL}
                    y1={thermY(config.criticalTempThresholdC)}
                    x2={padL + plotW}
                    y2={thermY(config.criticalTempThresholdC)}
                    stroke="#EF4444"
                    strokeWidth="1.25"
                    strokeDasharray="4 4"
                  />
                  <text
                    x={padL + plotW + 6}
                    y={thermY(config.criticalTempThresholdC) + 3}
                    fill="#F87171"
                    className="font-mono text-[10px] font-semibold"
                  >
                    {config.criticalTempThresholdC}℃
                  </text>

                  <line
                    x1={padL}
                    y1={thermY(config.overTempThresholdC)}
                    x2={padL + plotW}
                    y2={thermY(config.overTempThresholdC)}
                    stroke="#F59E0B"
                    strokeWidth="1.5"
                    strokeDasharray="6 4"
                  />
                  <text
                    x={padL + plotW + 6}
                    y={thermY(config.overTempThresholdC) + 3}
                    fill="#FBBF24"
                    className="font-mono text-[10px] font-semibold"
                  >
                    {config.overTempThresholdC}℃
                  </text>

                  <line
                    x1={padL}
                    y1={thermY(config.recoveryTempThresholdC)}
                    x2={padL + plotW}
                    y2={thermY(config.recoveryTempThresholdC)}
                    stroke="#10B981"
                    strokeWidth="1.5"
                    strokeDasharray="6 4"
                  />
                  <text
                    x={padL + plotW + 6}
                    y={thermY(config.recoveryTempThresholdC) + 3}
                    fill="#34D399"
                    className="font-mono text-[10px] font-semibold"
                  >
                    {config.recoveryTempThresholdC}℃
                  </text>
                </g>

                {/* Curves & Protection Vertical Markers */}
                <g clipPath="url(#therm-plot-clip)">
                  {protectionMarkers.map((m, idx) => {
                    if (m.elapsedSec < thermDomain[0] || m.elapsedSec > thermDomain[1]) return null;
                    const x = thermX(m.elapsedSec);
                    const color =
                      m.type === 'critical_alarm'
                        ? '#EF4444'
                        : m.type === 'overtemp_trigger'
                          ? '#F59E0B'
                          : '#10B981';
                    return (
                      <g key={`${m.elapsedSec}-${idx}`}>
                        <line
                          x1={x}
                          y1={padT}
                          x2={x}
                          y2={padT + plotH}
                          stroke={color}
                          strokeWidth="1.5"
                          strokeDasharray="3 3"
                        />
                        <rect
                          x={x - 42}
                          y={padT + 4 + (idx % 2) * 18}
                          width="84"
                          height="16"
                          rx="2"
                          fill="#090C11"
                          stroke={color}
                          strokeWidth="1"
                        />
                        <text
                          x={x}
                          y={padT + 15 + (idx % 2) * 18}
                          textAnchor="middle"
                          fill={color}
                          className="font-mono text-[9px] font-semibold"
                        >
                          {m.label} {m.elapsedSec.toFixed(0)}s
                        </text>
                      </g>
                    );
                  })}

                  {visibleTempIds.map((tid) => {
                    const color = TEMP_COLORS[(tid - 1) % TEMP_COLORS.length];
                    const segments: string[] = [];
                    let currentSeg: string[] = [];

                    for (const s of samples) {
                      if (s.elapsedSec < thermDomain[0] - 2 || s.elapsedSec > thermDomain[1] + 2) {
                        continue;
                      }
                      const tp = s.ecu.temps.find((t) => t.id === tid);
                      if (!tp || tp.health !== 'ok' || tp.value === null) {
                        if (currentSeg.length >= 2) segments.push(currentSeg.join(' '));
                        currentSeg = [];
                      } else {
                        currentSeg.push(`${thermX(s.elapsedSec).toFixed(1)},${thermY(tp.value).toFixed(1)}`);
                      }
                    }
                    if (currentSeg.length >= 2) segments.push(currentSeg.join(' '));

                    return segments.map((pts, sIdx) => (
                      <polyline
                        key={`${tid}-${sIdx}`}
                        fill="none"
                        stroke={color}
                        strokeWidth="2"
                        points={pts}
                      />
                    ));
                  })}

                  {thermBrush && (
                    <rect
                      x={Math.min(thermBrush.startX, thermBrush.currX)}
                      y={padT}
                      width={Math.abs(thermBrush.currX - thermBrush.startX)}
                      height={plotH}
                      fill="#F59E0B"
                      fillOpacity="0.16"
                      stroke="#FBBF24"
                      strokeWidth="1"
                    />
                  )}

                  {thermHoveredSample && (
                    <g>
                      <line
                        x1={thermX(thermHoveredSample.elapsedSec)}
                        y1={padT}
                        x2={thermX(thermHoveredSample.elapsedSec)}
                        y2={padT + plotH}
                        stroke="#94A3B8"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                      {thermHoveredSample.ecu.temps
                        .filter((t) => visibleTempIds.includes(t.id) && t.value !== null && t.health === 'ok')
                        .map((t) => (
                          <circle
                            key={t.id}
                            cx={thermX(thermHoveredSample.elapsedSec)}
                            cy={thermY(t.value as number)}
                            r="4.5"
                            fill="#090C11"
                            stroke={TEMP_COLORS[(t.id - 1) % TEMP_COLORS.length]}
                            strokeWidth="2"
                          />
                        ))}
                    </g>
                  )}
                </g>
              </svg>
            </div>

            {/* Run Event Traceability Footer */}
            {logRecord.alarms.length > 0 && (
              <div className="border-t border-slate-800 pt-3">
                <div className="text-xs font-medium text-slate-300 mb-2">
                  本次运行关键事件与保护触发时刻追溯
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {logRecord.alarms.map((evt) => (
                    <div
                      key={evt.id}
                      className="bg-[#090C11] border border-slate-800 rounded px-3 py-2 text-xs flex items-start justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <div className="font-medium text-slate-200">{evt.title}</div>
                        <div className="text-slate-400">{evt.detail}</div>
                      </div>
                      <span className="font-mono text-slate-400 shrink-0">
                        T+{formatDurationSec(evt.elapsedSec, true)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Run Metadata Footer */}
          <div className="text-xs font-mono text-slate-500 flex flex-wrap items-center justify-between gap-2 px-1">
            <span>
              归档路径：{logRecord.summary.directory}/{logRecord.summary.filename} · 创建时间：
              {formatClockTime(new Date(logRecord.summary.createdAt).getTime())}
            </span>
            <span>
              有效运行 {logRecord.summary.effectiveRunSec.toFixed(1)}s / 总耗时 {logRecord.summary.totalElapsedSec.toFixed(1)}s · 采样 {logRecord.summary.sampleCount} 帧
            </span>
          </div>
        </>
      )}
    </div>
  );
};
