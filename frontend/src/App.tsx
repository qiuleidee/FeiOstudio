import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Calculator,
  CloudDownload,
  Droplets,
  FileArchive,
  FileText,
  FolderCog,
  Home,
  Lock,
  Moon,
  Printer,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  Stamp,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { APP_LOGO_DATA_URI } from './assets/appLogo';
import { coreApi } from './api/client';
import {
  AppLockSettingsModal,
  LockScreenOverlay,
  SystemSettingsModal,
  TaskCenterModal,
  UpdateModal,
} from './components/CommonUI';
import { GuideHelpButton, ModuleOnboarding } from './components/ModuleOnboarding';
import { QuickSearchModal } from './components/QuickSearchModal';
import { CompressorPage } from './pages/CompressorPage';
import { DashboardPage } from './pages/DashboardPage';
import { DocToolsPage } from './pages/DocToolsPage';
import { FileHubPage } from './pages/FileHubPage';
import { FinanceCalcPage } from './pages/FinanceCalcPage';
import { ImageHubPage } from './pages/ImageHubPage';
import { InvoicePage } from './pages/InvoicePage';
import { SealPage } from './pages/SealPage';
import { WatermarkPage } from './pages/WatermarkPage';
import {
  APP_AUTHOR,
  APP_NAME,
  APP_TITLE,
  APP_VERSION,
  filterFilesForModule,
  WORK_MODULES,
  type AppLockStatus,
  type ModuleId,
  type RelayPayload,
  type SubTabRequest,
  type UpdateCheckResult,
} from './types/common';

const NAV_ITEMS: { id: ModuleId; label: string; tip: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: '工作台', tip: '工作台首页与全局速搜', icon: <Home className="w-4 h-4" /> },
  { id: 'seal', label: '骑缝签章', tip: '骑缝与电子签章', icon: <Stamp className="w-4 h-4" /> },
  { id: 'whiteboard', label: '白板图像', tip: '白板扫描 · 拼图证件 · 格式图标', icon: <ScanLine className="w-4 h-4" /> },
  { id: 'metadata', label: '文件工具', tip: '属性脱敏 · 批量改名 · 压缩包箱', icon: <FolderCog className="w-4 h-4" /> },
  { id: 'invoice', label: '发票打印', tip: '电子发票 A4 拼版打印', icon: <Printer className="w-4 h-4" /> },
  { id: 'compressor', label: '全能压缩', tip: 'PDF / 视频 / 图片 / Office 压缩', icon: <FileArchive className="w-4 h-4" /> },
  { id: 'watermark', label: '批量水印', tip: '图片 / 视频 / PDF 多图层水印', icon: <Droplets className="w-4 h-4" /> },
  { id: 'doctools', label: '文档工具', tip: 'PDF整理 · 格式互转 · 提取表格 · 文档比对 · 信息提取 · 文本清洗', icon: <FileText className="w-4 h-4" /> },
  { id: 'finance', label: '财税速算', tip: '发票税点 · 金额大写 · 报价利润 · 违约分期 · 个税薪酬 · 工期换算', icon: <Calculator className="w-4 h-4" /> },
];

export default function App() {
  const [activeMod, setActiveMod] = useState<ModuleId>('dashboard');
  const [dark, setDark] = useState(false);
  const [backendOk, setBackendOk] = useState(false);
  const [activeTaskCount, setActiveTaskCount] = useState(0);
  const [activeProgress, setActiveProgress] = useState(0);
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  const [lockStatus, setLockStatus] = useState<AppLockStatus>({ enabled: false, auto_lock_minutes: 0 });
  const [isLocked, setIsLocked] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);

  const [showTasks, setShowTasks] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLockCfg, setShowLockCfg] = useState(false);
  const [showUpdate, setShowUpdate] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [guideTick, setGuideTick] = useState(0);
  const [subTabReqs, setSubTabReqs] = useState<Partial<Record<ModuleId, SubTabRequest>>>({});

  const handleJumpTo = useCallback((mod: ModuleId, subTab?: string) => {
    setActiveMod(mod);
    if (subTab) {
      setSubTabReqs((prev) => ({ ...prev, [mod]: { tab: subTab, tick: Date.now() } }));
    }
  }, []);

  // 跨模块一键流转总线 + 温和提示条
  const [relay, setRelay] = useState<RelayPayload | null>(null);
  const [toast, setToast] = useState('');
  const initDoneRef = useRef(false);
  const lastActRef = useRef(Date.now());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    document.title = APP_AUTHOR ? `${APP_TITLE} ${APP_VERSION} (${APP_AUTHOR})` : `${APP_TITLE} ${APP_VERSION}`;
  }, []);

  const showNotice = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 4000);
  };

  // 核心跨模块流转函数
  const handleRelayFiles = useCallback((target: ModuleId, files: string[]) => {
    const accepted = filterFilesForModule(files, target);
    const meta = WORK_MODULES.find((m) => m.id === target);
    if (accepted.length === 0) {
      showNotice(`当前产出文件格式与「${meta?.name || target}」不兼容，已跳过流转`);
      return;
    }
    setActiveMod(target);
    setRelay({ id: Date.now(), target, files: accepted, fromModule: activeMod });
    showNotice(`已将 ${accepted.length} 个文件送入「${meta?.name}」待处理队列`);
  }, [activeMod]);

  // 高频探活 + 自动拉取初始化配置、安全锁与静默检测更新
  const checkUpdateNow = useCallback(async (customUrl?: string) => {
    const r = await coreApi.checkUpdate(customUrl).catch(() => null);
    if (r) setUpdateInfo(r);
  }, []);

  useEffect(() => {
    let mounted = true;
    const probe = async () => {
      try {
        const h = await coreApi.health();
        if (!mounted) return;
        setBackendOk(true);
        setActiveTaskCount(h.active_tasks || 0);
        setActiveProgress(h.active_progress || 0);
        if (!initDoneRef.current) {
          initDoneRef.current = true;
          const [lk, stats] = await Promise.all([
            coreApi.getLockStatus().catch(() => ({ enabled: false, auto_lock_minutes: 0 })),
            coreApi.systemStats().catch(() => null),
          ]);
          setLockStatus(lk);
          if (lk.enabled) setIsLocked(true);
          if (stats?.preferences?.default_module) {
            setActiveMod(stats.preferences.default_module as ModuleId);
          }
          checkUpdateNow();
        }
      } catch {
        if (mounted) setBackendOk(false);
      }
    };
    probe();
    const fast = window.setInterval(probe, 700);
    const stopFast = window.setTimeout(() => window.clearInterval(fast), 12000);
    const slow = window.setInterval(probe, 4000);
    return () => {
      mounted = false;
      window.clearInterval(fast);
      window.clearTimeout(stopFast);
      window.clearInterval(slow);
    };
  }, [checkUpdateNow]);

  // 全局快捷键 Ctrl+1~8 切模块、Ctrl+K 功能速搜、Ctrl+L 锁屏
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      lastActRef.current = Date.now();
      if (e.ctrlKey && e.key >= '1' && e.key <= '8') {
        e.preventDefault();
        const mod = WORK_MODULES[Number(e.key) - 1];
        if (mod) setActiveMod(mod.id);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearch((s) => !s);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'l' && lockStatus.enabled) {
        e.preventDefault();
        setIsLocked(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lockStatus.enabled]);

  // 无操作自动锁屏
  useEffect(() => {
    if (!lockStatus.enabled || lockStatus.auto_lock_minutes <= 0 || isLocked) return;
    const bump = () => { lastActRef.current = Date.now(); };
    window.addEventListener('mousemove', bump);
    const t = window.setInterval(() => {
      if (Date.now() - lastActRef.current >= lockStatus.auto_lock_minutes * 60000) setIsLocked(true);
    }, 10000);
    return () => {
      window.removeEventListener('mousemove', bump);
      window.clearInterval(t);
    };
  }, [lockStatus, isLocked]);

  // Tauri 窗口关闭二次确认拦截（防止误触直接关闭）
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          unlisten = await getCurrentWindow().onCloseRequested((ev) => {
            ev.preventDefault();
            setShowExitConfirm(true);
          });
        } catch {}
      }
    })();
    return () => { if (unlisten) unlisten(); };
  }, []);

  const confirmExitApp = async () => {
    setShowExitConfirm(false);
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('force_exit_app');
        return;
      } catch {}
    }
    window.close();
  };

  // Tauri 原生全局拖拽路由
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
          const { getCurrentWebview } = await import('@tauri-apps/api/webview');
          unlisten = await getCurrentWebview().onDragDropEvent((ev) => {
            if (ev.payload.type === 'drop' && ev.payload.paths?.length) {
              const target = activeMod === 'dashboard' ? 'seal' : activeMod;
              handleRelayFiles(target, ev.payload.paths);
            }
          });
        } catch {}
      }
    })();
    return () => { if (unlisten) unlisten(); };
  }, [activeMod, handleRelayFiles]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* 顶部全局栏 (44px) */}
      <header className="h-11 px-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <img src={APP_LOGO_DATA_URI} alt="飞鸥办公助手" className="w-7 h-7 rounded-lg shadow-xs object-contain" />
          <span className="font-bold text-sm tracking-tight">{APP_NAME}</span>
          <span className="text-xs text-slate-500 hidden sm:inline">{APP_TITLE}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-300 font-mono font-semibold">
            {APP_VERSION}
          </span>
          {APP_AUTHOR && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-medium">
              {APP_AUTHOR}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <button
            onClick={() => setShowSearch(true)}
            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-ocean-500 text-slate-500 flex items-center gap-1.5"
            title="快速搜索任意功能 (Ctrl+K)"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden md:inline">搜功能</span>
            <kbd className="text-[10px] px-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">Ctrl+K</kbd>
          </button>
          {updateInfo?.has_update && (
            <button
              onClick={() => setShowUpdate(true)}
              className="px-2 py-1 rounded-full bg-ocean-600 text-white text-[11px] flex items-center gap-1 animate-pulse"
            >
              <CloudDownload className="w-3.5 h-3.5" /> 新版本 {updateInfo.latest_version}
            </button>
          )}
          <button
            onClick={() => setShowTasks(true)}
            className="px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
            title="全局任务中心"
          >
            <Activity className={`w-3.5 h-3.5 ${activeTaskCount > 0 ? 'text-ocean-600 animate-pulse' : ''}`} />
            <span>
              任务{activeTaskCount > 0 ? `(${activeTaskCount} · ${activeProgress}%)` : ''}
            </span>
          </button>
          <button
            onClick={() => setShowLockCfg(true)}
            className={`px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 ${lockStatus.enabled ? 'text-emerald-600 font-medium' : ''}`}
          >
            <ShieldCheck className="w-3.5 h-3.5" /> 安全锁
          </button>
          {lockStatus.enabled && (
            <button onClick={() => setIsLocked(true)} className="p-1.5 rounded-md text-amber-600 hover:bg-amber-50" title="立即锁屏 (Ctrl+L)">
              <Lock className="w-3.5 h-3.5" />
            </button>
          )}
          <button onClick={() => setShowUpdate(true)} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800" title="检查在线更新">
            <CloudDownload className="w-3.5 h-3.5" />
          </button>
          <GuideHelpButton visible={activeMod !== 'dashboard'} onClick={() => setGuideTick((t) => t + 1)} />
          <button onClick={() => setShowSettings(true)} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800" title="系统设置与备份">
            <Settings className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setDark((d) => !d)} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800" title="深浅主题">
            {dark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <div className={`px-2 py-0.5 rounded-full text-[10px] flex items-center gap-1 ${backendOk ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40' : 'bg-red-50 text-red-600'}`}>
            {backendOk ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            <span>{backendOk ? '引擎就绪' : '连接中'}</span>
          </div>
        </div>
      </header>

      {/* 流转温和提示条 */}
      {toast && (
        <div className="px-4 py-1.5 bg-ocean-600 text-white text-xs text-center font-medium shrink-0">
          {toast}
        </div>
      )}

      {/* 主体：左侧 56px 垂直导航栏 + 当前激活模块 */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <nav className="w-[62px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-2 flex flex-col items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const active = activeMod === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveMod(item.id)}
                title={item.tip}
                className={`w-13 px-1 py-1.5 rounded-xl flex flex-col items-center gap-1 transition-colors ${
                  active
                    ? 'bg-ocean-50 dark:bg-ocean-600/20 text-ocean-600 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                <span className="text-[10px] leading-none whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* 保活挂载核心工作区（切换模块保留状态不丢失） */}
        <div className="flex-1 min-w-0 flex overflow-hidden">
          {activeMod === 'dashboard' && (
            <DashboardPage
              onNavigate={handleJumpTo}
              onOpenSearch={() => setShowSearch(true)}
              onOpenTasks={() => setShowTasks(true)}
              onOpenSettings={() => setShowSettings(true)}
              onSmartRouteFiles={(fs, t) => handleRelayFiles(t || 'seal', fs)}
            />
          )}
          <div className={activeMod === 'seal' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <SealPage incomingRelay={relay} onRelayFiles={handleRelayFiles} />
          </div>
          <div className={activeMod === 'whiteboard' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <ImageHubPage incomingRelay={relay} onRelayFiles={handleRelayFiles} subTabReq={subTabReqs.whiteboard} />
          </div>
          <div className={activeMod === 'metadata' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <FileHubPage incomingRelay={relay} onRelayFiles={handleRelayFiles} subTabReq={subTabReqs.metadata} />
          </div>
          <div className={activeMod === 'invoice' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <InvoicePage incomingRelay={relay} onRelayFiles={handleRelayFiles} />
          </div>
          <div className={activeMod === 'compressor' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <CompressorPage incomingRelay={relay} onRelayFiles={handleRelayFiles} />
          </div>
          <div className={activeMod === 'watermark' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <WatermarkPage incomingRelay={relay} onRelayFiles={handleRelayFiles} engineOnline={backendOk} />
          </div>
          <div className={activeMod === 'doctools' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <DocToolsPage incomingRelay={relay} onRelayFiles={handleRelayFiles} subTabReq={subTabReqs.doctools} />
          </div>
          <div className={activeMod === 'finance' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <FinanceCalcPage subTabReq={subTabReqs.finance} />
          </div>
        </div>
      </div>

      {/* 全局弹窗 */}
      {showTasks && <TaskCenterModal onClose={() => setShowTasks(false)} onRelayFiles={handleRelayFiles} />}
      {showSettings && <SystemSettingsModal onClose={() => setShowSettings(false)} onPrefsChanged={() => {}} />}
      {showLockCfg && <AppLockSettingsModal status={lockStatus} onClose={() => setShowLockCfg(false)} onUpdated={setLockStatus} />}
      {showUpdate && <UpdateModal info={updateInfo} onRefresh={checkUpdateNow} onClose={() => setShowUpdate(false)} />}
      {showSearch && <QuickSearchModal onClose={() => setShowSearch(false)} onJump={handleJumpTo} />}
      <ModuleOnboarding moduleId={activeMod} forceOpenTick={guideTick} />
      {isLocked && <LockScreenOverlay onUnlocked={() => { lastActRef.current = Date.now(); setIsLocked(false); }} />}

      {/* 退出软件二次确认弹窗 */}
      {showExitConfirm && (
        <div className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <img src={APP_LOGO_DATA_URI} alt="" className="w-5 h-5 rounded object-contain" />
              <h3 className="font-semibold text-sm">确认退出飞鸥办公助手</h3>
            </div>
            <div className="p-4 text-xs space-y-2 text-slate-600 dark:text-slate-300">
              <p>确定要关闭并退出飞鸥办公助手吗？</p>
              {activeTaskCount > 0 && (
                <p className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  注意：当前仍有 {activeTaskCount} 个后台任务正在执行（进度 {activeProgress}%），立即退出将会中止任务。
                </p>
              )}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 text-xs">
              <button
                onClick={() => setShowExitConfirm(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                onClick={confirmExitApp}
                className="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
              >
                确认退出
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
