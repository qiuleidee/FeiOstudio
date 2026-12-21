import React, { useRef, useState } from 'react';
import {
  FileText,
  FolderOpen,
  Lock,
  Plus,
  RefreshCw,
  Stamp,
  Trash2,
  Upload,
  CheckCircle2,
  XCircle,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { api } from './sealApi';
import { isSupportedDocumentPath, type PdfFileEntry, type SealAsset } from './sealTypes';

interface LeftPanelProps {
  files: PdfFileEntry[];
  selectedFileIndex: number;
  onSelectFile: (idx: number) => void;
  onAddFilePaths: (paths: string[]) => Promise<void>;
  onScanDirectory: (dirPath: string) => Promise<void>;
  onRemoveFile: (idx: number) => void;
  onClearFiles: () => void;
  onUnlockFile: (idx: number, password: string) => Promise<void>;
  seals: SealAsset[];
  activeCrossSealId: string | null;
  onOpenExtractor: (file: File) => void;
  onOpenGenerator: () => void;
  onSetCrossSeal: (seal: SealAsset) => void;
  onAddStampLayer: (seal: SealAsset) => void;
  onDeleteSeal: (sealId: string) => Promise<void>;
  onRefreshSeals: () => Promise<void>;
}

const CATEGORY_LABEL: Record<string, string> = {
  official: '公章',
  contract: '合同章',
  finance: '财务章',
  personal: '私章',
  date: '日期章',
  other: '其他',
};

async function openNativeDialog(directory: boolean): Promise<string[] | null> {
  try {
    // 仅在 Tauri 桌面环境中调用原生文件对话框
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory,
        multiple: !directory,
        filters: directory
          ? undefined
          : [
              {
                name: '支持的文档（PDF / Word / 图片）',
                extensions: ['pdf', 'docx', 'doc', 'jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff'],
              },
              { name: 'PDF 文档', extensions: ['pdf'] },
              { name: 'Word 文档', extensions: ['docx', 'doc'] },
              { name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff'] },
            ],
        title: directory ? '选择包含 PDF / Word / 图片的文件夹' : '选择要盖章的 PDF / Word / 图片文件',
      });
      if (!selected) return null;
      return Array.isArray(selected) ? selected : [selected];
    }
  } catch {
    // 浏览器开发模式自动降级为路径输入框
  }
  return null;
}

export const LeftPanel: React.FC<LeftPanelProps> = ({
  files,
  selectedFileIndex,
  onSelectFile,
  onAddFilePaths,
  onScanDirectory,
  onRemoveFile,
  onClearFiles,
  onUnlockFile,
  seals,
  activeCrossSealId,
  onOpenExtractor,
  onOpenGenerator,
  onSetCrossSeal,
  onAddStampLayer,
  onDeleteSeal,
  onRefreshSeals,
}) => {
  const sealFileInputRef = useRef<HTMLInputElement>(null);
  const [manualPath, setManualPath] = useState('');
  const [showPathInput, setShowPathInput] = useState(false);
  const [unlockingIdx, setUnlockingIdx] = useState<number | null>(null);
  const [pwdInput, setPwdInput] = useState('');

  const handlePickFiles = async () => {
    const res = await openNativeDialog(false);
    if (res && res.length > 0) {
      await onAddFilePaths(res);
    } else {
      setShowPathInput(true);
    }
  };

  const handlePickFolder = async () => {
    const res = await openNativeDialog(true);
    if (res && res.length > 0) {
      await onScanDirectory(res[0]);
    } else {
      setShowPathInput(true);
    }
  };

  const handleManualSubmit = async () => {
    const p = manualPath.trim().replace(/^"|"$/g, '');
    if (!p) return;
    if (isSupportedDocumentPath(p)) {
      await onAddFilePaths([p]);
    } else {
      await onScanDirectory(p);
    }
    setManualPath('');
    setShowPathInput(false);
  };

  return (
    <aside className="w-[248px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-hidden">
      {/* 上半部分：PDF 文件队列 */}
      <div className="flex flex-col flex-1 min-h-0 border-b border-slate-200 dark:border-slate-800">
        <div className="px-3 py-2.5 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1.5 font-semibold text-sm">
            <FileText className="w-4 h-4 text-brand-600" />
            <span>待盖章文件</span>
            <span className="text-xs font-normal text-slate-400">({files.length})</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={handlePickFiles}
              title="添加 PDF 文件"
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              onClick={handlePickFolder}
              title="批量导入文件夹"
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
            {files.length > 0 && (
              <button
                onClick={onClearFiles}
                title="清空列表"
                className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-400 hover:text-red-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {showPathInput && (
          <div className="p-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 space-y-1.5">
            <input
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleManualSubmit()}
              placeholder="粘贴本地 PDF / Word / 图片或文件夹路径..."
              className="w-full text-xs px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
            <div className="flex justify-end gap-1.5">
              <button
                onClick={() => setShowPathInput(false)}
                className="text-xs px-2 py-0.5 rounded text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                取消
              </button>
              <button
                onClick={handleManualSubmit}
                className="text-xs px-2.5 py-0.5 rounded bg-brand-600 text-white hover:bg-brand-700"
              >
                导入
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {files.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-4 text-slate-400">
              <Upload className="w-8 h-8 mb-2 opacity-50" />
              <p className="text-xs mb-2">拖入 PDF / Word / 图片 / 文件夹</p>
              <div className="flex gap-2">
                <button
                  onClick={handlePickFiles}
                  className="text-xs px-2.5 py-1 rounded bg-brand-50 text-brand-700 dark:bg-brand-700/20 dark:text-red-300 hover:bg-brand-100"
                >
                  选择文件
                </button>
                <button
                  onClick={() => setShowPathInput(true)}
                  className="text-xs px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  输入路径
                </button>
              </div>
            </div>
          ) : (
            files.map((f, idx) => {
              const isSelected = idx === selectedFileIndex;
              return (
                <div
                  key={f.path}
                  onClick={() => onSelectFile(idx)}
                  className={`group rounded-lg p-2 cursor-pointer border transition-colors ${
                    isSelected
                      ? 'bg-red-50/70 dark:bg-red-950/30 border-brand-500/60'
                      : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        {f.is_encrypted && !f.unlocked && (
                          <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                        <span
                          className={`text-[9px] font-bold px-1 rounded shrink-0 ${
                            f.source_type === 'word'
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                              : f.source_type === 'image'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                          }`}
                        >
                          {f.source_type === 'word' ? 'DOC' : f.source_type === 'image' ? 'IMG' : 'PDF'}
                        </span>
                        <span className="text-xs font-medium truncate" title={f.path}>
                          {f.filename}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                        <span>{f.unlocked ? `${f.page_count} 页` : '需输入密码'}</span>
                        <span>{(f.file_size / 1024).toFixed(0)} KB</span>
                        {f.status === 'running' && (
                          <span className="inline-flex items-center gap-0.5 text-blue-500">
                            <Loader2 className="w-3 h-3 animate-spin" /> 处理中
                          </span>
                        )}
                        {f.status === 'success' && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-600">
                            <CheckCircle2 className="w-3 h-3" /> 完成
                          </span>
                        )}
                        {f.status === 'failed' && (
                          <span className="inline-flex items-center gap-0.5 text-red-500" title={f.message}>
                            <XCircle className="w-3 h-3" /> 失败
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveFile(idx);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* 加密 PDF 解锁输入框 */}
                  {f.is_encrypted && !f.unlocked && (
                    <div
                      className="mt-1.5 flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {unlockingIdx === idx ? (
                        <>
                          <input
                            type="password"
                            value={pwdInput}
                            onChange={(e) => setPwdInput(e.target.value)}
                            placeholder="打开密码"
                            className="flex-1 text-[11px] px-1.5 py-0.5 rounded border border-amber-400 bg-white dark:bg-slate-900"
                          />
                          <button
                            onClick={async () => {
                              await onUnlockFile(idx, pwdInput);
                              setPwdInput('');
                              setUnlockingIdx(null);
                            }}
                            className="text-[11px] px-2 py-0.5 rounded bg-amber-500 text-white"
                          >
                            解锁
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => setUnlockingIdx(idx)}
                          className="text-[11px] text-amber-600 hover:underline"
                        >
                          点击输入 PDF 打开密码
                        </button>
                      )}
                    </div>
                  )}

                  {f.message && f.status === 'failed' && (
                    <p className="mt-1 text-[10px] text-red-500 line-clamp-2">{f.message}</p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 下半部分：印章资产库 */}
      <div className="flex flex-col h-[46%] min-h-[220px]">
        <div className="px-3 py-2 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1.5 font-semibold text-sm">
            <Stamp className="w-4 h-4 text-brand-600" />
            <span>我的印章库</span>
            <span className="text-xs font-normal text-slate-400">({seals.length})</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={onRefreshSeals}
              title="刷新印章库"
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onOpenGenerator}
              title="内置简易印章生成器"
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-brand-600"
            >
              <Sparkles className="w-4 h-4" />
            </button>
            <button
              onClick={() => sealFileInputRef.current?.click()}
              title="导入印章图片（支持智能抠图）"
              className="text-xs px-2 py-1 rounded bg-brand-600 text-white hover:bg-brand-700 flex items-center gap-1"
            >
              <Upload className="w-3 h-3" /> 导入
            </button>
            <input
              ref={sealFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onOpenExtractor(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 grid grid-cols-2 gap-2 content-start">
          {seals.length === 0 ? (
            <div className="col-span-2 py-6 text-center text-xs text-slate-400 space-y-2">
              <p>暂无印章资产</p>
              <p className="text-[11px]">支持智能红/蓝/黑章去底抠图，或点击右上角 ✨ 快速生成测试章</p>
            </div>
          ) : (
            seals.map((seal) => {
              const isCross = seal.id === activeCrossSealId;
              return (
                <div
                  key={seal.id}
                  className={`group relative rounded-lg border p-1.5 flex flex-col transition-all ${
                    isCross
                      ? 'border-brand-500 ring-1 ring-brand-500/30 bg-red-50/40 dark:bg-red-950/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <button
                    onClick={() => onDeleteSeal(seal.id)}
                    title="删除印章"
                    className="opacity-0 group-hover:opacity-100 absolute top-1 right-1 z-10 p-0.5 rounded bg-white/80 dark:bg-slate-900/80 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <div className="checkerboard-bg h-16 rounded flex items-center justify-center p-1 overflow-hidden">
                    <img
                      src={api.sealImageUrl(seal.id)}
                      alt={seal.name}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div className="mt-1 px-0.5">
                    <div className="text-[11px] font-medium truncate" title={seal.name}>
                      {seal.name}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>{CATEGORY_LABEL[seal.category] || '其他'}</span>
                      <span>{seal.default_size_mm}mm</span>
                    </div>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1">
                    <button
                      onClick={() => onSetCrossSeal(seal)}
                      className={`text-[10px] py-0.5 rounded border text-center transition-colors ${
                        isCross
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isCross ? '当前骑缝' : '设为骑缝'}
                    </button>
                    <button
                      onClick={() => onAddStampLayer(seal)}
                      className="text-[10px] py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-700/20 text-center"
                    >
                      +普通章
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
};
