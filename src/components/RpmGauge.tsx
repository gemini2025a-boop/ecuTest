import React from 'react';
import type { RunStatus } from '../types/bench';

interface RpmGaugeProps {
  rpm: number;
  throttlePct: number;
  status: RunStatus;
  maxRpm?: number;
}

export const RpmGauge: React.FC<RpmGaugeProps> = ({
  rpm,
  throttlePct,
  status,
  maxRpm = 8000,
}) => {
  const clampedRpm = Math.max(0, Math.min(maxRpm, rpm));
  const ratio = clampedRpm / maxRpm;
  // 180° semicircular sweep matching Horizon Aero Engine Control Station (0 to 8 x1000 RPM)
  const startAngle = -180;
  const endAngle = 0;
  const needleAngle = startAngle + ratio * (endAngle - startAngle);

  const cx = 150;
  const cy = 136;
  const radius = 104;

  const polar = (deg: number, r: number) => {
    const rad = (deg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const describeArc = (fromDeg: number, toDeg: number, r: number) => {
    const start = polar(fromDeg, r);
    const end = polar(toDeg, r);
    const largeArc = toDeg - fromDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const majorTicks = Array.from({ length: 9 }, (_, i) => i);
  const minorTicks = Array.from({ length: 33 }, (_, i) => i * 0.25);

  const activeStroke =
    status === 'alarm'
      ? '#EF4444'
      : status === 'cooling'
        ? '#F59E0B'
        : '#06B6D4';

  const needleTip = polar(needleAngle, radius - 12);
  const needleTail = polar(needleAngle + 180, 14);

  return (
    <div className="flex flex-col items-center justify-between h-full">
      <svg
        viewBox="0 0 300 170"
        className="w-full max-w-[290px] h-auto select-none"
        role="img"
        aria-label={`发动机转速表 ${Math.round(rpm)} RPM`}
      >
        {/* Base Track Arc */}
        <path
          d={describeArc(-180, 0, radius)}
          fill="none"
          stroke="#1E293B"
          strokeWidth="8"
          strokeLinecap="butt"
        />

        {/* Redline zone 7000 - 8000 RPM */}
        <path
          d={describeArc(-22.5, 0, radius)}
          fill="none"
          stroke="#7F1D1D"
          strokeWidth="8"
          strokeLinecap="butt"
        />

        {/* Active Sweep */}
        {ratio > 0.002 && (
          <path
            d={describeArc(-180, needleAngle, radius)}
            fill="none"
            stroke={activeStroke}
            strokeWidth="8"
            strokeLinecap="butt"
          />
        )}

        {/* Minor ticks */}
        {minorTicks.map((val) => {
          if (Number.isInteger(val)) return null;
          const deg = -180 + (val / 8) * 180;
          const p1 = polar(deg, radius - 6);
          const p2 = polar(deg, radius - 11);
          return (
            <line
              key={`minor-${val}`}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke="#475569"
              strokeWidth="1"
            />
          );
        })}

        {/* Major ticks & labels (0..8 x1000RPM) */}
        {majorTicks.map((val) => {
          const deg = -180 + (val / 8) * 180;
          const p1 = polar(deg, radius - 5);
          const p2 = polar(deg, radius - 16);
          const labelPos = polar(deg, radius - 28);
          const isRed = val >= 7;
          return (
            <g key={`major-${val}`}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isRed ? '#F87171' : '#94A3B8'}
                strokeWidth="2"
              />
              <text
                x={labelPos.x}
                y={labelPos.y + 4}
                textAnchor="middle"
                className="font-mono text-[11px] font-semibold"
                fill={isRed ? '#FCA5A5' : '#CBD5E1'}
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Scale Legend */}
        <text
          x={cx}
          y={cy - 44}
          textAnchor="middle"
          className="font-mono text-[10px]"
          fill="#64748B"
        >
          ×1000 RPM
        </text>

        {/* Needle */}
        <line
          x1={needleTail.x}
          y1={needleTail.y}
          x2={needleTip.x}
          y2={needleTip.y}
          stroke="#EF4444"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r="6" fill="#0F172A" stroke="#EF4444" strokeWidth="2.5" />
      </svg>

      {/* Digital Readout Footer */}
      <div className="w-full flex items-baseline justify-between border-t border-slate-800 pt-2.5 mt-1">
        <div>
          <span className="text-xs text-slate-400">当前转速</span>
          <div className="flex items-baseline gap-1.5">
            <span className="font-mono text-3xl font-bold text-slate-100" data-testid="live-rpm-value">
              {Math.round(rpm)}
            </span>
            <span className="font-mono text-xs text-slate-400">rpm</span>
          </div>
        </div>
        <div className="text-right">
          <span className="text-xs text-slate-400">执行油门</span>
          <div className="flex items-baseline justify-end gap-1">
            <span className="font-mono text-xl font-semibold text-cyan-400" data-testid="live-throttle-value">
              {throttlePct.toFixed(1)}
            </span>
            <span className="font-mono text-xs text-slate-400">%</span>
          </div>
        </div>
      </div>
    </div>
  );
};
