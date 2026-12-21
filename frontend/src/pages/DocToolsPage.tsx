import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FileDiff,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { API_BASE, apiFetch, coreApi, pickNativeFiles } from '../api/client';
import type { ModuleId, RelayPayload, SubTabRequest } from '../types/common';

type DocSubTab = 'pdf_org' | 'convert' | 'tables' | 'compare' | 'extract' | 'clean_text';

const SUB_TABS: { id: DocSubTab; label: string; icon: React.ReactNode }[] = [
  { id: 'pdf_org', label: 'PDF 整理', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'convert', label: '格式互转', icon: <RefreshCw className="w-3.5 h-3.5" /> },
  { id: 'tables', label: '提取表格', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  { id: 'compare', label: '文档比对', icon: <FileDiff className="w-3.5 h-3.5" /> },
  { id: 'extract', label: '信息提取', icon: <Search className="w-3.5 h-3.5" /> },
  { id: 'clean_text', label: '文本清洗', icon: <Sparkles className="w-3.5 h-3.5" /> },
];

export const DocToolsPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
  subTabReq?: SubTabRequest | null;
}> = ({ incomingRelay, subTabReq }) => {
  const [sub, setSub] = useState<DocSubTab>('pdf_org');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [lastOut, setLastOut] = useState('');

  // ---- 1. PDF 整理状态 ----
  const [pdfMode, setPdfMode] = useState<'merge' | 'split' | 'organize'>('merge');
  const [mergeFiles, setMergeFiles] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('合并文档.pdf');
  const [singlePdf, setSinglePdf] = useState('');
  const [singlePages, setSinglePages] = useState<{ index: number; rotate: number }[]>([]);
  const [splitMode, setSplitMode] = useState<'range' | 'every_n'>('range');
  const [splitRange, setSplitRange] = useState('1-2');
  const [splitEvery, setSplitEvery] = useState(1);

  // ---- 2. 格式互转状态 ----
  const [convKind, setConvKind] = useState<'img2pdf' | 'word2pdf' | 'pdf2img'>('img2pdf');
  const [convFiles, setConvFiles] = useState<string[]>([]);
  const [imgPageMode, setImgPageMode] = useState<'a4' | 'original'>('a4');
  const [pdf2Fmt, setPdf2Fmt] = useState<'png' | 'jpg'>('png');
  const [pdf2Dpi, setPdf2Dpi] = useState(150);
  const [pdf2Long, setPdf2Long] = useState(false);

  // ---- 3. 提取表格状态 ----
  const [tablePdf, setTablePdf] = useState('');
  const [mergeSheets, setMergeSheets] = useState(true);

  // ---- 4. 文档比对状态 ----
  const [oldDoc, setOldDoc] = useState('');
  const [newDoc, setNewDoc] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(true);
  const [cmpResult, setCmpResult] = useState<{
    summary: { added: number; removed: number; modified: number; equal: number; similarity: number };
    diffs: { type: string; old_line: number | null; new_line: number | null; old: string; new: string }[];
    report_path: string;
  } | null>(null);

  // ---- 5. 信息提取状态 ----
  const [extFiles, setExtFiles] = useState<string[]>([]);
  const [extText, setExtText] = useState('');
  const [extCats, setExtCats] = useState<string[]>(['phone', 'email', 'idcard', 'amount', 'url']);
  const [extCustom, setExtCustom] = useState('');
  const [extItems, setExtItems] = useState<{ category: string; value: string; source: string }[]>([]);

  // ---- 6. 文本清洗状态 ----
  const [cleanIn, setCleanIn] = useState('');
  const [cleanOut, setCleanOut] = useState('');
  const [optBreaks, setOptBreaks] = useState(true);
  const [optBlank, setOptBlank] = useState(true);
  const [optSpaces, setOptSpaces] = useState(true);
  const [optDedup, setOptDedup] = useState(false);
  const [optSort, setOptSort] = useState(false);
  const [optPunct, setOptPunct] = useState(true);
  const [replaceRules, setReplaceRules] = useState('');

  useEffect(() => {
    if (subTabReq?.tab && SUB_TABS.some((t) => t.id === subTabReq.tab)) {
      setSub(subTabReq.tab as DocSubTab);
    }
  }, [subTabReq]);

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'doctools' && incomingRelay.files.length > 0) {
      const pdfs = incomingRelay.files.filter((f) => f.toLowerCase().endsWith('.pdf'));
      if (pdfs.length >= 2) {
        setSub('pdf_org');
        setPdfMode('merge');
        setMergeFiles(pdfs);
      } else if (pdfs.length === 1) {
        setSub('pdf_org');
        setPdfMode('organize');
        loadSinglePdf(pdfs[0]);
      } else {
        setSub('convert');
        setConvFiles(incomingRelay.files);
      }
    }
  }, [incomingRelay]);

  const loadSinglePdf = async (p: string) => {
    setSinglePdf(p);
    try {
      const info = await apiFetch<{ page_count: number; pages: { index: number }[] }>('/api/doctools/pdf/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: p }),
      });
      setSinglePages(info.pages.map((pg) => ({ index: pg.index, rotate: 0 })));
      setMsg(`已加载 ${p.split(/[\\/]/).pop()}（共 ${info.page_count} 页）`);
    } catch (e) {
      setMsg(`读取失败：${(e as Error).message}`);
    }
  };

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg('');
    try {
      await fn();
    } catch (e) {
      setMsg(`操作失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (p: string) => p.split(/[\\/]/).pop() || p;

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* 顶部子标签栏 */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {SUB_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setSub(t.id);
                setMsg('');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                sub === t.id
                  ? 'bg-ocean-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        {lastOut && (
          <button
            onClick={() => coreApi.openFolder(lastOut)}
            className="text-xs text-ocean-600 hover:underline flex items-center gap-1"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 打开最近输出目录
          </button>
        )}
      </div>

      {/* 主工作区 */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-5xl mx-auto space-y-4">
          {msg && (
            <div className="px-3.5 py-2 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 border border-ocean-500/30 text-xs text-ocean-800 dark:text-blue-200 flex items-center justify-between gap-2">
              <span className="break-all">{msg}</span>
              {lastOut && (
                <button onClick={() => coreApi.openFolder(lastOut)} className="shrink-0 underline font-medium">
                  打开目录
                </button>
              )}
            </div>
          )}

          {/* ================= 1. PDF 整理 ================= */}
          {sub === 'pdf_org' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4 text-xs">
              <div className="flex items-center gap-2">
                {(
                  [
                    ['merge', '多 PDF 合并'],
                    ['split', '拆分 / 提取页'],
                    ['organize', '单页旋转 / 删页 / 重排'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setPdfMode(k)}
                    className={`px-3 py-1.5 rounded-lg border font-medium ${
                      pdfMode === k
                        ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-200'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {pdfMode === 'merge' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        const fs = await pickNativeFiles(['pdf'], false, '选择要合并的 PDF');
                        if (fs?.length) setMergeFiles((prev) => [...prev, ...fs]);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> 添加 PDF
                    </button>
                    <input
                      value={mergeName}
                      onChange={(e) => setMergeName(e.target.value)}
                      placeholder="合并后文件名"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 w-56"
                    />
                    <button
                      disabled={busy || mergeFiles.length < 2}
                      onClick={() =>
                        runAction(async () => {
                          const r = await apiFetch<{ output_path: string; page_count: number }>('/api/doctools/pdf/merge', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ files: mergeFiles, output_name: mergeName }),
                          });
                          setLastOut(r.output_path);
                          setMsg(`合并成功（共 ${r.page_count} 页）：${r.output_path}`);
                        })
                      }
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-medium ml-auto"
                    >
                      开始合并 ({mergeFiles.length} 份)
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {mergeFiles.length === 0 ? (
                      <div className="py-10 text-center text-slate-400 border border-dashed rounded-lg">请添加至少 2 份 PDF，支持上下调整合并顺序</div>
                    ) : (
                      mergeFiles.map((f, i) => (
                        <div key={`${f}-${i}`} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <span className="truncate font-medium">
                            {i + 1}. {nameOf(f)}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              disabled={i === 0}
                              onClick={() => setMergeFiles((arr) => { const n = [...arr]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}
                              className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              disabled={i === mergeFiles.length - 1}
                              onClick={() => setMergeFiles((arr) => { const n = [...arr]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })}
                              className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => setMergeFiles((arr) => arr.filter((_, k) => k !== i))} className="p-1 rounded text-red-500 hover:bg-red-50">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {pdfMode === 'split' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={async () => {
                        const fs = await pickNativeFiles(['pdf'], false, '选择要拆分的 PDF');
                        if (fs?.[0]) await loadSinglePdf(fs[0]);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                    >
                      选择 PDF 文件
                    </button>
                    {singlePdf && <span className="font-medium text-slate-600 dark:text-slate-300">{nameOf(singlePdf)}（共 {singlePages.length} 页）</span>}
                  </div>
                  <div className="flex items-center gap-4 flex-wrap">
                    <label className="flex items-center gap-1.5">
                      <input type="radio" checked={splitMode === 'range'} onChange={() => setSplitMode('range')} />
                      按页码提取（如 1-3,5,8-10）：
                      <input
                        value={splitRange}
                        onChange={(e) => setSplitRange(e.target.value)}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 w-36"
                      />
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="radio" checked={splitMode === 'every_n'} onChange={() => setSplitMode('every_n')} />
                      每
                      <input
                        type="number"
                        min={1}
                        value={splitEvery}
                        onChange={(e) => setSplitEvery(Math.max(1, Number(e.target.value) || 1))}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 w-16"
                      />
                      页拆成一份
                    </label>
                  </div>
                  <button
                    disabled={busy || !singlePdf}
                    onClick={() =>
                      runAction(async () => {
                        const r = await apiFetch<{ output_files: string[]; count: number }>('/api/doctools/pdf/split', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ path: singlePdf, mode: splitMode, page_range: splitRange, every_n: splitEvery }),
                        });
                        if (r.output_files[0]) setLastOut(r.output_files[0]);
                        setMsg(`拆分完成，共生成 ${r.count} 份 PDF`);
                      })
                    }
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-medium flex items-center gap-1.5"
                  >
                    <Scissors className="w-3.5 h-3.5" /> 开始拆分导出
                  </button>
                </div>
              )}

              {pdfMode === 'organize' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        const fs = await pickNativeFiles(['pdf'], false, '选择要整理页面的 PDF');
                        if (fs?.[0]) await loadSinglePdf(fs[0]);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                    >
                      选择 PDF 文件
                    </button>
                    {singlePdf && <span className="text-slate-500">{nameOf(singlePdf)} · 当前保留 {singlePages.length} 页</span>}
                    <button
                      disabled={busy || !singlePdf || singlePages.length === 0}
                      onClick={() =>
                        runAction(async () => {
                          const r = await apiFetch<{ output_path: string; page_count: number }>('/api/doctools/pdf/organize', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ path: singlePdf, pages: singlePages }),
                          });
                          setLastOut(r.output_path);
                          setMsg(`页面整理完成（保留 ${r.page_count} 页）：${r.output_path}`);
                        })
                      }
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-medium ml-auto"
                    >
                      导出整理后 PDF
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-3">
                    {singlePages.map((pg, i) => (
                      <div key={`${pg.index}-${i}`} className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-col items-center gap-1.5 bg-slate-50 dark:bg-slate-950">
                        <div className="w-full h-32 flex items-center justify-center overflow-hidden bg-white rounded">
                          <img
                            src={`${API_BASE}/api/doctools/pdf/thumb?path=${encodeURIComponent(singlePdf)}&page=${pg.index}&width=160`}
                            alt={`第${pg.index + 1}页`}
                            className="max-h-full max-w-full object-contain transition-transform"
                            style={{ transform: `rotate(${pg.rotate}deg)` }}
                          />
                        </div>
                        <div className="text-[11px] text-slate-500">原第 {pg.index + 1} 页 {pg.rotate ? `(${pg.rotate}°)` : ''}</div>
                        <div className="flex items-center gap-1">
                          <button
                            title="左移"
                            disabled={i === 0}
                            onClick={() => setSinglePages((arr) => { const n = [...arr]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}
                            className="px-1.5 py-0.5 rounded border text-[10px] disabled:opacity-30"
                          >
                            ←
                          </button>
                          <button
                            title="顺时针旋转90°"
                            onClick={() => setSinglePages((arr) => arr.map((it, k) => (k === i ? { ...it, rotate: (it.rotate + 90) % 360 } : it)))}
                            className="p-1 rounded border hover:bg-slate-100"
                          >
                            <RotateCw className="w-3 h-3" />
                          </button>
                          <button
                            title="删除此页"
                            onClick={() => setSinglePages((arr) => arr.filter((_, k) => k !== i))}
                            className="p-1 rounded border text-red-500 hover:bg-red-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                          <button
                            title="右移"
                            disabled={i === singlePages.length - 1}
                            onClick={() => setSinglePages((arr) => { const n = [...arr]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })}
                            className="px-1.5 py-0.5 rounded border text-[10px] disabled:opacity-30"
                          >
                            →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= 2. 一键格式互转 ================= */}
          {sub === 'convert' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4 text-xs">
              <div className="flex items-center gap-2">
                {(
                  [
                    ['img2pdf', '多图合成 PDF'],
                    ['word2pdf', 'Word (.docx) 转 PDF'],
                    ['pdf2img', 'PDF 转高清图片 / 长图'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => {
                      setConvKind(k);
                      setConvFiles([]);
                    }}
                    className={`px-3 py-1.5 rounded-lg border font-medium ${
                      convKind === k
                        ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-200'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const filters =
                      convKind === 'img2pdf'
                        ? ['jpg', 'jpeg', 'png', 'bmp', 'webp']
                        : convKind === 'word2pdf'
                          ? ['docx']
                          : ['pdf'];
                    const fs = await pickNativeFiles(filters, false, '选择待转换文件');
                    if (fs?.length) setConvFiles(convKind === 'pdf2img' ? [fs[0]] : fs);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择文件 ({convFiles.length})
                </button>

                {convKind === 'img2pdf' && (
                  <select
                    value={imgPageMode}
                    onChange={(e) => setImgPageMode(e.target.value as 'a4' | 'original')}
                    className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="a4">统一适应标准 A4 页面</option>
                    <option value="original">按图片原始宽高建页</option>
                  </select>
                )}

                {convKind === 'pdf2img' && (
                  <>
                    <select
                      value={pdf2Fmt}
                      onChange={(e) => setPdf2Fmt(e.target.value as 'png' | 'jpg')}
                      className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="png">PNG 高清无损</option>
                      <option value="jpg">JPG 轻量通用</option>
                    </select>
                    <select
                      value={pdf2Dpi}
                      onChange={(e) => setPdf2Dpi(Number(e.target.value))}
                      className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value={120}>120 DPI（屏幕分享）</option>
                      <option value={150}>150 DPI（清晰推荐）</option>
                      <option value={220}>220 DPI（高清打印）</option>
                    </select>
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={pdf2Long} onChange={(e) => setPdf2Long(e.target.checked)} />
                      合并输出为一张竖向长图
                    </label>
                  </>
                )}

                <button
                  disabled={busy || convFiles.length === 0}
                  onClick={() =>
                    runAction(async () => {
                      if (convKind === 'img2pdf') {
                        const r = await apiFetch<{ output_path: string; page_count: number }>('/api/doctools/convert/images-to-pdf', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ files: convFiles, page_mode: imgPageMode }),
                        });
                        setLastOut(r.output_path);
                        setMsg(`合成成功（${r.page_count} 页）：${r.output_path}`);
                      } else if (convKind === 'word2pdf') {
                        const r = await apiFetch<{ output_files: string[]; errors: string[] }>('/api/doctools/convert/word-to-pdf', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ files: convFiles }),
                        });
                        if (r.output_files[0]) setLastOut(r.output_files[0]);
                        setMsg(`转换完成：成功 ${r.output_files.length} 份${r.errors.length ? `，失败 ${r.errors.length} 份` : ''}`);
                      } else {
                        const r = await apiFetch<{ output_files: string[]; count: number }>('/api/doctools/convert/pdf-to-images', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ path: convFiles[0], fmt: pdf2Fmt, dpi: pdf2Dpi, merge_long: pdf2Long }),
                        });
                        if (r.output_files[0]) setLastOut(r.output_files[0]);
                        setMsg(`导出完成，共生成 ${r.count} 张图片`);
                      }
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  {busy ? '转换中...' : '立即转换'}
                </button>
              </div>

              {convFiles.length > 0 && (
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1 max-h-48 overflow-y-auto">
                  {convFiles.map((f, i) => (
                    <div key={`${f}-${i}`} className="truncate text-slate-600 dark:text-slate-300">
                      {i + 1}. {nameOf(f)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================= 3. PDF 表格提取转 Excel ================= */}
          {sub === 'tables' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
              <div className="text-slate-500">自动识别文本型 PDF 中的规则报价单、财务明细与清单表格，精准还原行列结构导出 `.xlsx`。</div>
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(['pdf'], false, '选择含表格的 PDF');
                    if (fs?.[0]) setTablePdf(fs[0]);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择 PDF 文件
                </button>
                {tablePdf && <span className="font-medium">{nameOf(tablePdf)}</span>}
                <label className="flex items-center gap-1.5 ml-auto">
                  <input type="checkbox" checked={mergeSheets} onChange={(e) => setMergeSheets(e.target.checked)} />
                  多页表格合并到同一工作表
                </label>
                <button
                  disabled={busy || !tablePdf}
                  onClick={() =>
                    runAction(async () => {
                      const r = await apiFetch<{ output_path: string; table_count: number; row_count: number }>('/api/doctools/pdf/extract-tables', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: tablePdf, merge_sheets: mergeSheets }),
                      });
                      setLastOut(r.output_path);
                      setMsg(`提取成功：共识别 ${r.table_count} 张表、${r.row_count} 行数据 -> ${r.output_path}`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-medium"
                >
                  {busy ? '识别中...' : '一键提取为 Excel'}
                </button>
              </div>
            </div>
          )}

          {/* ================= 4. 合同 / 文档智能比对 ================= */}
          {sub === 'compare' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                  <div className="truncate">
                    <span className="text-slate-400">旧版文档：</span>
                    <span className="font-medium">{oldDoc ? nameOf(oldDoc) : '未选择（支持 .docx / .pdf）'}</span>
                  </div>
                  <button
                    onClick={async () => {
                      const fs = await pickNativeFiles(['docx', 'pdf', 'txt'], false, '选择旧版文档');
                      if (fs?.[0]) setOldDoc(fs[0]);
                    }}
                    className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 shrink-0"
                  >
                    选择
                  </button>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                  <div className="truncate">
                    <span className="text-slate-400">新版文档：</span>
                    <span className="font-medium">{newDoc ? nameOf(newDoc) : '未选择（支持 .docx / .pdf）'}</span>
                  </div>
                  <button
                    onClick={async () => {
                      const fs = await pickNativeFiles(['docx', 'pdf', 'txt'], false, '选择新版文档');
                      if (fs?.[0]) setNewDoc(fs[0]);
                    }}
                    className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 shrink-0"
                  >
                    选择
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />
                  仅显示差异项
                </label>
                <button
                  disabled={busy || !oldDoc || !newDoc}
                  onClick={() =>
                    runAction(async () => {
                      const r = await apiFetch<typeof cmpResult>('/api/doctools/compare', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ old_path: oldDoc, new_path: newDoc, export_html: false }),
                      });
                      setCmpResult(r);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-ocean-600 hover:bg-ocean-700 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  开始红线比对
                </button>
                <button
                  disabled={busy || !oldDoc || !newDoc}
                  onClick={() =>
                    runAction(async () => {
                      const r = await apiFetch<NonNullable<typeof cmpResult>>('/api/doctools/compare', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ old_path: oldDoc, new_path: newDoc, export_html: true }),
                      });
                      setCmpResult(r);
                      if (r.report_path) {
                        setLastOut(r.report_path);
                        setMsg(`已导出差异核对报告：${r.report_path}`);
                      }
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-ocean-500/40 text-ocean-700 dark:text-blue-300"
                >
                  导出 HTML 报告
                </button>
              </div>

              {cmpResult && (
                <div className="space-y-2">
                  <div className="flex items-center gap-3 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 font-medium">
                    <span>相似度：{cmpResult.summary.similarity}%</span>
                    <span className="text-emerald-600">新增 {cmpResult.summary.added}</span>
                    <span className="text-red-600">删除 {cmpResult.summary.removed}</span>
                    <span className="text-amber-600">修改 {cmpResult.summary.modified}</span>
                    <span className="text-slate-400">未变 {cmpResult.summary.equal}</span>
                  </div>
                  <div className="max-h-[45vh] overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {cmpResult.diffs
                      .filter((d) => !onlyDiff || d.type !== 'equal')
                      .map((d, i) => (
                        <div
                          key={i}
                          className={`grid grid-cols-2 gap-3 p-2 ${
                            d.type === 'insert'
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                              : d.type === 'delete'
                                ? 'bg-red-50/70 dark:bg-red-950/30'
                                : d.type === 'replace'
                                  ? 'bg-amber-50/70 dark:bg-amber-950/30'
                                  : ''
                          }`}
                        >
                          <div className="break-all">
                            <span className="text-[10px] text-slate-400 mr-1.5">[{d.old_line ?? '-'}]</span>
                            {d.old || <span className="text-slate-300">（无）</span>}
                          </div>
                          <div className="break-all">
                            <span className="text-[10px] text-slate-400 mr-1.5">[{d.new_line ?? '-'}]</span>
                            {d.new || <span className="text-slate-300">（已删）</span>}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= 5. 关键信息一键提取 ================= */}
          {sub === 'extract' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(['docx', 'pdf', 'txt'], false, '选择要提取信息的文档');
                    if (fs?.length) setExtFiles(fs);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择文档 ({extFiles.length})
                </button>
                {(
                  [
                    ['phone', '手机号'],
                    ['tel', '座机'],
                    ['email', '邮箱'],
                    ['idcard', '身份证'],
                    ['uscc', '信用代码'],
                    ['amount', '金额'],
                    ['url', '网址'],
                    ['date', '日期'],
                  ] as const
                ).map(([k, lbl]) => (
                  <label key={k} className="flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={extCats.includes(k)}
                      onChange={(e) => setExtCats((prev) => (e.target.checked ? [...prev, k] : prev.filter((x) => x !== k)))}
                    />
                    {lbl}
                  </label>
                ))}
              </div>
              <textarea
                rows={4}
                value={extText}
                onChange={(e) => setExtText(e.target.value)}
                placeholder="也可以直接在这里粘贴大段杂乱文本..."
                className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex items-center gap-2">
                <input
                  value={extCustom}
                  onChange={(e) => setExtCustom(e.target.value)}
                  placeholder="可选：自定义正则（如合同编号 HT-\d{6}）"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const r = await apiFetch<{ items: typeof extItems; count: number }>('/api/doctools/extract-info', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: extFiles, raw_text: extText, categories: extCats, custom_regex: extCustom, export_excel: false }),
                      });
                      setExtItems(r.items);
                      setMsg(`共去重提取 ${r.count} 条信息`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-ocean-600 text-white font-medium"
                >
                  一键提取
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const r = await apiFetch<{ items: typeof extItems; count: number; excel_path: string }>('/api/doctools/extract-info', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: extFiles, raw_text: extText, categories: extCats, custom_regex: extCustom, export_excel: true }),
                      });
                      setExtItems(r.items);
                      if (r.excel_path) {
                        setLastOut(r.excel_path);
                        setMsg(`已导出 ${r.count} 条至 Excel：${r.excel_path}`);
                      }
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium"
                >
                  提取并导出 Excel
                </button>
              </div>
              {extItems.length > 0 && (
                <div className="max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/60">
                      <tr>
                        <th className="p-2">类别</th>
                        <th className="p-2">提取内容</th>
                        <th className="p-2">来源</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {extItems.map((it, i) => (
                        <tr key={i}>
                          <td className="p-2 text-ocean-600 font-medium">{it.category}</td>
                          <td className="p-2 font-mono">{it.value}</td>
                          <td className="p-2 text-slate-400">{it.source}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ================= 6. 公文 / 复制文本清洗 ================= */}
          {sub === 'clean_text' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
              <div className="flex items-center gap-3 flex-wrap">
                <label className="flex items-center gap-1"><input type="checkbox" checked={optBreaks} onChange={(e) => setOptBreaks(e.target.checked)} /> 修复 PDF 复制断行</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={optBlank} onChange={(e) => setOptBlank(e.target.checked)} /> 去除空行</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={optSpaces} onChange={(e) => setOptSpaces(e.target.checked)} /> 清理多余空格</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={optPunct} onChange={(e) => setOptPunct(e.target.checked)} /> 规范中文标点</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={optDedup} onChange={(e) => setOptDedup(e.target.checked)} /> 按行去重</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={optSort} onChange={(e) => setOptSort(e.target.checked)} /> 按行排序</label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="text-slate-500 font-medium flex items-center gap-1"><FileText className="w-3.5 h-3.5" /> 原始文本</div>
                  <textarea
                    rows={10}
                    value={cleanIn}
                    onChange={(e) => setCleanIn(e.target.value)}
                    placeholder="粘贴从 PDF 或网页复制过来的杂乱文字..."
                    className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">清洗结果</span>
                    {cleanOut && (
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(cleanOut);
                          setMsg('已复制清洗结果到剪贴板');
                        }}
                        className="text-ocean-600 hover:underline flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" /> 一键复制
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={10}
                    readOnly
                    value={cleanOut}
                    placeholder="点击下方按钮即时输出干净文本..."
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={replaceRules}
                  onChange={(e) => setReplaceRules(e.target.value)}
                  placeholder="可选批量替换规则（如：旧公司名=>新公司名，支持多行）"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  disabled={busy || !cleanIn.trim()}
                  onClick={() =>
                    runAction(async () => {
                      const r = await apiFetch<{ result: string; orig_chars: number; new_chars: number }>('/api/doctools/clean-text', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          text: cleanIn,
                          fix_pdf_breaks: optBreaks,
                          remove_blank_lines: optBlank,
                          trim_spaces: optSpaces,
                          dedup_lines: optDedup,
                          sort_lines: optSort,
                          normalize_punct: optPunct,
                          replace_rules: replaceRules,
                        }),
                      });
                      setCleanOut(r.result);
                      setMsg(`清洗完成：${r.orig_chars} 字 → ${r.new_chars} 字`);
                    })
                  }
                  className="px-5 py-1.5 rounded-lg bg-ocean-600 hover:bg-ocean-700 disabled:bg-slate-300 text-white font-medium"
                >
                  一键清洗
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
