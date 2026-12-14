import React, { useMemo, useState } from 'react';
import { Download, LineChart, Trash2 } from 'lucide-react';
import type { AlarmEvent, AlarmLevel, RunLogRecord, RunLogSummary } from '../types/bench';
import { RUN_STATUS_META } from '../types/bench';
import { formatClockTime, formatDurationSec } from '../engine/calculations';
import { getLogCsvExportUrl } from '../services/benchApi';

interface AlarmsLogsViewProps {
  logDirectory: string;
  logs: RunLogSummary[];
  liveAlarms: AlarmEvent[];
  selectedLogRecord: RunLogRecord | null;
  onSelectLogForPlayback: (id: string) => void;
  onInspectLogAlarms: (id: string) => void;
  onDeleteLog: (id: string) => void;
  onAcknowledgeAllLive: () => void;
}

export const AlarmsLogsView: React.FC<AlarmsLogsViewProps> = ({
  logDirectory,
  logs,
  liveAlarms,
  selectedLogRecord,
  onSelectLogForPlayback,
  onInspectLogAlarms,
  onDeleteLog,
  onAcknowledgeAllLive,
}) => {
  const [alarmSource, setAlarmSource] = useState<'live' | 'selected_log'>(() =>
    liveAlarms.length > 0 ? 'live' : 'selected_log',
  );
  const [levelFilter, setLevelFilter] = useState<'all' | AlarmLevel>('all');
  const [searchText, setSearchText] = useState('');

  const sourceAlarms =
    alarmSource === 'live' ? liveAlarms : (selectedLogRecord?.alarms ?? []);

  const filteredAlarms = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return sourceAlarms.filter((a) => {
      if (levelFilter !== 'all' && a.level !== levelFilter) return false;
      if (q) {
        return (
          a.title.toLowerCase().includes(q) ||
          a.detail.toLowerCase().includes(q) ||
          a.code.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sourceAlarms, levelFilter, searchText]);

  return (
    <div className="space-y-4">
      {/* Fixed Directory Log Repository */}
      <section
        aria-label="固定目录试车日志文件管理"
        className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              试车日志文件列表（共 {logs.length} 份）
            </h2>
            <p className="text-xs font-mono text-slate-400 mt-0.5">
              固定保存目录：{logDirectory}/ · 每次开始采集/工况运行自动新建并持续写入，支持导出 CSV 与曲线回放
            </p>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="text-xs text-slate-500 py-6 text-center">
            目录 {logDirectory}/ 暂无日志文件。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-2 pr-3 font-medium">日志文件名</th>
                  <th className="py-2 pr-3 font-medium">创建时间</th>
                  <th className="py-2 pr-3 font-medium">状态</th>
                  <th className="py-2 pr-3 font-medium">档位</th>
                  <th className="py-2 pr-3 font-medium">有效 / 总时长</th>
                  <th className="py-2 pr-3 font-medium">峰值扭矩 / 功率</th>
                  <th className="py-2 pr-3 font-medium">峰值缸温</th>
                  <th className="py-2 pr-3 font-medium">报警数</th>
                  <th className="py-2 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {logs.map((log) => {
                  const st = RUN_STATUS_META[log.status];
                  return (
                    <tr key={log.id} className="text-slate-200 hover:bg-slate-800/30">
                      <td className="py-2.5 pr-3 font-mono text-slate-100 whitespace-nowrap">
                        <div>{log.filename}</div>
                        {log.note && (
                          <div className="text-[11px] font-sans text-slate-500">{log.note}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-400 whitespace-nowrap">
                        {formatClockTime(new Date(log.createdAt).getTime())}
                      </td>
                      <td className={`py-2.5 pr-3 font-mono whitespace-nowrap ${st.toneClass}`}>
                        {st.glyph} {st.label}
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        {log.targetGear}档 / 降温{log.coolingGear}档
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        {formatDurationSec(log.effectiveRunSec)} / {formatDurationSec(log.totalElapsedSec)}
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        {log.peakTorqueNm.toFixed(1)} N·m · {log.peakPowerKw.toFixed(2)} kW
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        <span className={log.peakTempC >= 160 ? 'text-amber-400' : 'text-slate-200'}>
                          {log.peakTempC.toFixed(1)} ℃
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            onInspectLogAlarms(log.id);
                            setAlarmSource('selected_log');
                          }}
                          className="text-cyan-400 hover:underline"
                        >
                          {log.alarmCount} 条
                        </button>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectLogForPlayback(log.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 rounded transition-colors"
                          >
                            <LineChart className="w-3.5 h-3.5" aria-hidden="true" />
                            曲线回放
                          </button>
                          <a
                            href={getLogCsvExportUrl(log.id)}
                            download={log.filename}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            导出 CSV
                          </a>
                          <button
                            type="button"
                            aria-label={`删除日志 ${log.filename}`}
                            onClick={() => onDeleteLog(log.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-400 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Alarm History Review */}
      <section
        aria-label="报警与事件记录回看"
        className="bg-[#11161F] border border-slate-800 rounded-md p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-100">报警记录回看</h2>
            <div className="flex items-center gap-1 p-0.5 bg-[#090C11] border border-slate-800 rounded">
              <button
                type="button"
                onClick={() => setAlarmSource('live')}
                className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap ${
                  alarmSource === 'live'
                    ? 'bg-slate-800 text-cyan-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                当前会话报警 ({liveAlarms.length})
              </button>
              <button
                type="button"
                onClick={() => setAlarmSource('selected_log')}
                className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap ${
                  alarmSource === 'selected_log'
                    ? 'bg-slate-800 text-cyan-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                所选历史日志 ({selectedLogRecord?.alarms.length ?? 0})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="alarm-level-filter" className="sr-only">
              按级别筛选报警
            </label>
            <select
              id="alarm-level-filter"
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as 'all' | AlarmLevel)}
              className="bg-[#090C11] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">全部级别</option>
              <option value="critical">仅紧急报警 (170℃/急停)</option>
              <option value="warning">仅告警 (超温/传感器异常)</option>
              <option value="info">仅运行记录</option>
            </select>

            <label htmlFor="alarm-search-input" className="sr-only">
              搜索报警记录
            </label>
            <input
              id="alarm-search-input"
              type="search"
              placeholder="搜索代码、通道或说明..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="bg-[#090C11] border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none w-52"
            />

            {alarmSource === 'live' && liveAlarms.some((a) => !a.acknowledged) && (
              <button
                type="button"
                onClick={onAcknowledgeAllLive}
                className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors whitespace-nowrap"
              >
                全部标记已确认
              </button>
            )}
          </div>
        </div>

        {filteredAlarms.length === 0 ? (
          <div className="text-xs text-slate-500 py-6 text-center">
            当前筛选条件下无报警或事件记录。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-2 pr-3 font-medium">发生时间</th>
                  <th className="py-2 pr-3 font-medium">运行时刻</th>
                  <th className="py-2 pr-3 font-medium">级别</th>
                  <th className="py-2 pr-3 font-medium">事件代码</th>
                  <th className="py-2 pr-3 font-medium">标题</th>
                  <th className="py-2 font-medium">详细说明</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredAlarms.map((evt) => (
                  <tr key={evt.id} className="text-slate-300">
                    <td className="py-2 pr-3 font-mono text-slate-400 whitespace-nowrap">
                      {formatClockTime(evt.timestampMs)}
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-400 whitespace-nowrap">
                      T+{evt.elapsedSec.toFixed(1)}s
                    </td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">
                      <span
                        className={
                          evt.level === 'critical'
                            ? 'text-rose-400 font-semibold'
                            : evt.level === 'warning'
                              ? 'text-amber-400 font-semibold'
                              : 'text-cyan-400'
                        }
                      >
                        {evt.level === 'critical'
                          ? '✖ 紧急'
                          : evt.level === 'warning'
                            ? '▲ 告警'
                            : '● 记录'}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-400 whitespace-nowrap">
                      {evt.code}
                    </td>
                    <td className="py-2 pr-3 font-medium text-slate-100 whitespace-nowrap">
                      {evt.title}
                    </td>
                    <td className="py-2 text-slate-400">{evt.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
