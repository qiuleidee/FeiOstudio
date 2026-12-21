import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRightCircle,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileDiff,
  FileSpreadsheet,
  FolderOpen,
  Layers,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { API_BASE, apiFetch, coreApi, pickNativeFiles } from '../api/client';
import type { ModuleId, RelayPayload, SubTabRequest } from '../types/common';

type DocSubTab = 'pdf_org' | 'convert' | 'tables' | 'compare' | 'extract' | 'clean_text';

interface DiffChunk {
  op: 'eq' | 'del' | 'ins';
  text: string;
}

interface DiffRow {
  type: string;
  old_line: number | null;
  new_line: number | null;
  old: string;
  new: string;
  old_chunks?: DiffChunk[];
  new_chunks?: DiffChunk[];
}

interface PreviewTable {
  page: number;
  name: string;
  rows: string[][];
  row_count: number;
  col_count: number;
}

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
}> = ({ incomingRelay, onRelayFiles, subTabReq }) => {
  const [sub, setSub] = useState<DocSubTab>('pdf_org');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [lastOutFiles, setLastOutFiles] = useState<string[]>([]);

  // ---- 1. PDF 整理 ----
  const [pdfMode, setPdfMode] = useState<'organize' | 'merge' | 'split'>('organize');
  const [mergeFiles, setMergeFiles] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('合并文档.pdf');
  const [singlePdf, setSinglePdf] = useState('');
  const [singlePages, setSinglePages] = useState<{ index: number; rotate: number; selected?: boolean }[]>([]);
  const [zoomPage, setZoomPage] = useState<number | null>(null);
  const [splitMode, setSplitMode] = useState<'range' | 'every_n'>('range');
  const [splitRange, setSplitRange] = useState('1-2');
  const [splitEvery, setSplitEvery] = useState(1);

  // ---- 2. 格式互转 ----
  const [convKind, setConvKind] = useState<'img2pdf' | 'word2pdf' | 'pdf2img'>('img2pdf');
  const [convFiles, setConvFiles] = useState<string[]>([]);
  const [imgPageMode, setImgPageMode] = useState<'a4' | 'original'>('a4');
  const [pdf2Fmt, setPdf2Fmt] = useState<'png' | 'jpg'>('png');
  const [pdf2Dpi, setPdf2Dpi] = useState(150);
  const [pdf2Long, setPdf2Long] = useState(false);

  // ---- 3. 提取表格（可编辑预览） ----
  const [tablePdf, setTablePdf] = useState('');
  const [previewTables, setPreviewTables] = useState<PreviewTable[]>([]);
  const [activeTableIdx, setActiveTableIdx] = useState(0);
  const [mergeSheets, setMergeSheets] = useState(true);
  const [tableFmt, setTableFmt] = useState<'xlsx' | 'csv'>('xlsx');

  // ---- 4. 文档比对（字词级高亮 + 差异跳转） ----
  const [oldDoc, setOldDoc] = useState('');
  const [newDoc, setNewDoc] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [cmpResult, setCmpResult] = useState<{
    summary: { added: number; removed: number; modified: number; equal: number; similarity: number };
    diffs: DiffRow[];
    report_path: string;
  } | null>(null);
  const [activeDiffCursor, setActiveDiffCursor] = useState(0);
  const diffRowRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // ---- 5. 信息提取 ----
  const [extFiles, setExtFiles] = useState<string[]>([]);
  const [extText, setExtText] = useState('');
  const [extCats, setExtCats] = useState<string[]>(['phone', 'email', 'idcard', 'amount', 'url']);
  const [extCustom, setExtCustom] = useState('');
  const [extFilter, setExtFilter] = useState('');
  const [extItems, setExtItems] = useState<{ category: string; value: string; source: string; context?: string }[]>([]);

  // ---- 6. 文本清洗 ----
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
      setSinglePages(info.pages.map((pg) => ({ index: pg.index, rotate: 0, selected: false })));
      setMsg(`已加载 ${nameOf(p)}（共 ${info.page_count} 页）`);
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

  const diffIndices = useMemo(() => {
    if (!cmpResult) return [];
    const list: number[] = [];
    cmpResult.diffs.forEach((d, idx) => {
      if (d.type !== 'equal') list.push(idx);
    });
    return list;
  }, [cmpResult]);

  const jumpDiff = (pos: number) => {
    if (diffIndices.length === 0) return;
    const clamped = ((pos % diffIndices.length) + diffIndices.length) % diffIndices.length;
    setActiveDiffCursor(clamped);
    const rowIdx = diffIndices[clamped];
    diffRowRefs.current[rowIdx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const filteredExt = useMemo(() => {
    const q = extFilter.trim().toLowerCase();
    if (!q) return extItems;
    return extItems.filter(
      (it) => it.category.toLowerCase().includes(q) || it.value.toLowerCase().includes(q) || (it.context || '').toLowerCase().includes(q),
    );
  }, [extItems, extFilter]);

  const activeTable = previewTables[activeTableIdx] || null;

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* 顶部子标签与结果快捷流转栏 */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0 flex-wrap">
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
        <div className="flex items-center gap-2 text-xs">
          {msg && <span className="text-ocean-700 dark:text-blue-300 truncate max-w-md" title={msg}>{msg}</span>}
          {lastOutFiles.length > 0 && (
            <>
              <button onClick={() => coreApi.openFolder(lastOutFiles[0])} className="text-ocean-600 hover:underline flex items-center gap-1 shrink-0">
                <FolderOpen className="w-3.5 h-3.5" /> 打开输出
              </button>
              <select
                defaultValue=""
                onChange={(e) => {
                  const t = e.target.value as ModuleId | '';
                  e.target.value = '';
                  if (t) onRelayFiles(t, lastOutFiles);
                }}
                className="text-[11px] px-2 py-0.5 rounded border border-ocean-500/40 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-200"
              >
                <option value="">结果发送到下一模块...</option>
                <option value="seal">→ 骑缝签章</option>
                <option value="compressor">→ 全能压缩</option>
                <option value="metadata">→ 属性脱敏</option>
                <option value="watermark">→ 批量水印</option>
              </select>
            </>
          )}
        </div>
      </div>

      {/* ================= 1. PDF 整理（满屏三栏：左源列表 + 中缩略图画布 + 右专业操作） ================= */}
      {sub === 'pdf_org' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          {/* 左栏：模式与文件源 */}
          <aside className="w-[230px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-1">
              {([['organize', '页整理'], ['merge', '多合并'], ['split', '拆分页']] as const).map(([k, lbl]) => (
                <button key={k} onClick={() => setPdfMode(k)} className={`py-1.5 rounded-md font-medium ${pdfMode === k ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{lbl}</button>
              ))}
            </div>
            <div className="p-2.5 flex-1 overflow-y-auto space-y-2">
              {pdfMode === 'merge' ? (
                <>
                  <button
                    onClick={async () => {
                      const fs = await pickNativeFiles(['pdf'], false, '添加待合并 PDF');
                      if (fs?.length) setMergeFiles((p) => [...p, ...fs]);
                    }}
                    className="w-full py-1.5 rounded-lg bg-ocean-600 text-white font-medium flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加 PDF 文件
                  </button>
                  {mergeFiles.map((f, i) => (
                    <div key={`${f}-${i}`} className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1">
                      <span className="truncate">{i + 1}. {nameOf(f)}</span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button disabled={i === 0} onClick={() => setMergeFiles((a) => { const n = [...a]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })} className="p-0.5 disabled:opacity-30"><ArrowUp className="w-3 h-3" /></button>
                        <button disabled={i === mergeFiles.length - 1} onClick={() => setMergeFiles((a) => { const n = [...a]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })} className="p-0.5 disabled:opacity-30"><ArrowDown className="w-3 h-3" /></button>
                        <button onClick={() => setMergeFiles((a) => a.filter((_, k) => k !== i))} className="p-0.5 text-red-500"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <button
                    onClick={async () => {
                      const fs = await pickNativeFiles(['pdf'], false, '选择要处理的 PDF');
                      if (fs?.[0]) await loadSinglePdf(fs[0]);
                    }}
                    className="w-full py-1.5 rounded-lg bg-ocean-600 text-white font-medium"
                  >
                    选择 PDF 文档
                  </button>
                  {singlePdf && (
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="font-semibold truncate" title={singlePdf}>{nameOf(singlePdf)}</div>
                      <div className="text-[11px] text-slate-500">当前保留 {singlePages.length} 页 · 已选 {singlePages.filter((x) => x.selected).length} 页</div>
                    </div>
                  )}
                </>
              )}
            </div>
          </aside>

          {/* 中栏：高清缩略图画布 */}
          <main className="flex-1 overflow-y-auto p-4">
            {pdfMode === 'merge' ? (
              mergeFiles.length === 0 ? (
                <div className="h-full flex items-center justify-center text-slate-400">请在左侧添加 2 份及以上 PDF，系统将按顺序无损合并</div>
              ) : (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {mergeFiles.map((f, i) => (
                    <div key={`${f}-${i}`} className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col items-center gap-2 shadow-xs">
                      <img src={`${API_BASE}/api/doctools/pdf/thumb?path=${encodeURIComponent(f)}&page=0&width=180`} alt="" className="h-36 object-contain rounded border border-slate-100" />
                      <div className="font-medium truncate w-full text-center">#{i + 1} {nameOf(f)}</div>
                    </div>
                  ))}
                </div>
              )
            ) : !singlePdf ? (
              <div className="h-full flex items-center justify-center text-slate-400">请在左侧选择 PDF 文档，缩略图将自动平铺显示在此画布</div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                {singlePages.map((pg, i) => (
                  <div
                    key={`${pg.index}-${i}`}
                    onClick={() => setSinglePages((arr) => arr.map((it, k) => (k === i ? { ...it, selected: !it.selected } : it)))}
                    className={`cursor-pointer p-2 rounded-xl border transition-all flex flex-col items-center gap-1.5 bg-white dark:bg-slate-900 ${
                      pg.selected ? 'border-ocean-600 ring-2 ring-ocean-500/30' : 'border-slate-200 dark:border-slate-800 hover:border-ocean-400'
                    }`}
                  >
                    <div className="w-full h-32 flex items-center justify-center overflow-hidden bg-slate-50 dark:bg-slate-950 rounded relative">
                      <img
                        src={`${API_BASE}/api/doctools/pdf/thumb?path=${encodeURIComponent(singlePdf)}&page=${pg.index}&width=160`}
                        alt={`第${pg.index + 1}页`}
                        className="max-h-full max-w-full object-contain transition-transform"
                        style={{ transform: `rotate(${pg.rotate}deg)` }}
                      />
                      <button
                        title="放大检视"
                        onClick={(e) => {
                          e.stopPropagation();
                          setZoomPage(pg.index);
                        }}
                        className="absolute top-1 right-1 p-1 rounded bg-slate-900/60 text-white hover:bg-ocean-600"
                      >
                        <Eye className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="text-[11px] text-slate-500">原第 {pg.index + 1} 页 {pg.rotate ? `· ${pg.rotate}°` : ''}</div>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button disabled={i === 0} onClick={() => setSinglePages((a) => { const n = [...a]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })} className="px-1.5 py-0.5 rounded border text-[10px] disabled:opacity-30">←</button>
                      <button onClick={() => setSinglePages((a) => a.map((it, k) => (k === i ? { ...it, rotate: (it.rotate + 90) % 360 } : it)))} className="p-1 rounded border hover:bg-slate-100"><RotateCw className="w-3 h-3" /></button>
                      <button onClick={() => setSinglePages((a) => a.filter((_, k) => k !== i))} className="p-1 rounded border text-red-500 hover:bg-red-50"><Trash2 className="w-3 h-3" /></button>
                      <button disabled={i === singlePages.length - 1} onClick={() => setSinglePages((a) => { const n = [...a]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })} className="px-1.5 py-0.5 rounded border text-[10px] disabled:opacity-30">→</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </main>

          {/* 右栏：批量快捷操作与导出 */}
          <aside className="w-[240px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between gap-3 overflow-y-auto">
            <div className="space-y-3">
              <div className="font-bold text-slate-700 dark:text-slate-200">参数与批量操作</div>
              {pdfMode === 'merge' && (
                <div>
                  <label className="text-slate-500 block mb-1">合并后文件名</label>
                  <input value={mergeName} onChange={(e) => setMergeName(e.target.value)} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                </div>
              )}
              {pdfMode === 'organize' && singlePages.length > 0 && (
                <div className="space-y-2">
                  <div className="text-slate-500">快捷选中：</div>
                  <div className="grid grid-cols-3 gap-1">
                    <button onClick={() => setSinglePages((a) => a.map((x) => ({ ...x, selected: true })))} className="py-1 rounded border hover:bg-slate-50">全选</button>
                    <button onClick={() => setSinglePages((a) => a.map((x, idx) => ({ ...x, selected: idx % 2 === 0 })))} className="py-1 rounded border hover:bg-slate-50">奇数页</button>
                    <button onClick={() => setSinglePages((a) => a.map((x, idx) => ({ ...x, selected: idx % 2 === 1 })))} className="py-1 rounded border hover:bg-slate-50">偶数页</button>
                  </div>
                  <button onClick={() => setSinglePages((a) => a.map((x) => (x.selected ? { ...x, rotate: (x.rotate + 90) % 360 } : x)))} className="w-full py-1.5 rounded border border-ocean-500/40 text-ocean-700 dark:text-blue-300">选中页批量顺时针旋转 90°</button>
                  <button onClick={() => setSinglePages((a) => a.filter((x) => !x.selected))} className="w-full py-1.5 rounded border border-red-300 text-red-600">删除已选中页面</button>
                </div>
              )}
              {pdfMode === 'split' && (
                <div className="space-y-2.5">
                  <label className="flex items-center gap-1.5"><input type="radio" checked={splitMode === 'range'} onChange={() => setSplitMode('range')} /> 按页码范围提取</label>
                  <input value={splitRange} onChange={(e) => setSplitRange(e.target.value)} placeholder="如 1-3,5,8-10" className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                  <label className="flex items-center gap-1.5"><input type="radio" checked={splitMode === 'every_n'} onChange={() => setSplitMode('every_n')} /> 按每 N 页拆成多份</label>
                  <input type="number" min={1} value={splitEvery} onChange={(e) => setSplitEvery(Math.max(1, Number(e.target.value) || 1))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                </div>
              )}
            </div>

            <button
              disabled={busy || (pdfMode === 'merge' ? mergeFiles.length < 2 : !singlePdf || singlePages.length === 0)}
              onClick={() =>
                runAction(async () => {
                  if (pdfMode === 'merge') {
                    const r = await apiFetch<{ output_path: string; page_count: number }>('/api/doctools/pdf/merge', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ files: mergeFiles, output_name: mergeName }),
                    });
                    setLastOutFiles([r.output_path]);
                    setMsg(`合并完成（共 ${r.page_count} 页）`);
                  } else if (pdfMode === 'organize') {
                    const r = await apiFetch<{ output_path: string; page_count: number }>('/api/doctools/pdf/organize', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ path: singlePdf, pages: singlePages.map(({ index, rotate }) => ({ index, rotate })) }),
                    });
                    setLastOutFiles([r.output_path]);
                    setMsg(`页面整理完成（共 ${r.page_count} 页）`);
                  } else {
                    const r = await apiFetch<{ output_files: string[]; count: number }>('/api/doctools/pdf/split', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ path: singlePdf, mode: splitMode, page_range: splitRange, every_n: splitEvery }),
                    });
                    setLastOutFiles(r.output_files);
                    setMsg(`拆分完成，共输出 ${r.count} 份 PDF`);
                  }
                })
              }
              className="w-full py-2.5 rounded-lg bg-ocean-600 hover:bg-ocean-700 disabled:bg-slate-300 text-white font-medium flex items-center justify-center gap-1.5"
            >
              {pdfMode === 'split' ? <Scissors className="w-3.5 h-3.5" /> : <ArrowRightCircle className="w-3.5 h-3.5" />}
              {busy ? '处理中...' : pdfMode === 'merge' ? `合并导出 (${mergeFiles.length} 份)` : pdfMode === 'split' ? '立即拆分导出' : '导出整理后 PDF'}
            </button>
          </aside>
        </div>
      )}

      {/* ================= 2. 一键格式互转（满屏三栏） ================= */}
      {sub === 'convert' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <aside className="w-[240px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5 flex flex-col">
            <div className="font-bold">转换方向</div>
            {([['img2pdf', '多图合成 PDF'], ['word2pdf', 'Word (.docx) 转 PDF'], ['pdf2img', 'PDF 转高清图片 / 长图']] as const).map(([k, lbl]) => (
              <button key={k} onClick={() => { setConvKind(k); setConvFiles([]); }} className={`w-full text-left px-3 py-2 rounded-lg border font-medium ${convKind === k ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-200' : 'border-slate-200 dark:border-slate-800'}`}>
                {lbl}
              </button>
            ))}
            <button
              onClick={async () => {
                const exts = convKind === 'img2pdf' ? ['jpg', 'jpeg', 'png', 'bmp', 'webp'] : convKind === 'word2pdf' ? ['docx'] : ['pdf'];
                const fs = await pickNativeFiles(exts, false, '选择待转换文件');
                if (fs?.length) setConvFiles(convKind === 'pdf2img' ? [fs[0]] : fs);
              }}
              className="w-full py-2 rounded-lg bg-ocean-600 text-white font-medium"
            >
              选择源文件 ({convFiles.length})
            </button>
          </aside>
          <main className="flex-1 overflow-y-auto p-4">
            {convFiles.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-400">请在左侧选择需要转换的文件，所有转换 100% 本地离线完成</div>
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {convFiles.map((f, i) => (
                  <div key={`${f}-${i}`} className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{i + 1}. {nameOf(f)}</span>
                    <button onClick={() => setConvFiles((a) => a.filter((_, k) => k !== i))} className="text-red-500 shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
              </div>
            )}
          </main>
          <aside className="w-[260px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="font-bold">输出参数设置</div>
              {convKind === 'img2pdf' && (
                <div>
                  <label className="text-slate-500 block mb-1">页面尺寸模式</label>
                  <select value={imgPageMode} onChange={(e) => setImgPageMode(e.target.value as 'a4' | 'original')} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950">
                    <option value="a4">统一适应标准 A4 页面</option>
                    <option value="original">按原图宽高无损建页</option>
                  </select>
                </div>
              )}
              {convKind === 'pdf2img' && (
                <div className="space-y-2.5">
                  <div><label className="text-slate-500 block mb-1">图片格式</label><select value={pdf2Fmt} onChange={(e) => setPdf2Fmt(e.target.value as 'png' | 'jpg')} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950"><option value="png">PNG 无损</option><option value="jpg">JPG 轻量</option></select></div>
                  <div><label className="text-slate-500 block mb-1">清晰度 DPI</label><select value={pdf2Dpi} onChange={(e) => setPdf2Dpi(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950"><option value={120}>120 DPI（屏幕分享）</option><option value={150}>150 DPI（高清推荐）</option><option value={220}>220 DPI（打印级）</option></select></div>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={pdf2Long} onChange={(e) => setPdf2Long(e.target.checked)} /> 合并为一张竖向长图</label>
                </div>
              )}
            </div>
            <button
              disabled={busy || convFiles.length === 0}
              onClick={() =>
                runAction(async () => {
                  if (convKind === 'img2pdf') {
                    const r = await apiFetch<{ output_path: string; page_count: number }>('/api/doctools/convert/images-to-pdf', {
                      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: convFiles, page_mode: imgPageMode }),
                    });
                    setLastOutFiles([r.output_path]);
                    setMsg(`合成成功（${r.page_count} 页）`);
                  } else if (convKind === 'word2pdf') {
                    const r = await apiFetch<{ output_files: string[]; errors: string[] }>('/api/doctools/convert/word-to-pdf', {
                      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: convFiles }),
                    });
                    setLastOutFiles(r.output_files);
                    setMsg(`转换完成：成功 ${r.output_files.length} 份`);
                  } else {
                    const r = await apiFetch<{ output_files: string[]; count: number }>('/api/doctools/convert/pdf-to-images', {
                      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: convFiles[0], fmt: pdf2Fmt, dpi: pdf2Dpi, merge_long: pdf2Long }),
                    });
                    setLastOutFiles(r.output_files);
                    setMsg(`导出完成（共 ${r.count} 张）`);
                  }
                })
              }
              className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-medium"
            >
              {busy ? '转换中...' : '立即执行转换'}
            </button>
          </aside>
        </div>
      )}

      {/* ================= 3. PDF 表格提取（所见即所得可编辑工作台） ================= */}
      {sub === 'tables' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <aside className="w-[230px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col gap-2.5">
            <button
              onClick={async () => {
                const fs = await pickNativeFiles(['pdf'], false, '选择含表格的 PDF');
                if (!fs?.[0]) return;
                setTablePdf(fs[0]);
                await runAction(async () => {
                  const r = await apiFetch<{ tables: PreviewTable[]; table_count: number }>('/api/doctools/pdf/preview-tables', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: fs[0] }),
                  });
                  setPreviewTables(r.tables);
                  setActiveTableIdx(0);
                  setMsg(`已识别 ${r.table_count} 张表格，可在右侧直接双击修改单元格再导出`);
                });
              }}
              className="w-full py-2 rounded-lg bg-ocean-600 text-white font-medium"
            >
              导入 PDF 并识别表格
            </button>
            <div className="flex-1 overflow-y-auto space-y-1">
              {previewTables.map((tb, idx) => (
                <button
                  key={idx}
                  onClick={() => setActiveTableIdx(idx)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border ${idx === activeTableIdx ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 font-medium' : 'border-slate-200 dark:border-slate-800'}`}
                >
                  <div>{tb.name}</div>
                  <div className="text-[10px] text-slate-400">{tb.row_count} 行 × {tb.col_count} 列</div>
                </button>
              ))}
            </div>
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={mergeSheets} onChange={(e) => setMergeSheets(e.target.checked)} /> 多表合并同一工作表</label>
              <select value={tableFmt} onChange={(e) => setTableFmt(e.target.value as 'xlsx' | 'csv')} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950">
                <option value="xlsx">导出规范 Excel (.xlsx)</option>
                <option value="csv">导出通用 CSV (.csv)</option>
              </select>
              <button
                disabled={busy || previewTables.length === 0}
                onClick={() =>
                  runAction(async () => {
                    const r = await apiFetch<{ output_path: string }>('/api/doctools/pdf/export-edited-tables', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ source_path: tablePdf, tables: previewTables, merge_sheets: mergeSheets, fmt: tableFmt }),
                    });
                    setLastOutFiles([r.output_path]);
                    setMsg(`表格导出成功：${r.output_path}`);
                  })
                }
                className="w-full py-2 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> 导出校正后表格
              </button>
            </div>
          </aside>
          <main className="flex-1 overflow-auto p-4">
            {!activeTable ? (
              <div className="h-full flex items-center justify-center text-slate-400">请在左侧导入文本型 PDF，识别出的规则表格可在此直接预览与微调错字</div>
            ) : (
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-auto">
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {activeTable.rows.map((row, ri) => (
                      <tr key={ri} className={ri === 0 ? 'bg-slate-100 dark:bg-slate-800 font-semibold' : 'border-t border-slate-100 dark:border-slate-800'}>
                        <td className="px-2 py-1 text-slate-400 border-r w-8 text-center">{ri + 1}</td>
                        {row.map((cell, ci) => (
                          <td key={ci} className="p-0.5 border-r border-slate-100 dark:border-slate-800 min-w-[90px]">
                            <input
                              value={cell}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPreviewTables((prev) =>
                                  prev.map((tb, ti) =>
                                    ti !== activeTableIdx ? tb : { ...tb, rows: tb.rows.map((r, rIdx) => (rIdx !== ri ? r : r.map((c, cIdx) => (cIdx === ci ? val : c)))) },
                                  ),
                                );
                              }}
                              className="w-full px-1.5 py-1 bg-transparent outline-none focus:bg-ocean-50/60 dark:focus:bg-ocean-900/30"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </main>
        </div>
      )}

      {/* ================= 4. 文档比对（字词级精准红绿高亮 + 差异跳转目录） ================= */}
      {sub === 'compare' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden text-xs">
          <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2 flex-wrap shrink-0">
            <button onClick={async () => { const f = await pickNativeFiles(['docx', 'pdf', 'txt'], false, '选择旧版文档'); if (f?.[0]) setOldDoc(f[0]); }} className="px-2.5 py-1.5 rounded border hover:bg-slate-50 dark:hover:bg-slate-800">
              旧版：{oldDoc ? nameOf(oldDoc) : '点击选择 (.docx / .pdf)'}
            </button>
            <button onClick={async () => { const f = await pickNativeFiles(['docx', 'pdf', 'txt'], false, '选择新版文档'); if (f?.[0]) setNewDoc(f[0]); }} className="px-2.5 py-1.5 rounded border hover:bg-slate-50 dark:hover:bg-slate-800">
              新版：{newDoc ? nameOf(newDoc) : '点击选择 (.docx / .pdf)'}
            </button>
            <label className="flex items-center gap-1"><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> 仅看差异</label>
            <button
              disabled={busy || !oldDoc || !newDoc}
              onClick={() =>
                runAction(async () => {
                  const r = await apiFetch<NonNullable<typeof cmpResult>>('/api/doctools/compare', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old_path: oldDoc, new_path: newDoc, export_html: false }),
                  });
                  setCmpResult(r);
                  setActiveDiffCursor(0);
                })
              }
              className="px-3.5 py-1.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium"
            >
              开始红线比对
            </button>
            {cmpResult && (
              <>
                <span className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 font-medium">
                  相似度 {cmpResult.summary.similarity}% · <span className="text-emerald-600">+{cmpResult.summary.added}</span> · <span className="text-red-600">-{cmpResult.summary.removed}</span> · <span className="text-amber-600">~{cmpResult.summary.modified}</span>
                </span>
                <div className="flex items-center gap-1 ml-auto">
                  <button disabled={diffIndices.length === 0} onClick={() => jumpDiff(activeDiffCursor - 1)} className="px-2 py-1 rounded border hover:bg-slate-100 flex items-center gap-0.5"><ChevronUp className="w-3.5 h-3.5" /> 上一处</button>
                  <button disabled={diffIndices.length === 0} onClick={() => jumpDiff(activeDiffCursor + 1)} className="px-2 py-1 rounded border hover:bg-slate-100 flex items-center gap-0.5">下一处 <ChevronDown className="w-3.5 h-3.5" /></button>
                  <button
                    onClick={() =>
                      runAction(async () => {
                        const r = await apiFetch<NonNullable<typeof cmpResult>>('/api/doctools/compare', {
                          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old_path: oldDoc, new_path: newDoc, export_html: true }),
                        });
                        if (r.report_path) {
                          setLastOutFiles([r.report_path]);
                          setMsg(`已导出差异报告：${r.report_path}`);
                        }
                      })
                    }
                    className="px-2.5 py-1 rounded bg-emerald-600 text-white"
                  >
                    导出核对报告
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="flex-1 min-h-0 flex overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3">
              {!cmpResult ? (
                <div className="h-full flex items-center justify-center text-slate-400">选择新旧两份合同或标书（支持 Word / PDF 跨格式比对），点击「开始红线比对」</div>
              ) : (
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {cmpResult.diffs.map((d, i) => {
                    if (onlyDiff && d.type === 'equal') return null;
                    return (
                      <div
                        key={i}
                        ref={(el) => { diffRowRefs.current[i] = el; }}
                        className={`grid grid-cols-2 gap-3 px-3 py-2 leading-relaxed ${
                          d.type === 'insert'
                            ? 'bg-emerald-50/60 dark:bg-emerald-950/25'
                            : d.type === 'delete'
                              ? 'bg-red-50/60 dark:bg-red-950/25'
                              : d.type === 'replace'
                                ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                : ''
                        }`}
                      >
                        <div className="break-all">
                          <span className="text-[10px] font-mono text-slate-400 mr-2">[{d.old_line ?? '-'}]</span>
                          {d.old_chunks ? (
                            d.old_chunks.map((c, ci) => (
                              <span key={ci} className={c.op === 'del' ? 'bg-red-200 dark:bg-red-900/70 text-red-900 dark:text-red-100 line-through px-0.5 rounded' : ''}>{c.text}</span>
                            ))
                          ) : (
                            <span className={d.type === 'delete' ? 'text-red-700 dark:text-red-300 line-through' : ''}>{d.old || <span className="text-slate-300">（无）</span>}</span>
                          )}
                        </div>
                        <div className="break-all border-l border-slate-200/70 dark:border-slate-800 pl-3">
                          <span className="text-[10px] font-mono text-slate-400 mr-2">[{d.new_line ?? '-'}]</span>
                          {d.new_chunks ? (
                            d.new_chunks.map((c, ci) => (
                              <span key={ci} className={c.op === 'ins' ? 'bg-emerald-200 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-100 font-semibold px-0.5 rounded' : ''}>{c.text}</span>
                            ))
                          ) : (
                            <span className={d.type === 'insert' ? 'text-emerald-700 dark:text-emerald-300 font-medium' : ''}>{d.new || <span className="text-slate-300">（已删）</span>}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {/* 右侧差异导航目录 */}
            {cmpResult && diffIndices.length > 0 && (
              <aside className="w-[230px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
                <div className="px-3 py-2 border-b font-semibold">差异导航 ({diffIndices.length} 处)</div>
                <div className="flex-1 overflow-y-auto p-2 space-y-1">
                  {diffIndices.map((rowIdx, pos) => {
                    const d = cmpResult.diffs[rowIdx];
                    const badge = d.type === 'insert' ? '增' : d.type === 'delete' ? '删' : '改';
                    const cls = d.type === 'insert' ? 'bg-emerald-100 text-emerald-700' : d.type === 'delete' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700';
                    return (
                      <button
                        key={rowIdx}
                        onClick={() => jumpDiff(pos)}
                        className={`w-full text-left px-2 py-1.5 rounded-lg border text-[11px] flex items-center gap-1.5 ${pos === activeDiffCursor ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20' : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                      >
                        <span className={`px-1 rounded text-[10px] font-bold shrink-0 ${cls}`}>{badge}</span>
                        <span className="truncate">{d.new || d.old}</span>
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* ================= 5. 关键信息提取（满屏三栏 + 上下文出处） ================= */}
      {sub === 'extract' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <aside className="w-[260px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col gap-2.5">
            <button onClick={async () => { const f = await pickNativeFiles(['docx', 'pdf', 'txt'], false, '选择文档'); if (f?.length) setExtFiles(f); }} className="w-full py-1.5 rounded-lg bg-ocean-600 text-white font-medium">
              选择文档 ({extFiles.length})
            </button>
            <textarea rows={6} value={extText} onChange={(e) => setExtText(e.target.value)} placeholder="也可直接粘贴文本..." className="w-full p-2 rounded-lg border bg-white dark:bg-slate-950" />
            <div className="font-semibold text-slate-500">提取规则勾选</div>
            <div className="flex flex-wrap gap-1">
              {([['phone', '手机号'], ['tel', '座机'], ['email', '邮箱'], ['idcard', '身份证'], ['uscc', '信用代码'], ['amount', '金额'], ['url', '网址'], ['date', '日期']] as const).map(([k, lbl]) => (
                <label key={k} className="flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 cursor-pointer">
                  <input type="checkbox" checked={extCats.includes(k)} onChange={(e) => setExtCats((p) => (e.target.checked ? [...p, k] : p.filter((x) => x !== k)))} /> {lbl}
                </label>
              ))}
            </div>
            <input value={extCustom} onChange={(e) => setExtCustom(e.target.value)} placeholder="可选自定义正则（如 HT-\d+）" className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-1.5 mt-auto">
              <button disabled={busy} onClick={() => runAction(async () => { const r = await apiFetch<{ items: typeof extItems; count: number }>('/api/doctools/extract-info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: extFiles, raw_text: extText, categories: extCats, custom_regex: extCustom, export_excel: false }) }); setExtItems(r.items); setMsg(`共提取 ${r.count} 条`); })} className="py-2 rounded-lg bg-ocean-600 text-white font-medium">立即提取</button>
              <button disabled={busy} onClick={() => runAction(async () => { const r = await apiFetch<{ items: typeof extItems; count: number; excel_path: string }>('/api/doctools/extract-info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: extFiles, raw_text: extText, categories: extCats, custom_regex: extCustom, export_excel: true }) }); setExtItems(r.items); if (r.excel_path) { setLastOutFiles([r.excel_path]); setMsg(`已导出 ${r.count} 条至 Excel`); } })} className="py-2 rounded-lg bg-emerald-600 text-white font-medium">导出 Excel</button>
            </div>
          </aside>
          <main className="flex-1 flex flex-col min-w-0 p-3 space-y-2 overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <input value={extFilter} onChange={(e) => setExtFilter(e.target.value)} placeholder="在提取结果中二次筛选..." className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-slate-900 w-64" />
              {filteredExt.length > 0 && (
                <button onClick={() => { navigator.clipboard.writeText(filteredExt.map((x) => x.value).join('\n')); setMsg(`已复制 ${filteredExt.length} 条结果`); }} className="text-ocean-600 hover:underline flex items-center gap-1"><Copy className="w-3.5 h-3.5" /> 复制当前列 ({filteredExt.length})</button>
              )}
            </div>
            <div className="flex-1 overflow-auto bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 sticky top-0">
                  <tr><th className="p-2 w-24">类别</th><th className="p-2 w-56">提取值</th><th className="p-2">原文上下文出处</th><th className="p-2 w-32">来源</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExt.length === 0 ? (
                    <tr><td colSpan={4} className="py-16 text-center text-slate-400">暂无提取结果</td></tr>
                  ) : (
                    filteredExt.map((it, i) => (
                      <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="p-2 text-ocean-600 font-medium">{it.category}</td>
                        <td className="p-2 font-mono font-semibold">{it.value}</td>
                        <td className="p-2 text-slate-500 truncate max-w-md" title={it.context}>{it.context || '-'}</td>
                        <td className="p-2 text-slate-400 truncate">{it.source}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </main>
        </div>
      )}

      {/* ================= 6. 公文 / 文本清洗（满屏双栏编辑器 + 右侧规则方案） ================= */}
      {sub === 'clean_text' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <div className="flex-1 grid grid-cols-2 gap-3 p-3 min-w-0">
            <div className="flex flex-col gap-1.5 min-h-0">
              <div className="flex justify-between font-medium text-slate-500"><span>原始文本（{cleanIn.length} 字）</span><button onClick={() => setCleanIn('')} className="hover:text-red-500">清空</button></div>
              <textarea value={cleanIn} onChange={(e) => setCleanIn(e.target.value)} placeholder="粘贴从 PDF、网页或微信复制过来的杂乱文字..." className="flex-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono resize-none" />
            </div>
            <div className="flex flex-col gap-1.5 min-h-0">
              <div className="flex justify-between font-medium text-slate-500">
                <span>清洗结果（{cleanOut.length} 字）</span>
                {cleanOut && <button onClick={() => { navigator.clipboard.writeText(cleanOut); setMsg('已复制清洗结果'); }} className="text-ocean-600 hover:underline flex items-center gap-1"><Copy className="w-3 h-3" /> 一键复制</button>}
              </div>
              <textarea readOnly value={cleanOut} placeholder="点击右侧「一键清洗」立即生成规整公文文本..." className="flex-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono resize-none" />
            </div>
          </div>
          <aside className="w-[250px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="font-bold">清洗方案预设</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={() => { setOptBreaks(true); setOptBlank(true); setOptSpaces(true); setOptPunct(true); setOptDedup(false); setOptSort(false); }} className="py-1.5 rounded border hover:bg-ocean-50 text-[11px]">PDF复制修复</button>
                <button onClick={() => { setOptBreaks(false); setOptBlank(true); setOptSpaces(true); setOptPunct(false); setOptDedup(true); setOptSort(true); }} className="py-1.5 rounded border hover:bg-ocean-50 text-[11px]">名单去重排序</button>
              </div>
              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={optBreaks} onChange={(e) => setOptBreaks(e.target.checked)} /> 修复 PDF 非句末断行</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={optBlank} onChange={(e) => setOptBlank(e.target.checked)} /> 去除多余空行</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={optSpaces} onChange={(e) => setOptSpaces(e.target.checked)} /> 清理首尾与连续空格</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={optPunct} onChange={(e) => setOptPunct(e.target.checked)} /> 规范中文全角标点</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={optDedup} onChange={(e) => setOptDedup(e.target.checked)} /> 按行去重</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={optSort} onChange={(e) => setOptSort(e.target.checked)} /> 按行排序</label>
              </div>
              <div>
                <label className="text-slate-500 block mb-1">批量替换词表（每行 旧=&gt;新）</label>
                <textarea rows={4} value={replaceRules} onChange={(e) => setReplaceRules(e.target.value)} placeholder={"旧公司名=>新公司名\n2025年=>2026年"} className="w-full p-2 rounded border bg-white dark:bg-slate-950 font-mono" />
              </div>
            </div>
            <button
              disabled={busy || !cleanIn.trim()}
              onClick={() =>
                runAction(async () => {
                  const r = await apiFetch<{ result: string; orig_chars: number; new_chars: number }>('/api/doctools/clean-text', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: cleanIn, fix_pdf_breaks: optBreaks, remove_blank_lines: optBlank, trim_spaces: optSpaces, dedup_lines: optDedup, sort_lines: optSort, normalize_punct: optPunct, replace_rules: replaceRules }),
                  });
                  setCleanOut(r.result);
                  setMsg(`清洗完成：${r.orig_chars} → ${r.new_chars} 字`);
                })
              }
              className="w-full py-2.5 rounded-lg bg-ocean-600 hover:bg-ocean-700 disabled:bg-slate-300 text-white font-medium"
            >
              一键执行清洗
            </button>
          </aside>
        </div>
      )}

      {/* PDF 单页放大检视弹窗 */}
      {zoomPage !== null && singlePdf && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-6" onClick={() => setZoomPage(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-xl p-3 max-h-[90vh] flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>高清检视：原第 {zoomPage + 1} 页</span>
              <button onClick={() => setZoomPage(null)} className="p-1 rounded hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <img src={`${API_BASE}/api/doctools/pdf/thumb?path=${encodeURIComponent(singlePdf)}&page=${zoomPage}&width=560`} alt="" className="max-h-[78vh] object-contain rounded border" />
          </div>
        </div>
      )}
    </div>
  );
};
