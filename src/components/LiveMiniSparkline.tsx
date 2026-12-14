import React from 'react';
import type { TelemetrySample } from '../types/bench';

interface LiveMiniSparklineProps {
  history: TelemetrySample[];
}

export const LiveMiniSparkline: React.FC<LiveMiniSparklineProps> = ({ history }) => {
  const width = 420;
  const height = 104;
  const padLeft = 34;
  const padRight = 34;
  const padTop = 10;
  const padBottom = 18;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const recent = history.slice(-90);
  const count = recent.length;

  const xFor = (idx: number) =>
    count <= 1 ? padLeft : padLeft + (idx / (count - 1)) * plotW;

  const yTorque = (val: number) =>
    padTop + plotH - (Math.max(0, Math.min(500, val)) / 500) * plotH;

  const yTemp = (val: number) =>
    padTop + plotH - (Math.max(0, Math.min(200, val)) / 200) * plotH;

  const torquePoints = recent
    .map((s, idx) => (s.activeTorqueNm !== null ? `${xFor(idx).toFixed(1)},${yTorque(s.activeTorqueNm).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const tempPoints = recent
    .map((s, idx) => (s.maxEnabledTempC !== null ? `${xFor(idx).toFixed(1)},${yTemp(s.maxEnabledTempC).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const y160 = yTemp(160);
  const y120 = yTemp(120);

  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
        <span>实时趋势监视（近 90 帧）</span>
        <div className="flex items-center gap-4 font-mono">
          <span className="text-cyan-400">— 扭矩 (0–500 N·m)</span>
          <span className="text-amber-400">— 最高缸温 (0–200 ℃)</span>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[108px] bg-[#090C11] border border-slate-800/90 rounded"
        role="img"
        aria-label="实时扭矩与最高缸温趋势监视图"
      >
        {/* Grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((r) => {
          const y = padTop + r * plotH;
          return (
            <line
              key={r}
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke="#1E293B"
              strokeWidth="1"
            />
          );
        })}

        {/* 160C & 120C reference lines */}
        <line
          x1={padLeft}
          y1={y160}
          x2={width - padRight}
          y2={y160}
          stroke="#EF4444"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.7"
        />
        <text x={width - padRight + 3} y={y160 + 3} fill="#F87171" className="font-mono text-[9px]">
          160℃
        </text>

        <line
          x1={padLeft}
          y1={y120}
          x2={width - padRight}
          y2={y120}
          stroke="#10B981"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.6"
        />
        <text x={width - padRight + 3} y={y120 + 3} fill="#34D399" className="font-mono text-[9px]">
          120℃
        </text>

        {/* Left axis labels */}
        <text x={padLeft - 4} y={padTop + 6} textAnchor="end" fill="#64748B" className="font-mono text-[9px]">
          500
        </text>
        <text x={padLeft - 4} y={padTop + plotH} textAnchor="end" fill="#64748B" className="font-mono text-[9px]">
          0
        </text>

        {count < 2 ? (
          <text
            x={width / 2}
            y={height / 2 + 2}
            textAnchor="middle"
            fill="#64748B"
            className="text-[11px]"
          >
            等待实时采样数据流...
          </text>
        ) : (
          <>
            {torquePoints && (
              <polyline
                fill="none"
                stroke="#06B6D4"
                strokeWidth="1.75"
                points={torquePoints}
              />
            )}
            {tempPoints && (
              <polyline
                fill="none"
                stroke="#F59E0B"
                strokeWidth="1.75"
                points={tempPoints}
              />
            )}
          </>
        )}
      </svg>
    </div>
  );
};
