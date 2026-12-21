import React, { useEffect, useRef, useState } from 'react';
import {
  Crop,
  Eraser,
  Eye,
  FolderOpen,
  Plus,
  RotateCcw,
  RotateCw,
  ScanLine,
  Sliders,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch, apiFetchBlobUrl, coreApi, pickNativeFiles } from '../api/client';
import { RelayActionBar } from '../components/CommonUI';
import type { GlobalTaskRecord, ModuleId, RelayPayload } from '../types/common';

interface Stroke {
  points: [number, number][];
  radius_ratio: number;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface FileTransform {
  rotation_deg: number;
  crop: CropRect | null;
  strokes: Stroke[];
}

const EMPTY_TF: FileTransform = { rotation_deg: 0, crop: null, strokes: [] };

export const WhiteboardPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({ incomingRelay, onRelayFiles }) => {
  const [files, setFiles] = useState<string[]>([]);
  const [selIdx, setSelIdx] = useState(0);
  const [previewUrl, setPreviewUrl] = useState('');
  const [showOriginal, setShowOriginal] = useState(false);
  const [zoom, setZoom] = useState(1.0);
  const [tool, setTool] = useState<'none' | 'eraser' | 'crop'>('none');
  const [eraserSize, setEraserSize] = useState(0.025);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [transformsMap, setTransformsMap] = useState<Record<string, FileTransform>>({});
  const [liveCropBox, setLiveCropBox] = useState<CropRect | null>(null);

  const [outputMode, setOutputMode] = useState<'images' | 'merged_pdf' | 'both'>('merged_pdf');
  const [outputFormat, setOutputFormat] = useState<'png' | 'jpg'>('png');
  const [outputSuffix, setOutputSuffix] = useState('_scan');
  const [saveInSource, setSaveInSource] = useState(true);
  const [outputDir, setOutputDir] = useState('');
  const [pdfName, setPdfName] = useState('白板扫描合并文档.pdf');
  const [autoRelay, setAutoRelay] = useState<ModuleId | ''>('');
  const [task, setTask] = useState<GlobalTaskRecord | null>(null);

  const imgRef = useRef<HTMLImageElement>(null);
  const drawingRef = useRef<Stroke | null>(null);
  const cropStartRef = useRef<[number, number] | null>(null);
  const pollRef = useRef<number | null>(null);

  const [settings, setSettings] = useState({
    algorithm_mode: 'whiteboard_color' as 'whiteboard_color' | 'document_bw',
    gamma: 1.0,
    bg_dilate_size: 21,
    bg_blur_size: 41,
    adaptive_block_size: 41,
    adaptive_C: 16,
    black_clip: 15,
    stroke_weight: 0,
    denoise_strength: 3,
    usm_amount: 0.8,
  });

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'whiteboard' && incomingRelay.files.length > 0) {
      setFiles((p) => Array.from(new Set([...p, ...incomingRelay.files])));
    }
  }, [incomingRelay]);

  const curFile = files[selIdx] || '';
  const curTf: FileTransform = (curFile && transformsMap[curFile]) || EMPTY_TF;

  const updateCurTf = (updater: (prev: FileTransform) => FileTransform) => {
    if (!curFile) return;
    setTransformsMap((prev) => ({ ...prev, [curFile]: updater(prev[curFile] || EMPTY_TF) }));
  };

  useEffect(() => {
    if (!curFile) {
      setPreviewUrl('');
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const url = await apiFetchBlobUrl('/api/whiteboard/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: curFile, settings, transform: curTf, show_original: showOriginal }),
        });
        if (alive) {
          setPreviewUrl((old) => {
            if (old) URL.revokeObjectURL(old);
            return url;
          });
        }
      } catch {}
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [curFile, settings, curTf, showOriginal]);

  const getNormPt = (e: React.MouseEvent): [number, number] | null => {
    if (!imgRef.current) return null;
    const r = imgRef.current.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  };

  const onMouseDown = (e: React.MouseEvent) => {
    const pt = getNormPt(e);
    if (!pt || !curFile) return;
    if (tool === 'eraser') {
      drawingRef.current = { points: [pt], radius_ratio: eraserSize };
    } else if (tool === 'crop') {
      cropStartRef.current = pt;
      setLiveCropBox({ x: pt[0], y: pt[1], w: 0.01, h: 0.01 });
    }
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const pt = getNormPt(e);
    if (!pt) return;
    if (drawingRef.current) {
      drawingRef.current.points.push(pt);
    } else if (cropStartRef.current) {
      const [sx, sy] = cropStartRef.current;
      setLiveCropBox({
        x: Math.min(sx, pt[0]),
        y: Math.min(sy, pt[1]),
        w: Math.max(0.02, Math.abs(pt[0] - sx)),
        h: Math.max(0.02, Math.abs(pt[1] - sy)),
      });
    }
  };

  const onMouseUp = () => {
    if (drawingRef.current) {
      const st = drawingRef.current;
      drawingRef.current = null;
      updateCurTf((prev) => ({ ...prev, strokes: [...prev.strokes, st] }));
    } else if (cropStartRef.current && liveCropBox) {
      cropStartRef.current = null;
      if (liveCropBox.w > 0.05 && liveCropBox.h > 0.05) {
        const box = liveCropBox;
        updateCurTf((prev) => ({ ...prev, crop: box }));
        setTool('none');
      }
      setLiveCropBox(null);
    }
  };

  const handleStart = async () => {
    if (files.length === 0) return;
    const st = await apiFetch<GlobalTaskRecord>('/api/whiteboard/batch-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files,
        settings,
        transforms_map: transformsMap,
        output_mode: outputMode,
        output_format: outputFormat,
        output_suffix: outputSuffix,
        save_in_source_dir: saveInSource,
        output_dir: outputDir,
        merged_pdf_name: pdfName,
      }),
    });
    setTask(st);
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const cur = await coreApi.getTask(st.task_id);
      setTask(cur);
      if (cur.status !== 'running' && cur.status !== 'paused') {
        if (pollRef.current) window.clearInterval(pollRef.current);
        if (autoRelay && cur.output_files.length > 0) onRelayFiles(autoRelay, cur.output_files);
      }
    }, 350);
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* 左侧图片队列 */}
      <aside className="w-[240px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-semibold">
          <span className="flex items-center gap-1"><ScanLine className="w-3.5 h-3.5 text-ocean-600" /> 图片队列 ({files.length})</span>
          <div className="flex gap-1">
            <button
              onClick={async () => {
                const res = await pickNativeFiles(['jpg', 'jpeg', 'png', 'bmp', 'webp'], false, '选择白板/文档照片');
                if (res) setFiles((p) => Array.from(new Set([...p, ...res])));
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="添加图片"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={async () => {
                const dir = await pickNativeFiles(undefined, true, '导入图片文件夹');
                if (dir?.[0]) {
                  const sc = await apiFetch<{ files: string[] }>('/api/whiteboard/scan-dir', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dir_path: dir[0] }),
                  });
                  setFiles((p) => Array.from(new Set([...p, ...sc.files])));
                }
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="导入文件夹"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
            {files.length > 0 && <button onClick={() => setFiles([])} className="p-1 text-slate-400 hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1 text-xs">
          {files.map((f, i) => {
            const tf = transformsMap[f];
            const edited = tf && (tf.rotation_deg !== 0 || tf.crop || tf.strokes.length > 0);
            return (
              <div
                key={f}
                onClick={() => setSelIdx(i)}
                className={`p-2 rounded-lg cursor-pointer flex items-center justify-between gap-1 ${
                  i === selIdx ? 'bg-ocean-50 text-ocean-700 font-medium dark:bg-ocean-600/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="truncate">{f.split(/[\\/]/).pop()}</span>
                {edited && <span className="text-[9px] px-1 rounded bg-amber-100 text-amber-700 shrink-0">已编辑</span>}
              </div>
            );
          })}
        </div>
      </aside>

      {/* 中央交互画布（旋转/裁切/橡皮擦/原图对比/缩放） */}
      <main className="flex-1 min-w-0 flex flex-col bg-slate-100 dark:bg-slate-950">
        <div className="h-10 px-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-1.5 text-xs shrink-0 overflow-hidden">
          <div className="flex items-center gap-1 whitespace-nowrap shrink-0">
            <button disabled={!curFile} onClick={() => updateCurTf((p) => ({ ...p, rotation_deg: (p.rotation_deg + 270) % 360 }))} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30" title="左旋 90°"><RotateCcw className="w-3.5 h-3.5" /></button>
            <button disabled={!curFile} onClick={() => updateCurTf((p) => ({ ...p, rotation_deg: (p.rotation_deg + 90) % 360 }))} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30" title="右旋 90°"><RotateCw className="w-3.5 h-3.5" /></button>
            <button disabled={!curFile} onClick={() => setTool((t) => (t === 'crop' ? 'none' : 'crop'))} className={`px-2 py-1 rounded flex items-center gap-1 ${tool === 'crop' ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}><Crop className="w-3.5 h-3.5" /> 裁切</button>
            <button disabled={!curFile} onClick={() => setTool((t) => (t === 'eraser' ? 'none' : 'eraser'))} className={`px-2 py-1 rounded flex items-center gap-1 ${tool === 'eraser' ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}><Eraser className="w-3.5 h-3.5" /> 橡皮擦</button>
            {tool === 'eraser' && (
              <input type="range" min={0.01} max={0.08} step={0.005} value={eraserSize} onChange={(e) => setEraserSize(Number(e.target.value))} title="橡皮擦笔刷粗细" className="w-16 accent-ocean-600" />
            )}
            {curTf.strokes.length > 0 && (
              <button onClick={() => updateCurTf((p) => ({ ...p, strokes: p.strokes.slice(0, -1) }))} className="p-1 rounded hover:bg-slate-100 text-slate-500" title="撤销上一笔擦除"><Undo2 className="w-3.5 h-3.5" /></button>
            )}
            {(curTf.rotation_deg !== 0 || curTf.crop || curTf.strokes.length > 0) && (
              <button onClick={() => updateCurTf(() => EMPTY_TF)} className="text-[11px] text-red-500 hover:underline ml-1">重置编辑</button>
            )}
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <button
              disabled={!curFile}
              onClick={() => setShowOriginal((v) => !v)}
              className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 ${showOriginal ? 'bg-amber-500 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}
            >
              <Eye className="w-3.5 h-3.5" /> {showOriginal ? '当前:原图' : '对比原图'}
            </button>
            <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))} className="p-1 rounded hover:bg-slate-100"><ZoomOut className="w-3.5 h-3.5" /></button>
            <span className="text-[11px] w-8 text-center">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))} className="p-1 rounded hover:bg-slate-100"><ZoomIn className="w-3.5 h-3.5" /></button>
          </div>
        </div>

        <div className="flex-1 overflow-auto flex items-center justify-center p-4">
          {previewUrl ? (
            <div className="relative inline-block" style={{ width: `${Math.round(520 * zoom)}px` }}>
              <img
                ref={imgRef}
                src={previewUrl}
                alt="预览"
                draggable={false}
                onMouseDown={onMouseDown}
                onMouseMove={onMouseMove}
                onMouseUp={onMouseUp}
                className={`w-full h-auto block shadow-lg bg-white ${tool !== 'none' ? 'cursor-crosshair' : ''}`}
              />
              {liveCropBox && (
                <div
                  style={{
                    left: `${liveCropBox.x * 100}%`,
                    top: `${liveCropBox.y * 100}%`,
                    width: `${liveCropBox.w * 100}%`,
                    height: `${liveCropBox.h * 100}%`,
                  }}
                  className="absolute border-2 border-dashed border-ocean-600 bg-ocean-500/15 pointer-events-none"
                />
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-400">请在左侧导入白板照片或手机拍摄的纸质文档</div>
          )}
        </div>
      </main>

      {/* 右侧完整 8 维参数与输出配置 */}
      <aside className="w-[310px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => setSettings({ algorithm_mode: 'whiteboard_color', gamma: 1.0, bg_dilate_size: 21, bg_blur_size: 41, adaptive_block_size: 41, adaptive_C: 16, black_clip: 15, stroke_weight: 0, denoise_strength: 3, usm_amount: 0.8 })}
              className={`py-1.5 rounded border font-medium transition-colors ${
                settings.algorithm_mode === 'whiteboard_color'
                  ? 'border-ocean-600 bg-ocean-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              反光白板(彩字打印)
            </button>
            <button
              onClick={() => setSettings({ algorithm_mode: 'document_bw', gamma: 1.0, bg_dilate_size: 19, bg_blur_size: 39, adaptive_block_size: 35, adaptive_C: 15, black_clip: 0, stroke_weight: 0, denoise_strength: 3, usm_amount: 1.0 })}
              className={`py-1.5 rounded border font-medium transition-colors ${
                settings.algorithm_mode === 'document_bw'
                  ? 'border-ocean-600 bg-ocean-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              黑白扫描件(打印文档)
            </button>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[11px]"><span>曝光亮度 (Gamma)</span><span className="font-mono">{settings.gamma}</span></div>
            <input type="range" min={0.4} max={2.5} step={0.05} value={settings.gamma} onChange={(e) => setSettings({ ...settings, gamma: Number(e.target.value) })} className="w-full accent-ocean-600" />
            <div className="flex justify-between text-[11px]"><span>白底去反光净化力度</span><span className="font-mono">{settings.adaptive_C}</span></div>
            <input type="range" min={0} max={50} value={settings.adaptive_C} onChange={(e) => setSettings({ ...settings, adaptive_C: Number(e.target.value) })} className="w-full accent-ocean-600" />
            <div className="flex justify-between text-[11px]"><span>字迹加深 (黑场截断)</span><span className="font-mono">{settings.black_clip}</span></div>
            <input type="range" min={0} max={128} value={settings.black_clip} onChange={(e) => setSettings({ ...settings, black_clip: Number(e.target.value) })} className="w-full accent-ocean-600" />
            <div className="flex justify-between text-[11px]"><span>笔画粗细 (-3细 ~ +3粗)</span><span className="font-mono">{settings.stroke_weight}</span></div>
            <input type="range" min={-3} max={3} step={1} value={settings.stroke_weight} onChange={(e) => setSettings({ ...settings, stroke_weight: Number(e.target.value) })} className="w-full accent-ocean-600" />
          </div>

          <button onClick={() => setShowAdvanced((v) => !v)} className="w-full py-1 rounded bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 flex items-center justify-center gap-1">
            <Sliders className="w-3 h-3" /> {showAdvanced ? '收起高级算法参数' : '展开高级参数（光照核/锐化/降噪）'}
          </button>

          {showAdvanced && (
            <div className="p-2 rounded bg-slate-50 dark:bg-slate-800/50 space-y-1 text-[11px]">
              <div className="flex justify-between"><span>背景膨胀核</span><span className="font-mono">{settings.bg_dilate_size}</span></div>
              <input type="range" min={3} max={51} step={2} value={settings.bg_dilate_size} onChange={(e) => setSettings({ ...settings, bg_dilate_size: Number(e.target.value) })} className="w-full accent-ocean-600" />
              <div className="flex justify-between"><span>光照估算模糊度</span><span className="font-mono">{settings.bg_blur_size}</span></div>
              <input type="range" min={11} max={151} step={2} value={settings.bg_blur_size} onChange={(e) => setSettings({ ...settings, bg_blur_size: Number(e.target.value) })} className="w-full accent-ocean-600" />
              <div className="flex justify-between"><span>自适应区块大小</span><span className="font-mono">{settings.adaptive_block_size}</span></div>
              <input type="range" min={11} max={151} step={2} value={settings.adaptive_block_size} onChange={(e) => setSettings({ ...settings, adaptive_block_size: Number(e.target.value) })} className="w-full accent-ocean-600" />
              <div className="flex justify-between"><span>USM 锐化强度</span><span className="font-mono">{settings.usm_amount}</span></div>
              <input type="range" min={0} max={3} step={0.1} value={settings.usm_amount} onChange={(e) => setSettings({ ...settings, usm_amount: Number(e.target.value) })} className="w-full accent-ocean-600" />
              <div className="flex justify-between"><span>中值去离散噪点</span><span className="font-mono">{settings.denoise_strength}</span></div>
              <input type="range" min={1} max={9} step={2} value={settings.denoise_strength} onChange={(e) => setSettings({ ...settings, denoise_strength: Number(e.target.value) })} className="w-full accent-ocean-600" />
            </div>
          )}

          <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            <select value={outputMode} onChange={(e) => setOutputMode(e.target.value as typeof outputMode)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="merged_pdf">合并导出为多页 PDF（适合流转签章）</option>
              <option value="images">逐张导出高清图片</option>
              <option value="both">同时导出图片 + 合并 PDF</option>
            </select>
            {outputMode !== 'merged_pdf' && (
              <div className="grid grid-cols-2 gap-1.5">
                <select value={outputFormat} onChange={(e) => setOutputFormat(e.target.value as 'png' | 'jpg')} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="png">PNG 无损</option><option value="jpg">JPG 轻巧</option>
                </select>
                <input type="text" value={outputSuffix} onChange={(e) => setOutputSuffix(e.target.value)} placeholder="后缀 _scan" className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            )}
            {outputMode !== 'images' && (
              <input type="text" value={pdfName} onChange={(e) => setPdfName(e.target.value)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            )}
            <label className="flex items-center gap-1.5 text-[11px]">
              <input type="checkbox" checked={saveInSource} onChange={(e) => setSaveInSource(e.target.checked)} className="accent-ocean-600" />保存在源图片目录
            </label>
            {!saveInSource && (
              <input type="text" value={outputDir} onChange={(e) => setOutputDir(e.target.value)} placeholder="自定义输出目录路径" className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            )}
          </div>
        </div>

        <RelayActionBar
          currentModule="whiteboard"
          actionLabel={`开始扫描增强 (${files.length} 张)`}
          disabled={files.length === 0}
          task={task}
          autoRelayTarget={autoRelay}
          onChangeAutoRelay={setAutoRelay}
          onStart={handleStart}
          onCancel={() => task && coreApi.cancelTask(task.task_id)}
          onRelayFiles={onRelayFiles}
        />
      </aside>
    </div>
  );
};
