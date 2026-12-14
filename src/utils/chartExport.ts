import type { ExternalCurvePoint } from '../engine/calculations';
import type { ProtectionMarker, RunLogSummary, TelemetrySample } from '../types/bench';

function triggerPngDownload(canvas: HTMLCanvasElement, filename: string): void {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * 导出高清 PNG：发动机外特性曲线（转速 rpm vs 扭矩 N·m & 功率 kW）
 */
export function exportExternalCurvePng(params: {
  summary: RunLogSummary;
  points: ExternalCurvePoint[];
  xDomain: [number, number];
  torqueChannelLabel: string;
}): void {
  const { summary, points, xDomain, torqueChannelLabel } = params;
  const width = 1600;
  const height = 920;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  ctx.fillStyle = '#090C11';
  ctx.fillRect(0, 0, width, height);

  // Header
  ctx.fillStyle = '#F1F5F9';
  ctx.font = 'bold 28px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
  ctx.fillText('发动机外特性曲线（转速 — 扭矩 / 轴功率）', 72, 62);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '16px "IBM Plex Mono", monospace';
  ctx.fillText(
    `日志文件: ${summary.filename}   |   扭矩源: ${torqueChannelLabel}   |   公式: P(kW) = T(N·m) × n(rpm) ÷ 9550`,
    72,
    94,
  );

  const padL = 104;
  const padR = 112;
  const padT = 140;
  const padB = 96;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const visible = points.filter((p) => p.rpm >= xDomain[0] && p.rpm <= xDomain[1]);
  const xMin = xDomain[0];
  const xMax = Math.max(xDomain[0] + 100, xDomain[1]);

  const maxTorque = Math.max(100, Math.ceil((Math.max(...visible.map((p) => p.torqueNm), 50) * 1.15) / 50) * 50);
  const maxPower = Math.max(20, Math.ceil((Math.max(...visible.map((p) => p.powerKw), 10) * 1.15) / 20) * 20);

  const xPos = (rpm: number) => padL + ((rpm - xMin) / (xMax - xMin)) * plotW;
  const yTorque = (t: number) => padT + plotH - (t / maxTorque) * plotH;
  const yPower = (p: number) => padT + plotH - (p / maxPower) * plotH;

  // Plot panel bg
  ctx.fillStyle = '#11161F';
  ctx.fillRect(padL, padT, plotW, plotH);
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.strokeRect(padL, padT, plotW, plotH);

  // Grid & Y labels
  ctx.font = '14px "IBM Plex Mono", monospace';
  for (let i = 0; i <= 5; i++) {
    const ratio = i / 5;
    const y = padT + plotH - ratio * plotH;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = '#22D3EE';
    ctx.textAlign = 'right';
    ctx.fillText((maxTorque * ratio).toFixed(0), padL - 14, y + 5);

    ctx.fillStyle = '#34D399';
    ctx.textAlign = 'left';
    ctx.fillText((maxPower * ratio).toFixed(0), padL + plotW + 14, y + 5);
  }

  // X ticks
  for (let i = 0; i <= 6; i++) {
    const ratio = i / 6;
    const rpmVal = xMin + ratio * (xMax - xMin);
    const x = padL + ratio * plotW;
    ctx.strokeStyle = '#1E293B';
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(rpmVal)}`, x, padT + plotH + 28);
  }

  // Axis Titles
  ctx.fillStyle = '#CBD5E1';
  ctx.font = 'bold 16px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('转速 (rpm)', padL + plotW / 2, height - 28);

  ctx.save();
  ctx.translate(32, padT + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#22D3EE';
  ctx.fillText('扭矩 (N·m)', 0, 0);
  ctx.restore();

  ctx.save();
  ctx.translate(width - 32, padT + plotH / 2);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#34D399';
  ctx.fillText('轴功率 (kW)', 0, 0);
  ctx.restore();

  // Clip plot region
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();

  if (visible.length > 0) {
    // Torque curve (solid cyan)
    ctx.strokeStyle = '#06B6D4';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    visible.forEach((p, idx) => {
      const x = xPos(p.rpm);
      const y = yTorque(p.torqueNm);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Power curve (dashed emerald)
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 3.5;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    visible.forEach((p, idx) => {
      const x = xPos(p.rpm);
      const y = yPower(p.powerKw);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Markers
    visible.forEach((p) => {
      ctx.fillStyle = '#06B6D4';
      ctx.beginPath();
      ctx.arc(xPos(p.rpm), yTorque(p.torqueNm), 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#10B981';
      ctx.beginPath();
      ctx.arc(xPos(p.rpm), yPower(p.powerKw), 4.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  ctx.restore();

  // Legend
  ctx.textAlign = 'left';
  ctx.font = '15px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#06B6D4';
  ctx.fillRect(padL + 16, padT - 28, 22, 4);
  ctx.fillStyle = '#E2E8F0';
  ctx.fillText('扭矩 (N·m)', padL + 46, padT - 21);

  ctx.fillStyle = '#10B981';
  ctx.fillRect(padL + 170, padT - 28, 22, 4);
  ctx.fillStyle = '#E2E8F0';
  ctx.fillText('轴功率 (kW)', padL + 200, padT - 21);

  triggerPngDownload(canvas, `${summary.id}_外特性曲线.png`);
}

/**
 * 导出高清 PNG：发动机热特性曲线（时间 s vs 温度 ℃ + 160℃/120℃/170℃阈值线与保护触发时刻）
 */
export function exportThermalCurvePng(params: {
  summary: RunLogSummary;
  samples: TelemetrySample[];
  markers: ProtectionMarker[];
  xDomain: [number, number];
  visibleTempIds: number[];
  thresholds: { over: number; recover: number; critical: number };
}): void {
  const { summary, samples, markers, xDomain, visibleTempIds, thresholds } = params;
  const width = 1600;
  const height = 920;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#090C11';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#F1F5F9';
  ctx.font = 'bold 28px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
  ctx.fillText('发动机热特性曲线（时间 — 缸温与超温保护过程）', 72, 62);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '16px "IBM Plex Mono", monospace';
  ctx.fillText(
    `日志文件: ${summary.filename}   |   超温阈值: ${thresholds.over}℃   |   恢复阈值: ${thresholds.recover}℃   |   停机报警: ${thresholds.critical}℃`,
    72,
    94,
  );

  const padL = 104;
  const padR = 96;
  const padT = 148;
  const padB = 96;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xMin = xDomain[0];
  const xMax = Math.max(xDomain[0] + 1, xDomain[1]);
  const yMin = 0;
  const yMax = 200;

  const xPos = (sec: number) => padL + ((sec - xMin) / (xMax - xMin)) * plotW;
  const yTemp = (t: number) => padT + plotH - ((t - yMin) / (yMax - yMin)) * plotH;

  ctx.fillStyle = '#11161F';
  ctx.fillRect(padL, padT, plotW, plotH);
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.strokeRect(padL, padT, plotW, plotH);

  // Horizontal grid
  ctx.font = '14px "IBM Plex Mono", monospace';
  for (let temp = 0; temp <= 200; temp += 20) {
    const y = yTemp(temp);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.textAlign = 'right';
    ctx.fillText(`${temp}℃`, padL - 12, y + 5);
  }

  // Vertical time grid
  for (let i = 0; i <= 8; i++) {
    const ratio = i / 8;
    const sec = xMin + ratio * (xMax - xMin);
    const x = padL + ratio * plotW;
    ctx.strokeStyle = '#1E293B';
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.textAlign = 'center';
    ctx.fillText(`${sec.toFixed(1)}s`, x, padT + plotH + 28);
  }

  // Threshold lines (170, 160, 120)
  const drawThreshold = (val: number, color: string, label: string) => {
    const y = yTemp(val);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = color;
    ctx.textAlign = 'right';
    ctx.font = 'bold 13px "IBM Plex Mono", sans-serif';
    ctx.fillText(label, padL + plotW - 10, y - 6);
  };

  drawThreshold(thresholds.critical, '#EF4444', `${thresholds.critical}℃ 停机报警阈值`);
  drawThreshold(thresholds.over, '#F59E0B', `${thresholds.over}℃ 超温降档阈值`);
  drawThreshold(thresholds.recover, '#10B981', `${thresholds.recover}℃ 恢复运行阈值`);

  // Protection markers
  markers.forEach((m) => {
    if (m.elapsedSec < xMin || m.elapsedSec > xMax) return;
    const x = xPos(m.elapsedSec);
    const color =
      m.type === 'critical_alarm'
        ? '#EF4444'
        : m.type === 'overtemp_trigger'
          ? '#F59E0B'
          : '#10B981';

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.font = 'bold 13px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
    ctx.fillText(`${m.label} (${m.elapsedSec.toFixed(1)}s)`, x, padT - 10);
  });

  // Temp curves
  const colors = ['#06B6D4', '#38BDF8', '#F97316', '#A78BFA'];
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();

  visibleTempIds.forEach((tid) => {
    const color = colors[(tid - 1) % colors.length];
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    let started = false;
    for (const s of samples) {
      if (s.elapsedSec < xMin - 2 || s.elapsedSec > xMax + 2) continue;
      const tp = s.ecu.temps.find((t) => t.id === tid);
      if (!tp || tp.health !== 'ok' || tp.value === null) {
        started = false;
        continue;
      }
      const x = xPos(s.elapsedSec);
      const y = yTemp(tp.value);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  });
  ctx.restore();

  // Axis labels
  ctx.fillStyle = '#CBD5E1';
  ctx.font = 'bold 16px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('运行时间 (s)', padL + plotW / 2, height - 28);

  // Legend
  ctx.textAlign = 'left';
  ctx.font = '14px "IBM Plex Sans", "Microsoft YaHei", sans-serif';
  [1, 2, 3, 4].forEach((tid, idx) => {
    const lx = padL + idx * 120;
    ctx.fillStyle = colors[idx];
    ctx.fillRect(lx, padT - 34, 18, 4);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillText(`缸温 ${tid}`, lx + 24, padT - 27);
  });

  triggerPngDownload(canvas, `${summary.id}_热特性曲线.png`);
}
