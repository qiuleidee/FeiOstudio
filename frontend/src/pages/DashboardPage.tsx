import React, { useState } from 'react';
import {
  ArrowRight,
  Droplets,
  FileArchive,
  Printer,
  ScanLine,
  ShieldAlert,
  Stamp,
  UploadCloud,
} from 'lucide-react';
import { pickNativeFiles } from '../api/client';
import { WORK_MODULES, type ModuleId } from '../types/common';

const ICON_MAP: Record<string, React.ReactNode> = {
  seal: <Stamp className="w-5 h-5 text-red-600" />,
  whiteboard: <ScanLine className="w-5 h-5 text-blue-600" />,
  metadata: <ShieldAlert className="w-5 h-5 text-emerald-600" />,
  invoice: <Printer className="w-5 h-5 text-violet-600" />,
  compressor: <FileArchive className="w-5 h-5 text-amber-600" />,
  watermark: <Droplets className="w-5 h-5 text-cyan-600" />,
};

const BG_MAP: Record<string, string> = {
  seal: 'bg-red-50 dark:bg-red-950/30',
  whiteboard: 'bg-blue-50 dark:bg-blue-950/30',
  metadata: 'bg-emerald-50 dark:bg-emerald-950/30',
  invoice: 'bg-violet-50 dark:bg-violet-950/30',
  compressor: 'bg-amber-50 dark:bg-amber-950/30',
  watermark: 'bg-cyan-50 dark:bg-cyan-950/30',
};

export const DashboardPage: React.FC<{
  onNavigate: (mod: ModuleId) => void;
  onSmartRouteFiles: (files: string[], target?: ModuleId) => void;
}> = ({ onNavigate, onSmartRouteFiles }) => {
  const [pickedFiles, setPickedFiles] = useState<string[]>([]);

  const handlePick = async () => {
    const res = await pickNativeFiles(undefined, false, '选择任意办公文档、图片、发票或视频');
    if (res && res.length > 0) setPickedFiles(res);
  };

  return (
    <div className="flex-1 overflow-y-auto p-5 bg-slate-50 dark:bg-slate-950">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* 顶部全局智能拖放区 */}
        <div
          onClick={handlePick}
          className="cursor-pointer rounded-2xl border-2 border-dashed border-ocean-500/40 bg-white dark:bg-slate-900 hover:border-ocean-600 hover:bg-ocean-50/30 dark:hover:bg-ocean-600/10 transition-all p-5 flex items-center justify-between gap-4 shadow-xs"
        >
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-ocean-50 dark:bg-ocean-600/20 text-ocean-600 flex items-center justify-center shrink-0">
              <UploadCloud className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                全局智能拖放区 — 拖入任意 PDF / Word / 图片 / 视频 / 发票 / ZIP
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                支持直接拖入窗口或点击选择文件，100% 本地离线处理，数据绝不出本机
              </p>
            </div>
          </div>
          <button
            type="button"
            className="px-4 py-2 rounded-lg bg-ocean-600 hover:bg-ocean-700 text-white text-xs font-medium shrink-0"
          >
            选择文件分发
          </button>
        </div>

        {/* 选中文件后的智能分发条 */}
        {pickedFiles.length > 0 && (
          <div className="p-3 rounded-xl bg-ocean-50 dark:bg-ocean-600/20 border border-ocean-500/30 flex items-center justify-between gap-2 flex-wrap text-xs">
            <span className="font-medium text-ocean-700 dark:text-blue-200">
              已选择 {pickedFiles.length} 个文件，请选择要送入的工作模块：
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {WORK_MODULES.map((m) => (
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
            </div>
          </div>
        )}

        {/* 3x2 六大功能模块卡片 */}
        <div>
          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2.5">
            六大核心功能工作台
          </h3>
          <div className="grid grid-cols-3 gap-3.5">
            {WORK_MODULES.map((m, idx) => (
              <div
                key={m.id}
                onClick={() => onNavigate(m.id)}
                className="group cursor-pointer rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-ocean-500 hover:shadow-md transition-all p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${BG_MAP[m.id]}`}>
                    {ICON_MAP[m.id]}
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">Ctrl+{idx + 1}</span>
                </div>
                <div>
                  <div className="font-bold text-sm group-hover:text-ocean-600 transition-colors">
                    {idx + 1}. {m.name}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{m.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 底部快捷串联流水线 */}
        <div>
          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
            推荐跨模块串联流水线（在任意模块底部勾选「处理完发送到」即可自动接力）
          </h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div
              onClick={() => onNavigate('whiteboard')}
              className="cursor-pointer p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-ocean-500 flex items-center justify-between"
            >
              <div className="flex items-center gap-1.5 flex-wrap font-medium">
                <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300">白板扫描</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300">骑缝签章</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">属性脱敏</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300">PDF压缩</span>
              </div>
            </div>
            <div
              onClick={() => onNavigate('invoice')}
              className="cursor-pointer p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-ocean-500 flex items-center justify-between"
            >
              <div className="flex items-center gap-1.5 flex-wrap font-medium">
                <span className="px-2 py-0.5 rounded bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300">发票导入</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-300">A4智能拼版</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-cyan-50 dark:bg-cyan-950 text-cyan-700 dark:text-cyan-300">批量水印</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
