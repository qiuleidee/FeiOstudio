import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { API_BASE, apiFetch, coreApi, pickNativeFiles } from '../api/client';
import { RelayActionBar } from '../components/CommonUI';
import type { GlobalTaskRecord, ModuleId, RelayPayload } from '../types/common';

interface InvItem {
  id: string;
  path: string;
  name: string;
  dx_mm: number;
  dy_mm: number;
  scale: number;
}

export const InvoicePage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({ incomingRelay, onRelayFiles }) => {
  const [items, setItems] = useState<InvItem[]>([]);
  const [perPage, setPerPage] = useState<1 | 2 | 4>(2);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [scaleMode, setScaleMode] = useState<'fit' | 'fill'>('fit');
  const [autoTrim, setAutoTrim] = useState(false);
  const [showCutLines, setShowCutLines] = useState(true);
  const [marginMm, setMarginMm] = useState(8);
  const [sortRule, setSortRule] = useState<'import' | 'name_asc' | 'name_desc'>('import');
  const [outName, setOutName] = useState('电子发票A4合并打印.pdf');
  const [sheetIdx, setSheetIdx] = useState(0);
  const [selId, setSelId] = useState<string | null>(null);
  const [autoRelay, setAutoRelay] = useState<ModuleId | ''>('');
  const [task, setTask] = useState<GlobalTaskRecord | null>(null);
  const pollRef = useRef<number | null>(null);

  const importFiles = async (paths: string[]) => {
    const expanded: string[] = [];
    for (const p of paths) {
      if (p.toLowerCase().endsWith('.zip')) {
        try {
          const r = await apiFetch<{ files: string[] }>('/api/invoice/extract-zip', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ zip_path: p }),
          });
          expanded.push(...r.files);
        } catch {}
      } else {
        expanded.push(p);
      }
    }
    if (expanded.length > 0) {
      setItems((prev) => [
        ...prev,
        ...expanded.map((p) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          path: p,
          name: p.split(/[\\/]/).pop() || p,
          dx_mm: 0,
          dy_mm: 0,
          scale: 1.0,
        })),
      ]);
    }
  };

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'invoice' && incomingRelay.files.length > 0) {
      importFiles(incomingRelay.files);
    }
  }, [incomingRelay]);

  const applySort = (rule: 'import' | 'name_asc' | 'name_desc') => {
    setSortRule(rule);
    if (rule === 'name_asc') setItems((p) => [...p].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')));
    else if (rule === 'name_desc') setItems((p) => [...p].sort((a, b) => b.name.localeCompare(a.name, 'zh-CN')));
  };

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const arr = [...prev];
      [arr[idx], arr[target]] = [arr[target], arr[idx]];
      return arr;
    });
  };

  const totalSheets = Math.max(1, Math.ceil(items.length / perPage));
  const curSheetItems = items.slice(sheetIdx * perPage, sheetIdx * perPage + perPage);
  const selItem = items.find((x) => x.id === selId) || null;

  const updateItem = (id: string, patch: Partial<InvItem>) =>
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  // 直接在 A4 画布上鼠标拖动微调发票位置
  const startDragInvoice = (e: React.MouseEvent, inv: InvItem) => {
    e.preventDefault();
    setSelId(inv.id);
    const sx = e.clientX;
    const sy = e.clientY;
    const ix = inv.dx_mm;
    const iy = inv.dy_mm;
    const onMove = (ev: MouseEvent) => {
      updateItem(inv.id, {
        dx_mm: Number(Math.max(-60, Math.min(60, ix + (ev.clientX - sx) / 2)).toFixed(1)),
        dy_mm: Number(Math.max(-60, Math.min(60, iy + (ev.clientY - sy) / 2)).toFixed(1)),
      });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleCompose = async (openAfterPrint = false) => {
    if (items.length === 0) return;
    const st = await apiFetch<GlobalTaskRecord>('/api/invoice/compose-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: items.map((x) => ({ path: x.path, name: x.name, dx_mm: x.dx_mm, dy_mm: x.dy_mm, scale: x.scale })),
        layout: {
          per_page: perPage,
          orientation,
          scale_mode: scaleMode,
          auto_trim_margin: autoTrim,
          margin_mm: marginMm,
          show_cut_lines: showCutLines,
          output_name: outName,
        },
      }),
    });
    setTask(st);
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const cur = await coreApi.getTask(st.task_id);
      setTask(cur);
      if (cur.status !== 'running' && cur.status !== 'paused') {
        if (pollRef.current) window.clearInterval(pollRef.current);
        if (openAfterPrint && cur.output_files[0]) {
          await apiFetch('/api/invoice/open-print', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pdf_path: cur.output_files[0] }),
          });
        } else if (autoRelay && cur.output_files.length > 0) {
          onRelayFiles(autoRelay, cur.output_files);
        }
      }
    }, 350);
  };

  const gridClass =
    perPage === 1
      ? 'grid-cols-1 grid-rows-1'
      : perPage === 2
        ? orientation === 'portrait'
          ? 'grid-cols-1 grid-rows-2'
          : 'grid-cols-2 grid-rows-1'
        : 'grid-cols-2 grid-rows-2';

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      <aside className="w-[248px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-semibold">
          <span className="flex items-center gap-1"><Printer className="w-3.5 h-3.5 text-violet-600" /> 发票队列 ({items.length})</span>
          <div className="flex gap-1">
            <button
              onClick={async () => {
                const res = await pickNativeFiles(['pdf', 'jpg', 'jpeg', 'png', 'zip', 'ofd'], false, '选择电子发票 (PDF/图片/ZIP)');
                if (res) importFiles(res);
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="添加发票文件"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={async () => {
                const dir = await pickNativeFiles(undefined, true, '批量导入发票文件夹');
                if (dir?.[0]) {
                  const sc = await apiFetch<{ files: string[] }>('/api/invoice/scan-dir', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dir_path: dir[0] }),
                  });
                  importFiles(sc.files);
                }
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="导入文件夹"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
            {items.length > 0 && <button onClick={() => setItems([])} className="p-1 text-slate-400 hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>}
          </div>
        </div>
        <div className="px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
          <span className="text-slate-400">预计消耗 {items.length > 0 ? totalSheets : 0} 张 A4</span>
          <select value={sortRule} onChange={(e) => applySort(e.target.value as typeof sortRule)} className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-transparent text-[10px]">
            <option value="import">导入顺序</option><option value="name_asc">名称升序</option><option value="name_desc">名称降序</option>
          </select>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1 text-xs">
          {items.map((it, idx) => (
            <div
              key={it.id}
              onClick={() => { setSelId(it.id); setSheetIdx(Math.floor(idx / perPage)); }}
              className={`group p-1.5 rounded-lg cursor-pointer flex items-center justify-between gap-1 ${
                it.id === selId ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span className="truncate flex-1">{idx + 1}. {it.name}</span>
              <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0">
                <button onClick={(e) => { e.stopPropagation(); moveItem(idx, -1); }} className="p-0.5 hover:text-ocean-600"><ArrowUp className="w-3 h-3" /></button>
                <button onClick={(e) => { e.stopPropagation(); moveItem(idx, 1); }} className="p-0.5 hover:text-ocean-600"><ArrowDown className="w-3 h-3" /></button>
                <button onClick={(e) => { e.stopPropagation(); setItems((p) => p.filter((x) => x.id !== it.id)); }} className="p-0.5 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
              </div>
            </div>
          ))}
        </div>
      </aside>

      {/* 中央 A4 拼版拖拽画布 */}
      <main className="flex-1 min-w-0 flex flex-col bg-slate-100 dark:bg-slate-950">
        <div className="h-10 px-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs shrink-0">
          <div className="flex items-center gap-1.5">
            <button disabled={sheetIdx <= 0} onClick={() => setSheetIdx(sheetIdx - 1)} className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
            <span>第 {sheetIdx + 1} / {totalSheets} 张 A4 纸</span>
            <button disabled={sheetIdx >= totalSheets - 1} onClick={() => setSheetIdx(sheetIdx + 1)} className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
          </div>
          <span className="text-[11px] text-slate-400">按住拖动微调位置 · 鼠标滚轮快速缩放 (10%–500%)</span>
        </div>

        <div className="flex-1 overflow-auto flex items-center justify-center p-5">
          <div
            className={`bg-white shadow-xl ring-1 ring-slate-900/10 grid gap-2 p-3 ${gridClass}`}
            style={{
              width: orientation === 'portrait' ? 420 : 590,
              aspectRatio: orientation === 'portrait' ? '210 / 297' : '297 / 210',
            }}
          >
            {Array.from({ length: perPage }).map((_, slot) => {
              const inv = curSheetItems[slot];
              return (
                <div
                  key={slot}
                  onClick={() => inv && setSelId(inv.id)}
                  onWheel={(e) => {
                    if (!inv) return;
                    e.preventDefault();
                    setSelId(inv.id);
                    const step = e.deltaY < 0 ? 0.1 : -0.1;
                    const next = Math.max(0.1, Math.min(5.0, Number((inv.scale + step).toFixed(2))));
                    updateItem(inv.id, { scale: next });
                  }}
                  className={`relative flex items-center justify-center overflow-hidden ${
                    showCutLines && perPage > 1 ? 'border border-dashed border-slate-300' : ''
                  } ${inv && inv.id === selId ? 'ring-2 ring-violet-500' : ''}`}
                >
                  {inv ? (
                    <img
                      src={`${API_BASE}/api/invoice/preview-item?path=${encodeURIComponent(inv.path)}`}
                      alt={inv.name}
                      draggable={false}
                      onMouseDown={(e) => startDragInvoice(e, inv)}
                      style={{
                        transform: `translate(${inv.dx_mm * 2}px, ${inv.dy_mm * 2}px) scale(${inv.scale})`,
                      }}
                      className={`cursor-move ${scaleMode === 'fill' ? 'w-full h-full object-cover' : 'max-h-full max-w-full object-contain'}`}
                    />
                  ) : (
                    <span className="text-[11px] text-slate-300">空槽位</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </main>

      <aside className="w-[310px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">每页 A4 拼版张数</label>
            <div className="grid grid-cols-3 gap-1.5">
              {([1, 2, 4] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => { setPerPage(n); setSheetIdx(0); }}
                  className={`py-1 rounded border font-medium ${perPage === n ? 'bg-ocean-600 text-white border-ocean-600' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  {n} 合 1
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button onClick={() => setScaleMode('fit')} className={`py-1 rounded border text-[11px] ${scaleMode === 'fit' ? 'bg-ocean-50 border-ocean-500 text-ocean-700 font-medium' : 'border-slate-200 dark:border-slate-700'}`}>完整显示</button>
            <button onClick={() => setScaleMode('fill')} className={`py-1 rounded border text-[11px] ${scaleMode === 'fill' ? 'bg-ocean-50 border-ocean-500 text-ocean-700 font-medium' : 'border-slate-200 dark:border-slate-700'}`}>裁边填满</button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">纸张方向</label>
              <select value={orientation} onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="portrait">A4 纵向</option><option value="landscape">A4 横向</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">页边距 (mm)</label>
              <input type="number" min={0} max={25} value={marginMm} onChange={(e) => setMarginMm(Number(e.target.value) || 0)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 text-[11px]">
            <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={showCutLines} onChange={(e) => setShowCutLines(e.target.checked)} className="accent-ocean-600" />虚线裁剪线</label>
            <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={autoTrim} onChange={(e) => setAutoTrim(e.target.checked)} className="accent-ocean-600" />自动去白边</label>
          </div>

          {selItem && (
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold truncate max-w-[180px]">{selItem.name}</span>
                <button onClick={() => updateItem(selItem.id, { dx_mm: 0, dy_mm: 0, scale: 1.0 })} className="text-[10px] text-ocean-600 hover:underline flex items-center gap-0.5"><RotateCcw className="w-3 h-3" />重置</button>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span>缩放比例 (10%–500%)</span>
                <div className="flex items-center gap-0.5">
                  <input
                    type="number"
                    min={10}
                    max={500}
                    step={5}
                    value={Math.round(selItem.scale * 100)}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (!Number.isNaN(v)) updateItem(selItem.id, { scale: Math.max(0.1, Math.min(5.0, v / 100)) });
                    }}
                    className="w-12 px-1 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px]"
                  />
                  <span>%</span>
                </div>
              </div>
              <input type="range" min={0.1} max={5.0} step={0.05} value={selItem.scale} onChange={(e) => updateItem(selItem.id, { scale: Number(e.target.value) })} className="w-full accent-ocean-600" />
              <div className="grid grid-cols-2 gap-1.5">
                <div><label className="text-[10px] text-slate-500">X偏移mm</label><input type="number" value={selItem.dx_mm} onChange={(e) => updateItem(selItem.id, { dx_mm: Number(e.target.value) || 0 })} className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                <div><label className="text-[10px] text-slate-500">Y偏移mm</label><input type="number" value={selItem.dy_mm} onChange={(e) => updateItem(selItem.id, { dy_mm: Number(e.target.value) || 0 })} className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">导出打印 PDF 文件名</label>
            <input type="text" value={outName} onChange={(e) => setOutName(e.target.value)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>

          <button
            disabled={items.length === 0}
            onClick={() => handleCompose(true)}
            className="w-full py-1.5 rounded-lg border border-violet-500 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/30 disabled:opacity-40 font-medium flex items-center justify-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" /> 合成并直接调用系统打印
          </button>
        </div>

        <RelayActionBar
          currentModule="invoice"
          actionLabel={`仅导出 A4 打印 PDF (${items.length} 张)`}
          disabled={items.length === 0}
          task={task}
          autoRelayTarget={autoRelay}
          onChangeAutoRelay={setAutoRelay}
          onStart={() => handleCompose(false)}
          onCancel={() => task && coreApi.cancelTask(task.task_id)}
          onRelayFiles={onRelayFiles}
        />
      </aside>
    </div>
  );
};
