import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type { AlarmEvent, BenchConfig, RunLogRecord, RunLogSummary, TelemetrySample } from './src/types/bench';
import {
  DEFAULT_BENCH_CONFIG,
  createSeedAcceptanceRunLog,
  serializeRunLogToCsv,
  validateDualSerialPorts,
} from './src/engine/calculations';

const PORT = Number(process.env.PORT ?? 3000);
const LOGS_DIR = path.resolve(process.cwd(), 'logs');
const CONFIG_FILE = path.join(LOGS_DIR, 'bench_config.json');

function ensureLogsDirectory(): void {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

function getRecordJsonPath(id: string): string {
  return path.join(LOGS_DIR, `${sanitizeId(id)}.json`);
}

function getRecordCsvPath(filename: string): string {
  const safeName = path.basename(filename);
  return path.join(LOGS_DIR, safeName);
}

function ensureSeedLogExists(): void {
  ensureLogsDirectory();
  const existingJson = fs
    .readdirSync(LOGS_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'bench_config.json');
  if (existingJson.length === 0) {
    const seed = createSeedAcceptanceRunLog();
    fs.writeFileSync(getRecordJsonPath(seed.summary.id), JSON.stringify(seed, null, 2), 'utf8');
    fs.writeFileSync(getRecordCsvPath(seed.summary.filename), serializeRunLogToCsv(seed), 'utf8');
  }
}

function readConfig(): BenchConfig {
  ensureLogsDirectory();
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_BENCH_CONFIG, null, 2), 'utf8');
    return DEFAULT_BENCH_CONFIG;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as Partial<BenchConfig>;
    return {
      ...DEFAULT_BENCH_CONFIG,
      ...parsed,
      gearTable: Array.isArray(parsed.gearTable) && parsed.gearTable.length > 0 ? parsed.gearTable : DEFAULT_BENCH_CONFIG.gearTable,
      tempPoints: Array.isArray(parsed.tempPoints) && parsed.tempPoints.length > 0 ? parsed.tempPoints : DEFAULT_BENCH_CONFIG.tempPoints,
    };
  } catch {
    return DEFAULT_BENCH_CONFIG;
  }
}

function readLogRecord(id: string): RunLogRecord | null {
  const safeId = sanitizeId(id);
  if (!safeId) return null;
  const jsonPath = getRecordJsonPath(safeId);
  if (!fs.existsSync(jsonPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as RunLogRecord;
  } catch {
    return null;
  }
}

function saveLogRecord(record: RunLogRecord): void {
  ensureLogsDirectory();
  fs.writeFileSync(getRecordJsonPath(record.summary.id), JSON.stringify(record), 'utf8');
  fs.writeFileSync(getRecordCsvPath(record.summary.filename), serializeRunLogToCsv(record), 'utf8');
}

function listLogSummaries(): RunLogSummary[] {
  ensureSeedLogExists();
  const files = fs
    .readdirSync(LOGS_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'bench_config.json');

  const summaries: RunLogSummary[] = [];
  for (const file of files) {
    try {
      const content = JSON.parse(fs.readFileSync(path.join(LOGS_DIR, file), 'utf8')) as RunLogRecord;
      if (content?.summary?.id) {
        summaries.push(content.summary);
      }
    } catch {
      // skip corrupted file
    }
  }
  return summaries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

async function startServer(): Promise<void> {
  ensureSeedLogExists();
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // 获取台架配置
  app.get('/api/config', (_req, res) => {
    res.json(readConfig());
  });

  // 保存台架配置
  app.put('/api/config', (req, res) => {
    const current = readConfig();
    const body = req.body as Partial<BenchConfig>;
    const nextEcuPort = (body.ecuPort ?? current.ecuPort).trim();
    const nextRs485Port = (body.rs485Port ?? current.rs485Port).trim();
    const portCheck = validateDualSerialPorts(nextEcuPort, nextRs485Port);
    if (!portCheck.valid) {
      res.status(400).json({ error: portCheck.error });
      return;
    }

    const updated: BenchConfig = {
      ...current,
      ...body,
      ecuPort: nextEcuPort,
      rs485Port: nextRs485Port,
      ecuBaud: Number(body.ecuBaud ?? current.ecuBaud ?? 115200),
      rs485Baud: Number(body.rs485Baud ?? current.rs485Baud ?? 115200),
      torqueChannelCount: Math.max(1, Math.min(4, Number(body.torqueChannelCount ?? current.torqueChannelCount))),
      thrustChannelCount: Math.max(1, Math.min(4, Number(body.thrustChannelCount ?? current.thrustChannelCount))),
      defaultCoolingGear: Math.max(1, Math.min(10, Number(body.defaultCoolingGear ?? current.defaultCoolingGear))),
    };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(updated, null, 2), 'utf8');
    res.json(updated);
  });

  // 列出固定目录 ./logs 中的全部试车日志
  app.get('/api/logs', (_req, res) => {
    res.json({
      directory: './logs',
      logs: listLogSummaries(),
    });
  });

  // 启动一次采集/工况运行：立即在 ./logs 创建新日志文件
  app.post('/api/logs/start', (req, res) => {
    ensureLogsDirectory();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const rand = Math.floor(100 + Math.random() * 900);
    const id = `bench_run_${stamp}_${rand}`;
    const filename = `${id}.csv`;

    const body = req.body as {
      mode?: 'condition' | 'manual_log';
      targetGear?: number;
      coolingGear?: number;
      targetDurationSec?: number;
      note?: string;
    };

    const summary: RunLogSummary = {
      id,
      filename,
      directory: './logs',
      createdAt: now.toISOString(),
      status: 'running',
      mode: body.mode === 'manual_log' ? 'manual_log' : 'condition',
      targetGear: Number(body.targetGear ?? 5),
      coolingGear: Number(body.coolingGear ?? 1),
      targetDurationSec: Number(body.targetDurationSec ?? 60),
      effectiveRunSec: 0,
      totalElapsedSec: 0,
      sampleCount: 0,
      alarmCount: 0,
      peakRpm: 0,
      peakTorqueNm: 0,
      peakPowerKw: 0,
      peakTempC: 0,
      note: body.note ?? '',
    };

    const record: RunLogRecord = {
      summary,
      samples: [],
      alarms: [],
    };
    saveLogRecord(record);
    res.status(201).json(summary);
  });

  // 持续追加写入采样数据与报警事件
  app.post('/api/logs/:id/append', (req, res) => {
    const record = readLogRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Log not found' });
      return;
    }

    const body = req.body as {
      samples?: TelemetrySample[];
      alarms?: AlarmEvent[];
      summaryPatch?: Partial<RunLogSummary>;
    };

    if (Array.isArray(body.samples) && body.samples.length > 0) {
      record.samples.push(...body.samples);
    }
    if (Array.isArray(body.alarms) && body.alarms.length > 0) {
      const existingIds = new Set(record.alarms.map((a) => a.id));
      for (const alarm of body.alarms) {
        if (!existingIds.has(alarm.id)) {
          record.alarms.push(alarm);
          existingIds.add(alarm.id);
        }
      }
    }

    const lastSample = record.samples[record.samples.length - 1];
    record.summary = {
      ...record.summary,
      ...body.summaryPatch,
      sampleCount: record.samples.length,
      alarmCount: record.alarms.length,
      effectiveRunSec: lastSample ? lastSample.effectiveRunSec : record.summary.effectiveRunSec,
      totalElapsedSec: lastSample ? lastSample.elapsedSec : record.summary.totalElapsedSec,
      peakRpm: Math.max(
        record.summary.peakRpm,
        ...((body.samples ?? []).map((s) => s.ecu.rpm)),
      ),
      peakTorqueNm: Number(
        Math.max(
          record.summary.peakTorqueNm,
          ...((body.samples ?? []).map((s) => s.activeTorqueNm ?? 0)),
        ).toFixed(2),
      ),
      peakPowerKw: Number(
        Math.max(
          record.summary.peakPowerKw,
          ...((body.samples ?? []).map((s) => s.shaftPowerKw ?? 0)),
        ).toFixed(2),
      ),
      peakTempC: Number(
        Math.max(
          record.summary.peakTempC,
          ...((body.samples ?? []).map((s) => s.maxEnabledTempC ?? 0)),
        ).toFixed(1),
      ),
    };

    saveLogRecord(record);
    res.json({ ok: true, summary: record.summary });
  });

  // 结束并归档本次运行日志
  app.post('/api/logs/:id/finish', (req, res) => {
    const record = readLogRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Log not found' });
      return;
    }

    const body = req.body as {
      status?: RunLogSummary['status'];
      samples?: TelemetrySample[];
      alarms?: AlarmEvent[];
    };

    if (Array.isArray(body.samples) && body.samples.length > 0) {
      record.samples.push(...body.samples);
    }
    if (Array.isArray(body.alarms) && body.alarms.length > 0) {
      const existingIds = new Set(record.alarms.map((a) => a.id));
      for (const alarm of body.alarms) {
        if (!existingIds.has(alarm.id)) {
          record.alarms.push(alarm);
          existingIds.add(alarm.id);
        }
      }
    }

    const lastSample = record.samples[record.samples.length - 1];
    record.summary = {
      ...record.summary,
      status: body.status ?? 'completed',
      finishedAt: new Date().toISOString(),
      sampleCount: record.samples.length,
      alarmCount: record.alarms.length,
      effectiveRunSec: lastSample ? lastSample.effectiveRunSec : record.summary.effectiveRunSec,
      totalElapsedSec: lastSample ? lastSample.elapsedSec : record.summary.totalElapsedSec,
      peakRpm: Math.max(0, ...record.samples.map((s) => s.ecu.rpm)),
      peakTorqueNm: Number(Math.max(0, ...record.samples.map((s) => s.activeTorqueNm ?? 0)).toFixed(2)),
      peakPowerKw: Number(Math.max(0, ...record.samples.map((s) => s.shaftPowerKw ?? 0)).toFixed(2)),
      peakTempC: Number(Math.max(0, ...record.samples.map((s) => s.maxEnabledTempC ?? 0)).toFixed(1)),
    };

    saveLogRecord(record);
    res.json(record.summary);
  });

  // 读取单次日志全量数据（供曲线回放和报警回看）
  app.get('/api/logs/:id', (req, res) => {
    const record = readLogRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Log not found' });
      return;
    }
    res.json(record);
  });

  // 导出 CSV 文件
  app.get('/api/logs/:id/export.csv', (req, res) => {
    const record = readLogRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Log not found' });
      return;
    }
    const csv = serializeRunLogToCsv(record);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${record.summary.filename}"`);
    res.send(csv);
  });

  // 删除指定日志
  app.delete('/api/logs/:id', (req, res) => {
    const record = readLogRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Log not found' });
      return;
    }
    const jsonPath = getRecordJsonPath(record.summary.id);
    const csvPath = getRecordCsvPath(record.summary.filename);
    if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath);
    if (fs.existsSync(csvPath)) fs.unlinkSync(csvPath);
    res.json({ ok: true });
  });

  // 挂载 Vite 开发中间件或生产静态资源
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Engine Test Bench Host Station running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
