import type {
  AlarmEvent,
  BenchConfig,
  RunLogRecord,
  RunLogSummary,
  TelemetrySample,
} from '../types/bench';

export async function fetchBenchConfig(): Promise<BenchConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error('无法读取台架配置');
  return res.json();
}

export async function saveBenchConfig(config: BenchConfig): Promise<BenchConfig> {
  const res = await fetch('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error ?? '保存台架配置失败');
  }
  return res.json();
}

export async function fetchRunLogs(): Promise<{ directory: string; logs: RunLogSummary[] }> {
  const res = await fetch('/api/logs');
  if (!res.ok) throw new Error('读取日志列表失败');
  return res.json();
}

export async function startRunLog(params: {
  mode: 'condition' | 'manual_log';
  targetGear: number;
  coolingGear: number;
  targetDurationSec: number;
  note?: string;
}): Promise<RunLogSummary> {
  const res = await fetch('/api/logs/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error('创建运行日志文件失败');
  return res.json();
}

export async function appendRunLog(
  logId: string,
  payload: {
    samples: TelemetrySample[];
    alarms: AlarmEvent[];
    summaryPatch?: Partial<RunLogSummary>;
  },
): Promise<{ ok: boolean; summary: RunLogSummary }> {
  const res = await fetch(`/api/logs/${encodeURIComponent(logId)}/append`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('写入运行日志失败');
  return res.json();
}

export async function finishRunLog(
  logId: string,
  payload: {
    status: RunLogSummary['status'];
    samples: TelemetrySample[];
    alarms: AlarmEvent[];
  },
): Promise<RunLogSummary> {
  const res = await fetch(`/api/logs/${encodeURIComponent(logId)}/finish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('归档运行日志失败');
  return res.json();
}

export async function fetchRunLogDetail(logId: string): Promise<RunLogRecord> {
  const res = await fetch(`/api/logs/${encodeURIComponent(logId)}`);
  if (!res.ok) throw new Error('读取日志详情失败');
  return res.json();
}

export async function deleteRunLog(logId: string): Promise<void> {
  const res = await fetch(`/api/logs/${encodeURIComponent(logId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('删除日志文件失败');
}

export function getLogCsvExportUrl(logId: string): string {
  return `/api/logs/${encodeURIComponent(logId)}/export.csv`;
}
