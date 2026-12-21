import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRightCircle,
  Download,
  FolderOpen,
  KeyRound,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  X,
  CheckCircle2,
  Loader2,
  RefreshCw,
  LifeBuoy,
} from 'lucide-react';
import { APP_LOGO_DATA_URI } from '../assets/appLogo';
import { coreApi } from '../api/client';
import { resetAllOnboarding } from './ModuleOnboarding';
import {
  APP_AUTHOR,
  APP_NAME,
  APP_VERSION,
  WORK_MODULES,
  type AppLockStatus,
  type GlobalTaskRecord,
  type ModuleId,
  type UpdateCheckResult,
} from '../types/common';

/**
 * 所有 6 大模块共用的底部操作区：
 * 集成「处理完自动发送到下一模块」事前下拉接力菜单 + 主执行按钮 + 进度条 + 事后一键转发按钮
 */
export const RelayActionBar: React.FC<{
  currentModule: ModuleId;
  actionLabel: string;
  disabled: boolean;
  task: GlobalTaskRecord | null;
  autoRelayTarget: ModuleId | '';
  onChangeAutoRelay: (t: ModuleId | '') => void;
  onStart: () => void;
  onCancel?: () => void;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({
  currentModule,
  actionLabel,
  disabled,
  task,
  autoRelayTarget,
  onChangeAutoRelay,
  onStart,
  onCancel,
  onRelayFiles,
}) => {
  const [manualRelay, setManualRelay] = useState<ModuleId | ''>('');
  const [retrying, setRetrying] = useState(false);
  const [retryTip, setRetryTip] = useState('');
  const isRunning = task?.status === 'running';
  const isPaused = task?.status === 'paused';
  const isActive = isRunning || isPaused;
  const otherModules = WORK_MODULES.filter((m) => m.id !== currentModule);
  const outFiles = task?.output_files || [];

  return (
    <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 space-y-2 shrink-0">
      {/* 事前自动接力下拉菜单 */}
      <div className="flex items-center gap-1.5 text-[11px]">
        <ArrowRightCircle className="w-3.5 h-3.5 text-ocean-600 shrink-0" />
        <span className="text-slate-500 whitespace-nowrap">处理完发送到：</span>
        <select
          value={autoRelayTarget}
          onChange={(e) => onChangeAutoRelay(e.target.value as ModuleId | '')}
          className="flex-1 min-w-0 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
        >
          <option value="">不自动流转（仅保存输出）</option>
          {otherModules.map((m) => (
            <option key={m.id} value={m.id}>
              → {m.name}
            </option>
          ))}
        </select>
      </div>

      {/* 进度与结果栏 */}
      {task && (() => {
        const activeItem = task.items?.find((it) => it.status === 'running') || task.items?.[task.items.length - 1];
        const statusHint = isPaused
          ? `任务已暂停（${task.completed}/${task.total}），点击继续即可恢复`
          : isRunning
            ? activeItem?.message || `处理中 ${task.completed}/${task.total}`
            : `完成：成功 ${task.success_count} / 失败 ${task.failed_count}`;
        return (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] gap-1">
              <span className="truncate" title={statusHint}>{statusHint}</span>
              <span className="font-mono shrink-0 text-ocean-600 font-semibold">{task.progress_percent}%</span>
            </div>
            <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  isPaused ? 'bg-amber-500' : task.failed_count > 0 ? 'bg-amber-500' : 'bg-ocean-600'
                }`}
                style={{ width: `${Math.max(isActive ? 4 : 0, task.progress_percent)}%` }}
              />
            </div>

          {!isActive && task.can_retry && task.failed_count > 0 && (
            <div className="flex items-center justify-between gap-1 pt-0.5">
              <button
                disabled={retrying}
                onClick={async () => {
                  setRetrying(true);
                  setRetryTip('');
                  try {
                    const nt = await coreApi.retryFailedTask(task.task_id);
                    setRetryTip(`已发起重试（${nt.total} 个失败项），可在右上角「任务」中查看进度`);
                  } catch (err) {
                    setRetryTip(`重试失败：${(err as Error).message}`);
                  } finally {
                    setRetrying(false);
                  }
                }}
                className="text-[11px] text-amber-600 hover:underline flex items-center gap-1 font-medium"
              >
                <RotateCcw className="w-3 h-3" /> 仅重试失败项 ({task.failed_count})
              </button>
            </div>
          )}
          {retryTip && <div className="text-[10px] text-ocean-600">{retryTip}</div>}

          {!isActive && outFiles.length > 0 && (
            <div className="flex items-center justify-between gap-1 pt-0.5">
              <button
                onClick={() => coreApi.openFolder(outFiles[0])}
                className="text-[11px] text-ocean-600 hover:underline flex items-center gap-0.5 whitespace-nowrap"
              >
                <FolderOpen className="w-3 h-3" /> 打开目录
              </button>
              <div className="flex items-center gap-1">
                <select
                  value={manualRelay}
                  onChange={(e) => {
                    const target = e.target.value as ModuleId | '';
                    setManualRelay('');
                    if (target) onRelayFiles(target, outFiles);
                  }}
                  className="text-[10px] px-1.5 py-0.5 rounded border border-ocean-500/40 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-300"
                >
                  <option value="">结果一键发送到...</option>
                  {otherModules.map((m) => (
                    <option key={m.id} value={m.id}>
                      发送到：{m.shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* 主操作按钮 */}
      {isActive && task ? (
        <div className="grid grid-cols-2 gap-1.5">
          {isPaused ? (
            <button
              onClick={() => coreApi.resumeTask(task.task_id).catch(() => {})}
              className="py-2 rounded-lg bg-ocean-600 hover:bg-ocean-700 text-white font-medium text-xs flex items-center justify-center gap-1"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> 继续任务
            </button>
          ) : (
            <button
              onClick={() => coreApi.pauseTask(task.task_id).catch(() => {})}
              className="py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-medium text-xs flex items-center justify-center gap-1"
            >
              <Pause className="w-3.5 h-3.5" /> 暂停
            </button>
          )}
          <button
            onClick={onCancel}
            className="py-2 rounded-lg bg-slate-700 hover:bg-slate-800 text-white font-medium text-xs flex items-center justify-center gap-1"
          >
            <Square className="w-3.5 h-3.5 fill-current" /> 停止
          </button>
        </div>
      ) : (
        <button
          disabled={disabled}
          onClick={onStart}
          className="w-full py-2 rounded-lg bg-ocean-600 hover:bg-ocean-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-medium text-xs flex items-center justify-center gap-1.5 shadow-xs transition-colors"
        >
          <Play className="w-3.5 h-3.5 fill-current" /> {actionLabel}
        </button>
      )}
    </div>
  );
};

/* ==========================================
   全局任务中心弹窗 (S02)
   ========================================== */
export const TaskCenterModal: React.FC<{
  onClose: () => void;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({ onClose, onRelayFiles }) => {
  const [tasks, setTasks] = useState<GlobalTaskRecord[]>([]);
  const [modFilter, setModFilter] = useState<string>('');

  const load = () => coreApi.listTasks(50, modFilter || undefined).then((r) => setTasks(r.tasks)).catch(() => {});

  useEffect(() => {
    load();
    const t = window.setInterval(load, 1500);
    return () => window.clearInterval(t);
  }, [modFilter]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-sm">全局任务中心（历史持久化）</h3>
            <select
              value={modFilter}
              onChange={(e) => setModFilter(e.target.value)}
              className="text-[11px] px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">全部模块</option>
              {WORK_MODULES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortName}
                </option>
              ))}
            </select>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 max-h-[65vh] overflow-y-auto space-y-2 text-xs">
          {tasks.length === 0 ? (
            <div className="py-10 text-center text-slate-400">暂无后台任务记录</div>
          ) : (
            tasks.map((t) => (
              <div key={t.task_id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium flex items-center gap-1.5 min-w-0">
                    {t.status === 'running' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-ocean-600 shrink-0" />
                    ) : t.status === 'paused' ? (
                      <Pause className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span className="truncate">{t.title}</span>
                    {t.status === 'paused' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 shrink-0">
                        已暂停
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-slate-400">{t.created_at}</span>
                    <span className="font-mono text-ocean-600 font-semibold">{t.progress_percent}%</span>
                  </div>
                </div>
                <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${t.status === 'failed' ? 'bg-red-500' : t.status === 'running' ? 'bg-ocean-600' : 'bg-emerald-500'}`}
                    style={{ width: `${Math.max(t.status === 'running' ? 4 : 0, t.progress_percent)}%` }}
                  />
                </div>
                {t.status === 'running' && t.items?.find((it) => it.status === 'running')?.message && (
                  <div className="text-[11px] text-slate-500 truncate">
                    {t.items.find((it) => it.status === 'running')?.message}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    成功 {t.success_count} / 失败 {t.failed_count} / 共 {t.total}
                  </span>
                  <div className="flex items-center gap-2">
                    {t.status === 'running' && (
                      <>
                        <button
                          onClick={() => coreApi.pauseTask(t.task_id).then(load)}
                          className="text-amber-600 hover:underline"
                        >
                          暂停
                        </button>
                        <button
                          onClick={() => coreApi.cancelTask(t.task_id).then(load)}
                          className="text-red-500 hover:underline"
                        >
                          取消
                        </button>
                      </>
                    )}
                    {t.status === 'paused' && (
                      <>
                        <button
                          onClick={() => coreApi.resumeTask(t.task_id).then(load)}
                          className="text-ocean-600 hover:underline font-medium"
                        >
                          继续
                        </button>
                        <button
                          onClick={() => coreApi.cancelTask(t.task_id).then(load)}
                          className="text-red-500 hover:underline"
                        >
                          取消
                        </button>
                      </>
                    )}
                    {t.can_retry && t.failed_count > 0 && (
                      <button
                        onClick={() => coreApi.retryFailedTask(t.task_id).then(load)}
                        className="text-amber-600 hover:underline font-medium"
                      >
                        重试失败项 ({t.failed_count})
                      </button>
                    )}
                    {t.output_files.length > 0 && (
                      <>
                        <button
                          onClick={() => coreApi.openFolder(t.output_files[0])}
                          className="text-ocean-600 hover:underline"
                        >
                          打开目录
                        </button>
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const v = e.target.value as ModuleId | '';
                            if (v) {
                              onRelayFiles(v, t.output_files);
                              onClose();
                            }
                          }}
                          className="text-[10px] px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          <option value="">发送到下一模块...</option>
                          {WORK_MODULES.map((m) => (
                            <option key={m.id} value={m.id}>
                              → {m.shortName}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   系统设置与 .feibak 备份 / 缓存清理中心 (S03)
   ========================================== */
export const SystemSettingsModal: React.FC<{
  onClose: () => void;
  onPrefsChanged: (defaultMod: string) => void;
}> = ({ onClose, onPrefsChanged }) => {
  const [stats, setStats] = useState<{
    data_dir: string;
    cache_bytes: number;
    total_bytes: number;
    seal_count: number;
    preset_count: number;
    preferences: { default_module: string; theme: string };
    ffmpeg: { available: boolean };
  } | null>(null);
  const [msg, setMsg] = useState('');

  const load = () => coreApi.systemStats().then(setStats).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm">系统设置与数据备份中心</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 text-xs">
          {stats && (
            <>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">数据目录</span>
                  <button
                    onClick={() => coreApi.openFolder(stats.data_dir)}
                    className="text-ocean-600 hover:underline truncate max-w-[260px]"
                    title={stats.data_dir}
                  >
                    {stats.data_dir}
                  </button>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">已存资产 / 占用</span>
                  <span>
                    {stats.seal_count} 枚印章 · {stats.preset_count} 个预设 ·{' '}
                    {(stats.total_bytes / 1024 / 1024).toFixed(2)} MB
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">共享 FFmpeg 引擎</span>
                  <span className={stats.ffmpeg.available ? 'text-emerald-600' : 'text-amber-600'}>
                    {stats.ffmpeg.available ? '已就绪（压缩与视频水印共用）' : '未检测到 bin/ffmpeg.exe'}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-slate-500 mb-1">启动软件时默认打开页面</label>
                <select
                  value={stats.preferences.default_module}
                  onChange={async (e) => {
                    const val = e.target.value;
                    await coreApi.savePrefs({ default_module: val });
                    onPrefsChanged(val);
                    load();
                    setMsg('已保存启动默认页设置');
                  }}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="dashboard">工作台首页（Dashboard）</option>
                  {WORK_MODULES.map((m) => (
                    <option key={m.id} value={m.id}>
                      直达：{m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <div>
                  <div className="font-medium">清理临时转换缓存</div>
                  <div className="text-[11px] text-slate-400">
                    当前缓存 {(stats.cache_bytes / 1024 / 1024).toFixed(2)} MB（不影响印章库与预设）
                  </div>
                </div>
                <button
                  onClick={async () => {
                    const r = await coreApi.clearCache();
                    setMsg(`已清理 ${(r.freed_bytes / 1024 / 1024).toFixed(2)} MB 临时缓存`);
                    load();
                  }}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 清理
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={coreApi.backupExportUrl()}
                  download
                  className="py-2 rounded-lg border border-ocean-500/40 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-300 flex items-center justify-center gap-1.5 font-medium hover:bg-ocean-100"
                >
                  <Download className="w-3.5 h-3.5" /> 导出 .feibak 备份
                </a>
                <label className="py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> 导入 .feibak 恢复
                  <input
                    type="file"
                    accept=".feibak,.zip"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const res = await coreApi.importBackup(f);
                      setMsg(`已恢复 ${res.restored_files} 个文件（当前共 ${res.seal_count} 枚印章）`);
                      load();
                    }}
                  />
                </label>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <div>
                  <div className="font-medium">导出诊断包</div>
                  <div className="text-[11px] text-slate-400">
                    遇到报错时导出，包含运行日志与环境信息（不含印章、密码等隐私）
                  </div>
                </div>
                <button
                  onClick={async () => {
                    try {
                      const r = await coreApi.exportDiagnostics();
                      setMsg(`诊断包已保存：${r.path}`);
                    } catch (err) {
                      setMsg(`导出失败：${(err as Error).message}`);
                    }
                  }}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <LifeBuoy className="w-3.5 h-3.5" /> 导出
                </button>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <div>
                  <div className="font-medium">重置各模块首次使用引导</div>
                  <div className="text-[11px] text-slate-400">
                    重置后，再次进入各模块时会重新弹出 3 步快速上手提示
                  </div>
                </div>
                <button
                  onClick={() => {
                    resetAllOnboarding();
                    setMsg('已重置新手引导，切换任意模块即可重新查看');
                  }}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> 重置
                </button>
              </div>
            </>
          )}
          {msg && <p className="text-emerald-600 text-center break-all">{msg}</p>}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   在线无缝更新弹窗
   ========================================== */
export const UpdateModal: React.FC<{
  info: UpdateCheckResult | null;
  onRefresh: (customUrl?: string) => Promise<void>;
  onClose: () => void;
}> = ({ info, onRefresh, onClose }) => {
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [serverUrl, setServerUrl] = useState(info?.server_url || 'http://103.45.143.208:19080');
  const [msg, setMsg] = useState('');
  const [isErr, setIsErr] = useState(false);
  const [savedPath, setSavedPath] = useState('');
  const [dlState, setDlState] = useState<{
    phase: string;
    downloaded_bytes: number;
    total_bytes: number;
    percent: number;
    speed_mb_s: number;
  } | null>(null);
  const dlPollRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dlPollRef.current) window.clearInterval(dlPollRef.current);
    };
  }, []);

  useEffect(() => {
    if (info?.server_url) setServerUrl(info.server_url);
  }, [info?.server_url]);

  const handleManualCheck = async (targetUrl?: string) => {
    const urlToUse = (targetUrl ?? serverUrl).trim();
    if (!urlToUse) {
      setIsErr(true);
      setMsg('请输入有效的更新服务器地址（例如 http://103.45.143.208:19080）');
      return;
    }
    setChecking(true);
    setIsErr(false);
    setMsg('正在保存更新服务器地址并检查最新版本...');
    try {
      await coreApi.savePrefs({ update_server_url: urlToUse });
      await onRefresh(urlToUse);
      setMsg('检查完成！已保存该更新服务器地址。');
    } catch (e: unknown) {
      setIsErr(true);
      setMsg(e instanceof Error ? e.message : '检查更新失败');
    } finally {
      setChecking(false);
    }
  };

  const handleApply = async (pkg: { url: string; sha256: string }) => {
    setBusy(true);
    setIsErr(false);
    setMsg('正在连接更新服务器准备下载...');
    try {
      const init = await coreApi.startUpdate(pkg.url, pkg.sha256);
      setDlState(init);
      if (dlPollRef.current) window.clearInterval(dlPollRef.current);
      dlPollRef.current = window.setInterval(async () => {
        try {
          const st = await coreApi.getUpdateStatus();
          setDlState(st);
          setMsg(st.message);
          if (st.saved_path) setSavedPath(st.saved_path);
          if (st.phase === 'done' || st.phase === 'error') {
            if (dlPollRef.current) window.clearInterval(dlPollRef.current);
            setBusy(false);
            setIsErr(st.phase === 'error');
            if (st.phase === 'done' && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
              // 主动优雅退出当前进程与引擎，释放文件锁交由独立静默更新脚本完成安装并自动拉起新版
              window.setTimeout(async () => {
                try {
                  const { invoke } = await import('@tauri-apps/api/core');
                  await invoke('force_exit_app');
                } catch {}
              }, 600);
            }
          }
        } catch {}
      }, 300);
    } catch (e: unknown) {
      setIsErr(true);
      setMsg(e instanceof Error ? e.message : '在线更新启动失败');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm">在线无缝更新 ({APP_VERSION})</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span>当前版本：{APP_VERSION}</span>
            <button
              disabled={checking}
              onClick={() => handleManualCheck()}
              className="text-ocean-600 hover:underline flex items-center gap-1 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} /> {checking ? '检查中...' : '手动检查更新'}
            </button>
          </div>

          {/* 手动配置更新服务器地址 */}
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>更新服务器地址</span>
              <button
                type="button"
                onClick={() => {
                  const defUrl = info?.default_server_url || 'http://103.45.143.208:19080';
                  setServerUrl(defUrl);
                  handleManualCheck(defUrl);
                }}
                className="text-ocean-600 hover:underline"
              >
                恢复默认
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleManualCheck()}
                placeholder="http://服务器IP:端口"
                className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px]"
              />
              <button
                disabled={checking}
                onClick={() => handleManualCheck()}
                className="px-2.5 py-1 rounded bg-ocean-600 text-white hover:bg-ocean-700 disabled:opacity-50 shrink-0"
              >
                保存并检查
              </button>
            </div>
          </div>
          {info?.has_update ? (
            <div className="p-3 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 space-y-2">
              <div className="font-semibold text-ocean-700 dark:text-blue-300">
                发现新版本：{info.latest_version}（{info.pub_date}）
              </div>
              <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">{info.notes || '包含多项性能优化与问题修复'}</p>
              <div className="flex gap-2 pt-1">
                {info.patch_package && (
                  <button
                    disabled={busy}
                    onClick={() => handleApply(info.patch_package!)}
                    className="flex-1 py-1.5 rounded bg-ocean-600 text-white hover:bg-ocean-700 disabled:opacity-50 font-medium"
                  >
                    {busy ? '正在下载并校验...' : `一键在线热更新 (${info.patch_package.size_mb || '~50'}MB)`}
                  </button>
                )}
                {info.full_installer && (
                  <button
                    disabled={busy}
                    onClick={() => handleApply(info.full_installer!)}
                    className="flex-1 py-1.5 rounded bg-ocean-600 text-white hover:bg-ocean-700 disabled:opacity-50 font-medium"
                  >
                    {busy ? '正在下载并校验安装包...' : `立即在线更新 · 全量安装包 (${info.full_installer.size_mb || '~175'}MB)`}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="py-6 text-center text-slate-400">
              {info?.reachable === false ? '当前处于离线模式或更新服务器暂不可达' : '当前已是最新版本！'}
            </div>
          )}
          {dlState && dlState.phase !== 'idle' && (
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-ocean-700 dark:text-blue-300">
                  {dlState.phase === 'downloading'
                    ? `下载速度：${dlState.speed_mb_s.toFixed(2)} MB/s`
                    : dlState.phase === 'installing'
                    ? '校验通过，正在全静默自动更新...'
                    : dlState.phase === 'done'
                    ? '更新已触发，即将自动重启'
                    : '下载异常'}
                </span>
                <span className="font-mono font-semibold text-ocean-600">{dlState.percent}%</span>
              </div>
              <div className="h-2 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${dlState.phase === 'error' ? 'bg-red-500' : 'bg-ocean-600'}`}
                  style={{ width: `${Math.max(dlState.phase === 'downloading' ? 3 : 0, dlState.percent)}%` }}
                />
              </div>
              {dlState.total_bytes > 0 && (
                <div className="text-[10px] text-slate-400 text-right font-mono">
                  {(dlState.downloaded_bytes / 1024 / 1024).toFixed(1)} MB / {(dlState.total_bytes / 1024 / 1024).toFixed(1)} MB
                </div>
              )}
            </div>
          )}
          {msg && (
            <div className="space-y-1.5">
              <p className={`text-[11px] break-all ${isErr ? 'text-red-500 font-medium' : 'text-emerald-600'}`}>{msg}</p>
              {savedPath && (
                <button onClick={() => coreApi.openFolder(savedPath)} className="text-[11px] text-ocean-600 hover:underline">
                  打开更新包所在目录
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   应用访问安全锁弹窗与全屏锁屏层
   ========================================== */
export const AppLockSettingsModal: React.FC<{
  status: AppLockStatus;
  onClose: () => void;
  onUpdated: (next: AppLockStatus) => void;
}> = ({ status, onClose, onUpdated }) => {
  const [enabled, setEnabled] = useState(status.enabled);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [autoMin, setAutoMin] = useState(status.auto_lock_minutes || 0);
  const [err, setErr] = useState('');

  const handleSave = async () => {
    setErr('');
    if (enabled && (!status.enabled || newPwd)) {
      if (newPwd.length < 4) return setErr('锁定密码至少需要 4 位字符');
      if (newPwd !== confirmPwd) return setErr('两次输入的密码不一致');
    }
    try {
      const next = await coreApi.setLockConfig({
        enabled,
        new_password: newPwd,
        current_password: currentPwd,
        auto_lock_minutes: autoMin,
      });
      onUpdated(next);
      onClose();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : '保存失败');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-ocean-600" /> 应用访问安全锁
          </h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 text-xs">
          <label className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 cursor-pointer">
            <span className="font-medium">启用密码锁（保护印章库与本地隐私）</span>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="w-4 h-4 accent-ocean-600" />
          </label>
          {status.enabled && (
            <input type="password" value={currentPwd} onChange={(e) => setCurrentPwd(e.target.value)} placeholder="原锁定密码（必填）" className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          )}
          {enabled && (
            <>
              <input type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder={status.enabled ? '新密码（留空不变）' : '设置锁定密码（至少4位）'} className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              <input type="password" value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} placeholder="确认新密码" className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              <select value={autoMin} onChange={(e) => setAutoMin(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value={0}>无操作自动锁屏：关闭</option>
                <option value={5}>5 分钟无操作自动锁屏</option>
                <option value={15}>15 分钟无操作自动锁屏</option>
                <option value={30}>30 分钟无操作自动锁屏</option>
              </select>
            </>
          )}
          {err && <p className="text-red-500">{err}</p>}
        </div>
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded text-xs border border-slate-300 dark:border-slate-700">取消</button>
          <button onClick={handleSave} className="px-4 py-1.5 rounded text-xs bg-ocean-600 text-white font-medium">保存</button>
        </div>
      </div>
    </div>
  );
};

export const LockScreenOverlay: React.FC<{ onUnlocked: () => void }> = ({ onUnlocked }) => {
  const [pwd, setPwd] = useState('');
  const [msg, setMsg] = useState('');
  const handleUnlock = async () => {
    const r = await coreApi.verifyLock(pwd).catch(() => ({ ok: false, message: '引擎未就绪' }));
    if (r.ok) onUnlocked();
    else {
      setMsg(r.message);
      setPwd('');
    }
  };
  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-sm p-6 text-center space-y-4">
        <img src={APP_LOGO_DATA_URI} alt="飞鸥办公助手" className="w-14 h-14 mx-auto rounded-2xl shadow-lg object-contain" />
        <div>
          <h2 className="text-base font-bold">{APP_NAME} 已安全锁定</h2>
          <p className="text-xs text-slate-400 mt-1">{APP_VERSION}{APP_AUTHOR ? ` · ${APP_AUTHOR}` : ''}</p>
        </div>
        <div className="relative">
          <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="password" autoFocus value={pwd} onChange={(e) => setPwd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleUnlock()} placeholder="输入访问密码..." className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>
        {msg && <p className="text-xs text-red-500">{msg}</p>}
        <button onClick={handleUnlock} className="w-full py-2 rounded-lg bg-ocean-600 hover:bg-ocean-700 text-white text-sm font-medium">解锁进入飞鸥工作台</button>
      </div>
    </div>
  );
};
