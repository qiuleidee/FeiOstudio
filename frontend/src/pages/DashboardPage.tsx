import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Clock,
  Droplets,
  FileArchive,
  FileText,
  FolderCog,
  FolderOpen,
  HardDrive,
  Loader2,
  Printer,
  ScanLine,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { coreApi, pickNativeFiles } from '../api/client';
import { WORK_MODULES, type GlobalTaskRecord, type ModuleId } from '../types/common';

const FAV_KEY = 'feio_dashboard_favs_v1';

interface FavItem {
  moduleId: ModuleId;
  subTab: string;
  label: string;
}

const DEFAULT_FAVS: FavItem[] = [
  { moduleId: 'finance', subTab: 'tax', label: '发票税点' },
  { moduleId: 'doctools', subTab: 'pdf_org', label: 'PDF整理' },
  { moduleId: 'seal', subTab: 'seal', label: '骑缝签章' },
  { moduleId: 'whiteboard', subTab: 'scan', label: '白板扫描' },
  { moduleId: 'doctools', subTab: 'compare', label: '文档比对' },
  { moduleId: 'compressor', subTab: 'pdf', label: '全能压缩' },
];

const ICON_MAP: Record<string, React.ReactNode> = {
  seal: <Stamp className="w-4 h-4 text-red-600" />,
  whiteboard: <ScanLine className="w-4 h-4 text-blue-600" />,
  metadata: <FolderCog className="w-4 h-4 text-emerald-600" />,
  invoice: <Printer className="w-4 h-4 text-violet-600" />,
  compressor: <FileArchive className="w-4 h-4 text-amber-600" />,
  watermark: <Droplets className="w-4 h-4 text-cyan-600" />,
  doctools: <FileText className="w-4 h-4 text-indigo-600" />,
  finance: <Calculator className="w-4 h-4 text-rose-600" />,
};

const BG_MAP: Record<string, string> = {
  seal: 'bg-red-50 dark:bg-red-950/40',
  whiteboard: 'bg-blue-50 dark:bg-blue-950/40',
  metadata: 'bg-emerald-50 dark:bg-emerald-950/40',
  invoice: 'bg-violet-50 dark:bg-violet-950/40',
  compressor: 'bg-amber-50 dark:bg-amber-950/40',
  watermark: 'bg-cyan-50 dark:bg-cyan-950/40',
  doctools: 'bg-indigo-50 dark:bg-indigo-950/40',
  finance: 'bg-rose-50 dark:bg-rose-950/40',
};

function greetingText(): string {
  const h = new Date().getHours();
  if (h < 12) return '上午好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

function shortTime(ts: string): string {
  if (!ts) return '';
  const today = new Date().toISOString().slice(0, 10);
  if (ts.startsWith(today)) return ts.slice(11, 16);
  return ts.slice(5, 16);
}

export const DashboardPage: React.FC<{
  onNavigate: (mod: ModuleId, subTab?: string) => void;
  onOpenSearch?: () => void;
  onOpenTasks?: () => void;
  onOpenSettings?: () => void;
  onSmartRouteFiles: (files: string[], target?: ModuleId) => void;
}> = ({ onNavigate, onOpenTasks, onOpenSettings, onSmartRouteFiles }) => {
  const [pickedFiles, setPickedFiles] = useState<string[]>([]);
  const [recentTasks, setRecentTasks] = useState<GlobalTaskRecord[]>([]);
  const [stats, setStats] = useState<{
    cache_bytes: number;
    seal_count: number;
    preset_count: number;
    ffmpeg: { available: boolean };
  } | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [tip, setTip] = useState('');

  // 自定义 6 格常用直达
  const [favs, setFavs] = useState<FavItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FAV_KEY) || 'null');
      return Array.isArray(saved) && saved.length > 0 ? saved.slice(0, 6) : DEFAULT_FAVS;
    } catch {
      return DEFAULT_FAVS;
    }
  });
  const [showFavEditor, setShowFavEditor] = useState(false);

  const allSubOptions = useMemo<FavItem[]>(() => {
    const out: FavItem[] = [];
    for (const m of WORK_MODULES) {
      for (const s of m.subTools || []) {
        out.push({ moduleId: m.id, subTab: s.id, label: s.label });
      }
    }
    return out;
  }, []);

  const refreshData = () => {
    coreApi.listTasks(6).then((r) => setRecentTasks(r.tasks || [])).catch(() => {});
    coreApi.systemStats().then((s) => setStats(s)).catch(() => {});
  };

  useEffect(() => {
    refreshData();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(favs));
    } catch {}
  }, [favs]);

  const handlePick = async () => {
    const res = await pickNativeFiles(undefined, false, '选择任意办公文档、图片、发票或视频');
    if (res && res.length > 0) setPickedFiles(res);
  };

  const toggleFav = (item: FavItem) => {
    const key = `${item.moduleId}:${item.subTab}`;
    const exists = favs.some((f) => `${f.moduleId}:${f.subTab}` === key);
    if (exists) {
      if (favs.length <= 1) return;
      setFavs((prev) => prev.filter((f) => `${f.moduleId}:${f.subTab}` !== key));
    } else if (favs.length < 6) {
      setFavs((prev) => [...prev, item]);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-3.5 bg-slate-50 dark:bg-slate-950">
      <div className="h-full max-w-[1440px] mx-auto flex flex-col gap-3.5">
        {/* 1. 顶部融合指挥栏（轻海洋蓝微渐变 + 智能拖放分发） */}
        <div className="rounded-2xl border border-ocean-500/20 bg-gradient-to-r from-ocean-50/90 via-white to-blue-50/60 dark:from-ocean-950/40 dark:via-slate-900 dark:to-slate-900 px-4 py-3 flex items-center justify-between gap-4 shadow-xs shrink-0 flex-wrap">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-ocean-600 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {greetingText()}，欢迎回到飞鸥工作台
              </h2>
            </div>
            <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
              <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                已存 <b className="text-slate-700 dark:text-slate-200">{stats?.seal_count ?? 0}</b> 枚印章
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                历史任务 <b className="text-slate-700 dark:text-slate-200">{recentTasks.length}</b> 条
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-900 inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> 100% 本地离线 · 数据不出本机
              </span>
            </div>
          </div>

          <div
            onClick={handlePick}
            className="cursor-pointer rounded-xl border border-dashed border-ocean-500/50 bg-white/90 dark:bg-slate-950/70 hover:border-ocean-600 hover:bg-ocean-50/40 dark:hover:bg-ocean-900/20 transition-all px-3.5 py-2 flex items-center gap-3 shrink-0"
          >
            <UploadCloud className="w-5 h-5 text-ocean-600 shrink-0" />
            <div className="text-left">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">拖入任意 PDF / Word / 图片 / 视频 / ZIP</div>
              <div className="text-[10px] text-slate-400">直接拖入窗口或点击选择文件一键分发</div>
            </div>
            <button
              type="button"
              className="px-3 py-1.5 rounded-lg bg-ocean-600 hover:bg-ocean-700 text-white text-xs font-medium shrink-0"
            >
              选择文件分发
            </button>
          </div>
        </div>

        {/* 选中文件后的智能分发条 */}
        {pickedFiles.length > 0 && (
          <div className="px-3.5 py-2.5 rounded-xl bg-ocean-50 dark:bg-ocean-600/20 border border-ocean-500/30 flex items-center justify-between gap-2 flex-wrap text-xs shrink-0">
            <span className="font-medium text-ocean-700 dark:text-blue-200">
              已选择 {pickedFiles.length} 个文件，请选择送入模块：
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {WORK_MODULES.filter((m) => m.id !== 'finance').map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    onSmartRouteFiles(pickedFiles, m.id);
                    setPickedFiles([]);
                  }}
                  className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-ocean-500/40 hover:bg-ocean-600 hover:text-white transition-colors"
                >
                  {m.shortName}
                </button>
              ))}
              <button onClick={() => setPickedFiles([])} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 2. 主体 7:3 现代 Bento 黄金双栏 */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3.5 pb-1">
          {/* 左侧主工作区 (~70%) */}
          <div className="flex-1 min-w-0 flex flex-col gap-3.5">
            {/* 区域 A：我的常用直达（6 格自定义磁贴） */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">我的常用直达</h3>
                <button
                  onClick={() => setShowFavEditor(true)}
                  className="text-[11px] text-ocean-600 hover:underline flex items-center gap-1"
                >
                  <SlidersHorizontal className="w-3 h-3" /> 自定义
                </button>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {favs.map((f) => (
                  <button
                    key={`${f.moduleId}:${f.subTab}`}
                    onClick={() => onNavigate(f.moduleId, f.subTab)}
                    className="group p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-ocean-500 hover:shadow-sm transition-all flex items-center gap-2 text-left min-w-0"
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${BG_MAP[f.moduleId]}`}>
                      {ICON_MAP[f.moduleId]}
                    </div>
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200 group-hover:text-ocean-600 truncate">
                      {f.label}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* 区域 B：八大功能工作台（统一等高、严格对齐的 4x2 精致网格） */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">八大核心功能工作台</h3>
                <span className="text-[11px] text-slate-400">支持 Ctrl+1~8 快捷切换</span>
              </div>
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
                {WORK_MODULES.map((m, idx) => {
                  const subs = m.subTools || [];
                  const multiSub = subs.length > 1;
                  const visibleSubs = subs.slice(0, 3);
                  const extraCount = subs.length - visibleSubs.length;
                  return (
                    <div
                      key={m.id}
                      onClick={() => onNavigate(m.id)}
                      className="group cursor-pointer rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-ocean-500 hover:shadow-md transition-all p-3 flex flex-col gap-2 min-w-0"
                    >
                      {/* 顶部行：图标 + 4字模块名 + 快捷键 */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${BG_MAP[m.id]}`}>
                            {ICON_MAP[m.id]}
                          </div>
                          <span className="font-bold text-xs text-slate-800 dark:text-slate-100 group-hover:text-ocean-600 truncate">
                            {m.shortName}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">Ctrl+{idx + 1}</span>
                      </div>

                      {/* 中部：固定 2 行简洁说明 */}
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2 min-h-[2.6em]">
                        {m.desc}
                      </p>

                      {/* 底部：统一单行入口（绝不折两行、绝不撕裂空白） */}
                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-1 overflow-hidden">
                        {multiSub ? (
                          <>
                            {visibleSubs.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onNavigate(m.id, s.id);
                                }}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-ocean-600 hover:text-white text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap truncate"
                              >
                                {s.label}
                              </button>
                            ))}
                            {extraCount > 0 && (
                              <span className="text-[10px] text-slate-400 ml-auto shrink-0">+{extraCount}</span>
                            )}
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400 group-hover:text-ocean-600 flex items-center gap-0.5 transition-colors">
                            进入工作台 <ArrowRight className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 区域 C：常用办公场景流水线（3 张横向场景卡） */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">常用办公场景流水线</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                {[
                  {
                    title: '标书交付一条龙',
                    steps: ['白板扫描', '骑缝签章', '属性脱敏', 'PDF压缩'],
                    mod: 'whiteboard' as ModuleId,
                    sub: 'scan',
                  },
                  {
                    title: '合同核对与签发',
                    steps: ['文档比对', 'PDF整理', '骑缝签章'],
                    mod: 'doctools' as ModuleId,
                    sub: 'compare',
                  },
                  {
                    title: '发票报销与核税',
                    steps: ['发票打印', '税点速算', '批量水印'],
                    mod: 'invoice' as ModuleId,
                    sub: undefined,
                  },
                ].map((sc) => (
                  <div
                    key={sc.title}
                    onClick={() => onNavigate(sc.mod, sc.sub)}
                    className="cursor-pointer px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-ocean-500 transition-all space-y-1.5"
                  >
                    <div className="font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-between">
                      <span>{sc.title}</span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                    <div className="flex items-center gap-1 flex-wrap text-[10px] text-slate-500">
                      {sc.steps.map((st, idx) => (
                        <React.Fragment key={st}>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {st}
                          </span>
                          {idx < sc.steps.length - 1 && <ArrowRight className="w-2.5 h-2.5 text-slate-400 shrink-0" />}
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* 右侧动态信息栏 (~30%) */}
          <aside className="w-full lg:w-[300px] shrink-0 flex flex-col gap-3.5">
            {/* 卡片 1：最近处理动态（直连 D1 持久化历史） */}
            <div className="flex-1 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden min-h-[240px]">
              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-ocean-600" /> 最近处理动态
                </span>
                {onOpenTasks && (
                  <button onClick={onOpenTasks} className="text-[11px] text-ocean-600 hover:underline">
                    查看全部
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {recentTasks.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center py-10 px-4 text-center text-slate-400 gap-1">
                    <span>暂无最近处理记录</span>
                    <span className="text-[11px]">处理完的文档会自动记录在此，支持一键定位目录</span>
                  </div>
                ) : (
                  recentTasks.map((t) => (
                    <div key={t.task_id} className="px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 flex items-center justify-between gap-2 group">
                      <div className="flex items-center gap-2 min-w-0">
                        {t.status === 'running' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-ocean-600 shrink-0" />
                        ) : t.status === 'failed' ? (
                          <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-700 dark:text-slate-200 truncate" title={t.title}>
                            {t.title}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {shortTime(t.created_at)} · 成功 {t.success_count}/{t.total}
                          </div>
                        </div>
                      </div>
                      {t.output_files?.[0] && (
                        <button
                          title="打开输出目录"
                          onClick={() => coreApi.openFolder(t.output_files[0])}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-ocean-600 hover:bg-ocean-50 dark:hover:bg-ocean-900/30 shrink-0"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 卡片 2：本机资产与健康体检 */}
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-ocean-600" /> 本机资产与健康
                </span>
                {onOpenSettings && (
                  <button onClick={onOpenSettings} className="text-[11px] text-slate-400 hover:text-ocean-600 flex items-center gap-0.5">
                    <Settings className="w-3 h-3" /> 设置
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400">电子印章库</div>
                  <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">{stats?.seal_count ?? 0} 枚</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400">自定义预设</div>
                  <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">{stats?.preset_count ?? 0} 个</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-400">临时缓存</div>
                    <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5 font-mono">
                      {((stats?.cache_bytes ?? 0) / 1024 / 1024).toFixed(1)} MB
                    </div>
                  </div>
                  <button
                    disabled={cleaning}
                    title="一键清理临时缓存"
                    onClick={async () => {
                      setCleaning(true);
                      try {
                        const r = await coreApi.clearCache();
                        setTip(`已清理 ${(r.freed_bytes / 1024 / 1024).toFixed(1)} MB 缓存`);
                        refreshData();
                        window.setTimeout(() => setTip(''), 2500);
                      } finally {
                        setCleaning(false);
                      }
                    }}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-ocean-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400">FFmpeg 引擎</div>
                  <div className={`font-bold mt-0.5 ${stats?.ffmpeg?.available ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {stats?.ffmpeg?.available ? '已就绪' : '未就绪'}
                  </div>
                </div>
              </div>
              {tip && <div className="text-[11px] text-emerald-600 text-center">{tip}</div>}
            </div>
          </aside>
        </div>
      </div>

      {/* 自定义常用直达弹窗 */}
      {showFavEditor && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setShowFavEditor(false)}>
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-lg overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-bold text-sm">自定义「我的常用直达」（已选 {favs.length} / 6）</span>
              <button onClick={() => setShowFavEditor(false)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 flex flex-wrap gap-2 text-xs max-h-[55vh] overflow-y-auto">
              {allSubOptions.map((opt) => {
                const key = `${opt.moduleId}:${opt.subTab}`;
                const picked = favs.some((f) => `${f.moduleId}:${f.subTab}` === key);
                return (
                  <button
                    key={key}
                    onClick={() => toggleFav(opt)}
                    className={`px-3 py-1.5 rounded-lg border transition-colors ${
                      picked
                        ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-200 font-medium'
                        : 'border-slate-200 dark:border-slate-700 hover:border-ocean-400'
                    }`}
                  >
                    {picked ? '★ ' : '+ '}{opt.label}
                  </button>
                );
              })}
            </div>
            <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <button onClick={() => setFavs(DEFAULT_FAVS)} className="text-slate-400 hover:text-ocean-600">恢复默认 6 项</button>
              <button onClick={() => setShowFavEditor(false)} className="px-4 py-1.5 rounded-lg bg-ocean-600 text-white font-medium">完成</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
