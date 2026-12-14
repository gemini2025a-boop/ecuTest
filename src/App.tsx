import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Play, Square } from 'lucide-react';
import type {
  AlarmEvent,
  BenchConfig,
  DataSourceMode,
  FaultInjectionState,
  RunLogRecord,
  RunLogSummary,
  RunStatus,
  SensorChannelReading,
  SerialLinkState,
  TelemetrySample,
} from './types/bench';
import {
  DEFAULT_BENCH_CONFIG,
  aggregateHealthyChannels,
  calculatePowerKw,
  getThrottleForGear,
  resolveCommandedThrottle,
} from './engine/calculations';
import {
  createInitialThermalState,
  stepThermalController,
  type ThermalControllerState,
} from './engine/thermalProtection';
import {
  createInitialSimulatorPhysics,
  stepBenchSimulator,
  type SimulatorPhysicsState,
} from './engine/simulator';
import {
  appendRunLog,
  deleteRunLog,
  fetchBenchConfig,
  fetchRunLogDetail,
  fetchRunLogs,
  finishRunLog,
  getLogCsvExportUrl,
  saveBenchConfig,
  startRunLog,
} from './services/benchApi';
import { MonitorView } from './components/MonitorView';
import { CurvePlaybackView } from './components/CurvePlaybackView';
import { AlarmsLogsView } from './components/AlarmsLogsView';
import { ConfigView } from './components/ConfigView';

type ActiveTab = 'monitor' | 'playback' | 'alarms' | 'config';

const EMPTY_FAULTS: FaultInjectionState = {
  thermalOverride: 'none',
  disconnectedTorqueChannels: [],
  overrangeTorqueChannels: [],
  disconnectedThrustChannels: [],
  overrangeThrustChannels: [],
  disconnectedTempIds: [],
  invalidTempIds: [],
};

function createInitialSample(config: BenchConfig): TelemetrySample {
  const sim = stepBenchSimulator(
    createInitialSimulatorPhysics(),
    0.2,
    0,
    false,
    config,
    EMPTY_FAULTS,
  );
  const activeTorqueNm = aggregateHealthyChannels(sim.torqueChannels);
  const activeThrustKgf = aggregateHealthyChannels(sim.thrustChannels);
  return {
    timestampMs: Date.now(),
    elapsedSec: 0,
    effectiveRunSec: 0,
    status: 'standby',
    targetGear: 7,
    currentGear: 1,
    targetThrottlePct: 0,
    torqueChannels: sim.torqueChannels,
    thrustChannels: sim.thrustChannels,
    activeTorqueNm,
    activeThrustKgf,
    shaftPowerKw: calculatePowerKw(activeTorqueNm, sim.ecu.rpm),
    maxEnabledTempC: Math.max(...sim.ecu.temps.map((t) => t.value ?? 0)),
    ecu: sim.ecu,
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('monitor');
  const [config, setConfig] = useState<BenchConfig>(DEFAULT_BENCH_CONFIG);
  const [targetGear, setTargetGear] = useState<number>(7);
  const [durationSec, setDurationSec] = useState<number>(30);
  const [coolingGear, setCoolingGear] = useState<number>(DEFAULT_BENCH_CONFIG.defaultCoolingGear);
  const [runMode, setRunMode] = useState<'condition' | 'manual_log'>('condition');
  const [manualThrottleEnabled, setManualThrottleEnabled] = useState<boolean>(false);
  const [manualThrottlePct, setManualThrottlePct] = useState<number>(12);

  const [status, setStatus] = useState<RunStatus>('standby');
  const [sample, setSample] = useState<TelemetrySample>(() =>
    createInitialSample(DEFAULT_BENCH_CONFIG),
  );
  const [history, setHistory] = useState<TelemetrySample[]>([]);
  const [liveAlarms, setLiveAlarms] = useState<AlarmEvent[]>([]);

  const [dataSource, setDataSource] = useState<DataSourceMode>('simulator');
  const [ecuSerial, setEcuSerial] = useState<SerialLinkState>({
    connected: false,
    statusText: '独立占用 ECU 串口，传输转速、4路缸温、执行油门及电压参数。',
  });
  const [sensorSerial, setSensorSerial] = useState<SerialLinkState>({
    connected: false,
    statusText: '共用 1 路 RS485 串口，经 SBT-908D 总线轮询多路扭矩与推力传感器。',
  });
  const [simSpeed, setSimSpeed] = useState<number>(1);
  const [faults, setFaults] = useState<FaultInjectionState>(EMPTY_FAULTS);

  const [effectiveRunSec, setEffectiveRunSec] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [overTempAccumSec, setOverTempAccumSec] = useState<number>(0);
  const [recoveryAccumSec, setRecoveryAccumSec] = useState<number>(0);

  // Server log repository state
  const [logDirectory, setLogDirectory] = useState<string>('./logs');
  const [logs, setLogs] = useState<RunLogSummary[]>([]);
  const [activeLogSummary, setActiveLogSummary] = useState<RunLogSummary | null>(null);
  const [lastCompletedLogId, setLastCompletedLogId] = useState<string | null>(null);
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  const [selectedLogRecord, setSelectedLogRecord] = useState<RunLogRecord | null>(null);
  const [loadingLogDetail, setLoadingLogDetail] = useState<boolean>(false);

  // Mutable refs for deterministic simulation loop without stale closures
  const configRef = useRef<BenchConfig>(config);
  const statusRef = useRef<RunStatus>(status);
  const faultsRef = useRef<FaultInjectionState>(faults);
  const simSpeedRef = useRef<number>(simSpeed);
  const physicsRef = useRef<SimulatorPhysicsState>(createInitialSimulatorPhysics());
  const controllerRef = useRef<ThermalControllerState | null>(null);
  const activeLogIdRef = useRef<string | null>(null);
  const pendingSamplesRef = useRef<TelemetrySample[]>([]);
  const pendingAlarmsRef = useRef<AlarmEvent[]>([]);
  const prevChannelHealthRef = useRef<Record<string, string>>({});
  const flushTickCounterRef = useRef<number>(0);
  const ecuPortHandleRef = useRef<{ close?: () => Promise<void> } | null>(null);
  const sensorPortHandleRef = useRef<{ close?: () => Promise<void> } | null>(null);
  const manualThrottleEnabledRef = useRef<boolean>(manualThrottleEnabled);
  const manualThrottlePctRef = useRef<number>(manualThrottlePct);

  useEffect(() => {
    configRef.current = config;
  }, [config]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    faultsRef.current = faults;
  }, [faults]);
  useEffect(() => {
    simSpeedRef.current = simSpeed;
  }, [simSpeed]);
  useEffect(() => {
    manualThrottleEnabledRef.current = manualThrottleEnabled;
  }, [manualThrottleEnabled]);
  useEffect(() => {
    manualThrottlePctRef.current = manualThrottlePct;
  }, [manualThrottlePct]);

  const refreshLogsList = useCallback(async (preferredSelectId?: string) => {
    try {
      const data = await fetchRunLogs();
      setLogDirectory(data.directory);
      setLogs(data.logs);
      setSelectedLogId((prev) => {
        if (preferredSelectId) return preferredSelectId;
        if (prev && data.logs.some((l) => l.id === prev)) return prev;
        return data.logs[0]?.id ?? null;
      });
    } catch {
      // ignore transient network errors
    }
  }, []);

  // Load persisted config & logs on mount
  useEffect(() => {
    fetchBenchConfig()
      .then((loaded) => {
        setConfig(loaded);
        setCoolingGear(loaded.defaultCoolingGear);
        setSample(createInitialSample(loaded));
      })
      .catch(() => {});
    refreshLogsList();
  }, [refreshLogsList]);

  // Load selected log detail whenever selectedLogId changes
  useEffect(() => {
    if (!selectedLogId) {
      setSelectedLogRecord(null);
      return;
    }
    let cancelled = false;
    setLoadingLogDetail(true);
    fetchRunLogDetail(selectedLogId)
      .then((rec) => {
        if (!cancelled) setSelectedLogRecord(rec);
      })
      .catch(() => {
        if (!cancelled) setSelectedLogRecord(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLogDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLogId]);

  const flushLogBuffers = useCallback(async (finalStatus?: RunStatus) => {
    const logId = activeLogIdRef.current;
    if (!logId) return;
    const samplesToSend = pendingSamplesRef.current.splice(0, pendingSamplesRef.current.length);
    const alarmsToSend = pendingAlarmsRef.current.splice(0, pendingAlarmsRef.current.length);

    try {
      if (finalStatus) {
        const finished = await finishRunLog(logId, {
          status: finalStatus,
          samples: samplesToSend,
          alarms: alarmsToSend,
        });
        setActiveLogSummary(finished);
        setLastCompletedLogId(finished.id);
        activeLogIdRef.current = null;
        await refreshLogsList(finished.id);
        if (selectedLogId === finished.id) {
          const full = await fetchRunLogDetail(finished.id);
          setSelectedLogRecord(full);
        }
      } else if (samplesToSend.length > 0 || alarmsToSend.length > 0) {
        const res = await appendRunLog(logId, {
          samples: samplesToSend,
          alarms: alarmsToSend,
          summaryPatch: { status: statusRef.current },
        });
        setActiveLogSummary(res.summary);
      }
    } catch {
      // keep running even if background flush fails transiently
    }
  }, [refreshLogsList, selectedLogId]);

  // Detect channel disconnect / over-range transitions and log alarms without interrupting other channels
  const detectChannelFaultEvents = (
    channels: SensorChannelReading[],
    timestampMs: number,
    currElapsed: number,
  ): AlarmEvent[] => {
    const events: AlarmEvent[] = [];
    for (const ch of channels) {
      const prevHealth = prevChannelHealthRef.current[ch.id] ?? 'ok';
      if (ch.health !== prevHealth) {
        prevChannelHealthRef.current[ch.id] = ch.health;
        if (ch.health === 'disconnected') {
          events.push({
            id: `sensor-${ch.id}-${timestampMs}`,
            timestampMs,
            elapsedSec: currElapsed,
            level: 'warning',
            category: 'sensor',
            code: 'SENSOR_DISCONNECT',
            title: `${ch.name} 传感器断线`,
            detail: `${ch.model} (${ch.rs485Address}) 通信断线，已自动隔离该通道，其余传感器与 ECU 继续采集。`,
            acknowledged: false,
          });
        } else if (ch.health === 'overrange') {
          events.push({
            id: `sensor-${ch.id}-${timestampMs}`,
            timestampMs,
            elapsedSec: currElapsed,
            level: 'warning',
            category: 'sensor',
            code: 'SENSOR_OVERRANGE',
            title: `${ch.name} 超量程告警`,
            detail: `当前读数 ${ch.value?.toFixed(2) ?? '--'} ${ch.unit} 超出 ${ch.minRange}–${ch.maxRange} ${ch.unit} 量程，其余通道采集不受影响。`,
            acknowledged: false,
          });
        } else if (prevHealth !== 'ok' && ch.health === 'ok') {
          events.push({
            id: `sensor-${ch.id}-ok-${timestampMs}`,
            timestampMs,
            elapsedSec: currElapsed,
            level: 'info',
            category: 'sensor',
            code: 'SENSOR_RECOVERED',
            title: `${ch.name} 通道恢复正常`,
            detail: `${ch.model} (${ch.rs485Address}) 信号已恢复正常采集。`,
            acknowledged: true,
          });
        }
      }
    }
    return events;
  };

  // Start automatic condition run or manual logging
  const beginSession = async (mode: 'condition' | 'manual_log') => {
    const cfg = configRef.current;
    const now = Date.now();
    setRunMode(mode);
    if (mode === 'condition') {
      setManualThrottleEnabled(false);
      manualThrottleEnabledRef.current = false;
    } else {
      setManualThrottleEnabled(true);
      manualThrottleEnabledRef.current = true;
      if (manualThrottlePctRef.current <= 0) {
        const initPct = getThrottleForGear(cfg.gearTable, targetGear);
        setManualThrottlePct(initPct);
        manualThrottlePctRef.current = initPct;
      }
    }
    setHistory([]);
    setEffectiveRunSec(0);
    setElapsedSec(0);
    setOverTempAccumSec(0);
    setRecoveryAccumSec(0);
    pendingSamplesRef.current = [];
    pendingAlarmsRef.current = [];
    flushTickCounterRef.current = 0;

    const initialController = createInitialThermalState(
      mode,
      targetGear,
      coolingGear,
      durationSec,
    );
    controllerRef.current = initialController;
    statusRef.current = 'running';
    setStatus('running');

    const startEvt: AlarmEvent = {
      id: `start-${now}`,
      timestampMs: now,
      elapsedSec: 0,
      level: 'info',
      category: 'system',
      code: 'RUN_START',
      title: mode === 'condition' ? '自动工况运行启动' : '多通道实时采集启动',
      detail:
        mode === 'condition'
          ? `目标档位 ${targetGear}档 (${getThrottleForGear(cfg.gearTable, targetGear)}%)，设定有效运行时长 ${durationSec}s，降温档位 ${coolingGear}档。`
          : `手动连续采集模式（${targetGear}档），自动创建日志文件并持续写入。`,
      acknowledged: true,
    };

    setLiveAlarms((prev) => [startEvt, ...prev].slice(0, 200));
    pendingAlarmsRef.current.push(startEvt);

    try {
      const created = await startRunLog({
        mode,
        targetGear,
        coolingGear,
        targetDurationSec: durationSec,
      });
      activeLogIdRef.current = created.id;
      setActiveLogSummary(created);
      refreshLogsList();
    } catch {
      activeLogIdRef.current = null;
    }
  };

  const handleStopRun = async (isEmergency = false) => {
    const now = Date.now();
    const ctrl = controllerRef.current;
    const currElapsed = ctrl ? ctrl.elapsedSec : elapsedSec;

    const stopEvt: AlarmEvent = {
      id: `stop-${now}`,
      timestampMs: now,
      elapsedSec: currElapsed,
      level: isEmergency ? 'critical' : 'info',
      category: 'system',
      code: isEmergency ? 'EMERGENCY_STOP' : 'MANUAL_STOP',
      title: isEmergency ? '操作员执行紧急停机' : '手动结束采集并归档日志',
      detail: isEmergency
        ? '已切断仿真/指令油门至 0%，并立即保存当前运行日志。'
        : `本次累计有效运行 ${effectiveRunSec.toFixed(1)}s，已归档日志文件。`,
      acknowledged: !isEmergency,
    };

    setLiveAlarms((prev) => [stopEvt, ...prev].slice(0, 200));
    pendingAlarmsRef.current.push(stopEvt);

    const finalSt: RunStatus = isEmergency ? 'alarm' : 'completed';
    if (isEmergency) {
      setManualThrottleEnabled(false);
      manualThrottleEnabledRef.current = false;
      setManualThrottlePct(0);
      manualThrottlePctRef.current = 0;
    }
    controllerRef.current = null;
    statusRef.current = finalSt;
    setStatus(finalSt);
    setOverTempAccumSec(0);
    setRecoveryAccumSec(0);

    await flushLogBuffers(finalSt);
  };

  const handleToggleManualThrottle = (enabled: boolean, overridePct?: number) => {
    if (statusRef.current === 'alarm' || statusRef.current === 'cooling') return;
    if (typeof overridePct === 'number') {
      const clamped = Math.max(0, Math.min(100, Math.round(overridePct)));
      setManualThrottlePct(clamped);
      manualThrottlePctRef.current = clamped;
    }
    setManualThrottleEnabled(enabled);
    manualThrottleEnabledRef.current = enabled;
    const now = Date.now();
    const evt: AlarmEvent = {
      id: `manual-${now}`,
      timestampMs: now,
      elapsedSec: controllerRef.current ? controllerRef.current.elapsedSec : elapsedSec,
      level: 'info',
      category: 'system',
      code: enabled ? 'MANUAL_THROTTLE_ON' : 'MANUAL_THROTTLE_OFF',
      title: enabled ? '操作员启用手动油门控制' : '退出手动油门控制',
      detail: enabled
        ? `当前手动油门指令为 ${manualThrottlePctRef.current}%，操作员可直接调节油门开度。`
        : '已交回自动档位/待机控制策略。',
      acknowledged: true,
    };
    setLiveAlarms((prev) => [evt, ...prev].slice(0, 200));
    pendingAlarmsRef.current.push(evt);
  };

  const handleManualThrottlePctChange = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    setManualThrottlePct(clamped);
    manualThrottlePctRef.current = clamped;
  };

  const handleResetAlarm = async () => {
    if (activeLogIdRef.current) {
      await flushLogBuffers('alarm');
    }
    controllerRef.current = null;
    setFaults(EMPTY_FAULTS);
    faultsRef.current = EMPTY_FAULTS;
    statusRef.current = 'standby';
    setStatus('standby');
    setOverTempAccumSec(0);
    setRecoveryAccumSec(0);
  };

  // Main deterministic telemetry & control loop
  useEffect(() => {
    const intervalMs = 200; // 5 Hz smooth UI & physics step
    const timer = window.setInterval(() => {
      const cfg = configRef.current;
      const curStatus = statusRef.current;
      const dtBase = intervalMs / 1000;
      const dtSim = dtBase * simSpeedRef.current;
      const now = Date.now();

      const ctrl = controllerRef.current;
      const isActiveRun = curStatus === 'running' || curStatus === 'cooling';

      const commandedGear = ctrl
        ? ctrl.currentGear
        : curStatus === 'alarm'
          ? coolingGear
          : 1;
      const autoGearThrottlePct = getThrottleForGear(cfg.gearTable, commandedGear);
      const coolingGearThrottlePct = getThrottleForGear(
        cfg.gearTable,
        ctrl ? ctrl.coolingGear : coolingGear,
      );

      const resolved = resolveCommandedThrottle({
        status: curStatus,
        autoGearThrottlePct,
        coolingGearThrottlePct,
        manualEnabled: manualThrottleEnabledRef.current,
        manualThrottlePct: manualThrottlePctRef.current,
      });
      const enginePoweredOn = resolved.enginePoweredOn;
      const commandedThrottle = resolved.throttlePct;

      // Step physics & sensors
      const simOut = stepBenchSimulator(
        physicsRef.current,
        isActiveRun ? dtSim : dtBase,
        commandedThrottle,
        enginePoweredOn,
        cfg,
        faultsRef.current,
      );
      physicsRef.current = simOut.physics;

      // Step thermal protection & condition state machine if running/cooling
      let nextStatus = curStatus;
      let nextEffective = effectiveRunSec;
      let nextElapsed = elapsedSec;
      let nextCurrentGear = commandedGear;
      let nextTargetGear = ctrl ? ctrl.targetGear : targetGear;
      let newEvents: AlarmEvent[] = [];

      if (ctrl && (ctrl.status === 'running' || ctrl.status === 'cooling')) {
        const stepRes = stepThermalController(ctrl, {
          dtSec: dtSim,
          timestampMs: now,
          temps: simOut.ecu.temps,
          config: {
            overTempThresholdC: cfg.overTempThresholdC,
            overTempHoldSec: cfg.overTempHoldSec,
            recoveryTempThresholdC: cfg.recoveryTempThresholdC,
            recoveryHoldSec: cfg.recoveryHoldSec,
            criticalTempThresholdC: cfg.criticalTempThresholdC,
          },
        });
        controllerRef.current = stepRes.state;
        nextStatus = stepRes.state.status;
        nextEffective = stepRes.state.effectiveRunSec;
        nextElapsed = stepRes.state.elapsedSec;
        nextCurrentGear = stepRes.state.currentGear;
        nextTargetGear = stepRes.state.targetGear;
        newEvents.push(...stepRes.events);

        setEffectiveRunSec(stepRes.state.effectiveRunSec);
        setElapsedSec(stepRes.state.elapsedSec);
        setOverTempAccumSec(stepRes.state.overTempAccumSec);
        setRecoveryAccumSec(stepRes.state.recoveryAccumSec);

        if (nextStatus !== curStatus) {
          statusRef.current = nextStatus;
          setStatus(nextStatus);
        }
      }

      // Check sensor disconnect / overrange events independently (never interrupts other channels)
      const sensorEvents = detectChannelFaultEvents(
        [...simOut.torqueChannels, ...simOut.thrustChannels],
        now,
        nextElapsed,
      );
      newEvents = [...newEvents, ...sensorEvents];

      const activeTorqueNm = aggregateHealthyChannels(simOut.torqueChannels);
      const activeThrustKgf = aggregateHealthyChannels(simOut.thrustChannels);
      const shaftPowerKw = calculatePowerKw(activeTorqueNm, simOut.ecu.rpm);
      const enabledValidTemps = simOut.ecu.temps
        .filter((t) => t.protectionEnabled && t.health === 'ok' && t.value !== null)
        .map((t) => t.value as number);
      const maxEnabledTempC =
        enabledValidTemps.length > 0 ? Math.max(...enabledValidTemps) : null;

      const nextSample: TelemetrySample = {
        timestampMs: now,
        elapsedSec: nextElapsed,
        effectiveRunSec: nextEffective,
        status: nextStatus,
        targetGear: nextTargetGear,
        currentGear: nextCurrentGear,
        targetThrottlePct: commandedThrottle,
        torqueChannels: simOut.torqueChannels,
        thrustChannels: simOut.thrustChannels,
        activeTorqueNm,
        activeThrustKgf,
        shaftPowerKw,
        maxEnabledTempC,
        ecu: simOut.ecu,
      };

      setSample(nextSample);
      setHistory((prev) => [...prev.slice(-179), nextSample]);

      if (newEvents.length > 0) {
        setLiveAlarms((prev) => [...newEvents.reverse(), ...prev].slice(0, 200));
        pendingAlarmsRef.current.push(...newEvents);
      }

      if (activeLogIdRef.current) {
        pendingSamplesRef.current.push(nextSample);
        flushTickCounterRef.current += 1;

        if (nextStatus === 'completed') {
          controllerRef.current = null;
          void flushLogBuffers('completed');
        } else if (nextStatus === 'alarm' && curStatus !== 'alarm') {
          void flushLogBuffers('alarm');
        } else if (flushTickCounterRef.current >= 6) {
          flushTickCounterRef.current = 0;
          void flushLogBuffers();
        }
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [coolingGear, elapsedSec, effectiveRunSec, flushLogBuffers, targetGear]);

  const requestWebSerialPort = async (
    baudRate: number,
    portLabel: string,
    handleRef: React.MutableRefObject<{ close?: () => Promise<void> } | null>,
    setState: React.Dispatch<React.SetStateAction<SerialLinkState>>,
    roleName: string,
  ) => {
    const nav = navigator as Navigator & {
      serial?: {
        requestPort: () => Promise<{
          open: (opts: { baudRate: number }) => Promise<void>;
          close?: () => Promise<void>;
        }>;
      };
    };
    if (!nav.serial) {
      setState({
        connected: false,
        statusText: `当前预览浏览器未开放 Web Serial 硬件串口；请在现场工控机 Chrome/Edge 中绑定 ${portLabel}，或切换至“台架仿真联调”。`,
      });
      return;
    }
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate });
      handleRef.current = port;
      setState({
        connected: true,
        statusText: `${roleName}已连接物理串口（${portLabel} · ${baudRate} bps）`,
      });
    } catch {
      setState({
        connected: false,
        statusText: `已取消 ${roleName}串口选择或端口 ${portLabel} 被占用。`,
      });
    }
  };

  const handleConnectEcuSerial = () =>
    requestWebSerialPort(
      config.ecuBaud ?? 115200,
      config.ecuPort,
      ecuPortHandleRef,
      setEcuSerial,
      `ECU (${config.ecuProtocol}) `,
    );

  const handleDisconnectEcuSerial = async () => {
    try {
      await ecuPortHandleRef.current?.close?.();
    } catch {
      // ignore close errors
    }
    ecuPortHandleRef.current = null;
    setEcuSerial({
      connected: false,
      statusText: `ECU 串口（${config.ecuPort}）已断开。`,
    });
  };

  const handleConnectSensorSerial = () =>
    requestWebSerialPort(
      config.rs485Baud,
      config.rs485Port,
      sensorPortHandleRef,
      setSensorSerial,
      '扭矩/推力 RS485 ',
    );

  const handleDisconnectSensorSerial = async () => {
    try {
      await sensorPortHandleRef.current?.close?.();
    } catch {
      // ignore close errors
    }
    sensorPortHandleRef.current = null;
    setSensorSerial({
      connected: false,
      statusText: `扭矩/推力 RS485 串口（${config.rs485Port}）已断开。`,
    });
  };

  const handleSaveConfig = async (next: BenchConfig) => {
    const saved = await saveBenchConfig(next);
    setConfig(saved);
    setCoolingGear(saved.defaultCoolingGear);
    if (statusRef.current === 'standby') {
      setSample(createInitialSample(saved));
    }
  };

  const handleDeleteLog = async (id: string) => {
    await deleteRunLog(id);
    if (lastCompletedLogId === id) setLastCompletedLogId(null);
    await refreshLogsList();
  };

  const handleOpenPlayback = (logId?: string) => {
    if (logId) setSelectedLogId(logId);
    setActiveTab('playback');
  };

  const isRunningOrCooling = status === 'running' || status === 'cooling';

  return (
    <div className="min-h-screen bg-[#090C11] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract (Desktop) + Unclipped Mobile Tab Strip */}
      <header className="sticky top-0 z-30 bg-[#0D1118]/95 backdrop-blur border-b border-slate-800">
        <div className="px-4 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <div className="text-sm sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            发动机台架测试上位机
          </div>

          {/* Zone 2: Clean Single-Line Navigation Links (Desktop) */}
          <nav
            aria-label="主工作区导航"
            className="hidden md:flex items-center gap-7"
          >
            {(
              [
                { id: 'monitor', label: '实时监控' },
                { id: 'playback', label: '曲线回放' },
                { id: 'alarms', label: '报警与日志' },
                { id: 'config', label: '台架配置' },
              ] as const
            ).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(item.id)}
                  className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                    active
                      ? 'border-cyan-400 text-cyan-300'
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action CTA */}
          <div className="shrink-0">
            {status === 'alarm' ? (
              <button
                type="button"
                onClick={handleResetAlarm}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded transition-colors whitespace-nowrap shrink-0"
              >
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                复位报警
              </button>
            ) : isRunningOrCooling ? (
              <button
                type="button"
                onClick={() => handleStopRun(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                结束运行
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('monitor');
                  void beginSession('condition');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                开始工况
              </button>
            )}
          </div>
        </div>

        {/* Mobile Navigation Strip (40px, total sticky height 88px = 10.4% < 15% cap) */}
        <nav
          aria-label="移动端主导航"
          className="md:hidden grid grid-cols-4 border-t border-slate-800/80 bg-[#0B0F16]"
        >
          {(
            [
              { id: 'monitor', label: '实时监控' },
              { id: 'playback', label: '曲线回放' },
              { id: 'alarms', label: '报警日志' },
              { id: 'config', label: '台架配置' },
            ] as const
          ).map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(item.id)}
                className={`h-10 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-400'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-4">
        {activeTab === 'monitor' && (
          <MonitorView
            config={config}
            status={status}
            sample={sample}
            history={history}
            activeLogSummary={activeLogSummary}
            lastCompletedLogId={lastCompletedLogId}
            targetGear={targetGear}
            durationSec={durationSec}
            coolingGear={coolingGear}
            effectiveRunSec={effectiveRunSec}
            elapsedSec={elapsedSec}
            overTempAccumSec={overTempAccumSec}
            recoveryAccumSec={recoveryAccumSec}
            runMode={runMode}
            manualThrottleEnabled={manualThrottleEnabled}
            manualThrottlePct={manualThrottlePct}
            dataSource={dataSource}
            ecuSerial={ecuSerial}
            sensorSerial={sensorSerial}
            simSpeed={simSpeed}
            faults={faults}
            onTargetGearChange={setTargetGear}
            onDurationSecChange={setDurationSec}
            onCoolingGearChange={setCoolingGear}
            onManualThrottleEnabledChange={handleToggleManualThrottle}
            onManualThrottlePctChange={handleManualThrottlePctChange}
            onStartConditionRun={() => void beginSession('condition')}
            onStartManualLogging={() => void beginSession('manual_log')}
            onStopRun={(em) => void handleStopRun(em)}
            onResetAlarm={() => void handleResetAlarm()}
            onDataSourceChange={setDataSource}
            onConnectEcuSerial={() => void handleConnectEcuSerial()}
            onDisconnectEcuSerial={() => void handleDisconnectEcuSerial()}
            onConnectSensorSerial={() => void handleConnectSensorSerial()}
            onDisconnectSensorSerial={() => void handleDisconnectSensorSerial()}
            onSimSpeedChange={setSimSpeed}
            onFaultsChange={setFaults}
            onOpenPlayback={handleOpenPlayback}
            onExportCurrentCsv={() => {
              if (activeLogSummary) {
                const a = document.createElement('a');
                a.href = getLogCsvExportUrl(activeLogSummary.id);
                a.download = activeLogSummary.filename;
                a.click();
              }
            }}
          />
        )}

        {activeTab === 'playback' && (
          <CurvePlaybackView
            config={config}
            logs={logs}
            selectedLogId={selectedLogId}
            logRecord={selectedLogRecord}
            loading={loadingLogDetail}
            onSelectLog={setSelectedLogId}
          />
        )}

        {activeTab === 'alarms' && (
          <AlarmsLogsView
            logDirectory={logDirectory}
            logs={logs}
            liveAlarms={liveAlarms}
            selectedLogRecord={selectedLogRecord}
            onSelectLogForPlayback={handleOpenPlayback}
            onInspectLogAlarms={(id) => setSelectedLogId(id)}
            onDeleteLog={(id) => void handleDeleteLog(id)}
            onAcknowledgeAllLive={() =>
              setLiveAlarms((prev) => prev.map((a) => ({ ...a, acknowledged: true })))
            }
          />
        )}

        {activeTab === 'config' && (
          <ConfigView
            config={config}
            isRunning={isRunningOrCooling}
            onSaveConfig={handleSaveConfig}
          />
        )}
      </main>
    </div>
  );
}
