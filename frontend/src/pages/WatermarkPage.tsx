import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Droplets,
  Eye,
  EyeOff,
  FolderOpen,
  Image as ImgIcon,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Sliders,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { apiFetch, apiFetchBlobUrl, coreApi, pickNativeFiles } from '../api/client';
import { RelayActionBar } from '../components/CommonUI';
import type { GlobalTaskRecord, ModuleId, RelayPayload } from '../types/common';

interface WmLayer {
  id: string;
  name: string;
  enabled: boolean;
  kind: 'text' | 'image';
  text: string;
  font_path: string;
  font_size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  text_align: 'left' | 'center' | 'right';
  color: string;
  stroke_width: number;
  stroke_color: string;
  shadow_enabled: boolean;
  bg_enabled: boolean;
  bg_color: string;
  bg_opacity: number;
  image_path: string;
  scale_percent: number;
  smart_scaling: boolean;
  opacity: number;
  rotation: number;
  tile_mode: 'single' | 'grid' | 'brick';
  tile_gap_x: number;
  tile_gap_y: number;
  anchor: 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br';
  offset_x: number;
  offset_y: number;
}

interface SavedPreset {
  id: string;
  name: string;
  config: { layers?: WmLayer[] };
}

const ANCHORS: WmLayer['anchor'][] = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
const DYN_VARS = ['{filename}', '{date}', '{exif_date}', '{camera}', '{index:000}', '{resolution}'];

const DEFAULT_FONT_PATH = 'C:\\Windows\\Fonts\\STCAIYUN.TTF';

const makeLayer = (kind: 'text' | 'image', idx: number): WmLayer => ({
  id: `wm-${Date.now()}-${idx}`,
  name: kind === 'text' ? `文字图层 ${idx}` : `图片 Logo ${idx}`,
  enabled: true,
  kind,
  text: 'FeiOStudio 仅供内部使用 {date}',
  font_path: DEFAULT_FONT_PATH,
  font_size: 40,
  bold: false,
  italic: false,
  underline: false,
  text_align: 'center',
  color: '#FFFFFF',
  stroke_width: 0,
  stroke_color: '#000000',
  shadow_enabled: true,
  bg_enabled: false,
  bg_color: '#000000',
  bg_opacity: 40,
  image_path: '',
  scale_percent: 20,
  smart_scaling: true,
  opacity: 75,
  rotation: 0,
  tile_mode: 'single',
  tile_gap_x: 160,
  tile_gap_y: 120,
  anchor: kind === 'text' ? 'mc' : 'br',
  offset_x: 0,
  offset_y: 0,
});

const BUILTIN_PRESETS: Record<string, { label: string; layers: WmLayer[] }> = {
  ecommerce: {
    label: '电商防盗图（砖墙斜铺）',
    layers: [
      { ...makeLayer('text', 1), id: 'p-ec-1', name: '主防盗水印', text: '旗舰店实拍 · 盗图必究', color: '#FFFFFF', stroke_width: 1, stroke_color: '#000000', shadow_enabled: true, opacity: 42, rotation: -30, tile_mode: 'brick', tile_gap_x: 150, tile_gap_y: 120 },
    ],
  },
  confidential: {
    label: '内部保密文档（双层红印）',
    layers: [
      { ...makeLayer('text', 1), id: 'p-cf-1', name: '斜向保密底纹', text: '内部机密 · 严禁外传\n{date}', color: '#DC2626', opacity: 28, rotation: -35, tile_mode: 'brick', font_size: 34 },
      { ...makeLayer('text', 2), id: 'p-cf-2', name: '底部编号角标', text: '编号 {index:000} · {filename}', color: '#DC2626', opacity: 75, rotation: 0, tile_mode: 'single', anchor: 'br', font_size: 18, bg_enabled: true, bg_color: '#FFFFFF', bg_opacity: 70 },
    ],
  },
  photo_exif: {
    label: '摄影作品角标（EXIF 参数）',
    layers: [
      { ...makeLayer('text', 1), id: 'p-ph-1', name: '拍摄信息', text: 'Shot on {camera} · {exif_date}', color: '#FFFFFF', opacity: 88, rotation: 0, tile_mode: 'single', anchor: 'bl', font_size: 22, bg_enabled: true, bg_color: '#0F172A', bg_opacity: 55 },
    ],
  },
  logo_corner: {
    label: '极简品牌角标（右下角）',
    layers: [
      { ...makeLayer('text', 1), id: 'p-lg-1', name: '品牌签名', text: '© FeiOStudio · {date}', color: '#0F172A', stroke_width: 1, stroke_color: '#FFFFFF', opacity: 75, rotation: 0, tile_mode: 'single', anchor: 'br', font_size: 24 },
    ],
  },
};

export const WatermarkPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
  engineOnline?: boolean;
}> = ({ incomingRelay, onRelayFiles, engineOnline = true }) => {
  const [files, setFiles] = useState<string[]>([]);
  const [selIdx, setSelIdx] = useState(0);
  const [fileInfo, setFileInfo] = useState<{ kind: string; page_count: number } | null>(null);
  const [pdfPage, setPdfPage] = useState(0);

  const [fonts, setFonts] = useState<{ label: string; path: string }[]>([]);
  const [customPresets, setCustomPresets] = useState<SavedPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [layers, setLayers] = useState<WmLayer[]>([makeLayer('text', 1)]);
  const [activeLayerId, setActiveLayerId] = useState<string>(() => layers[0].id);
  const [rightTab, setRightTab] = useState<'layers' | 'style' | 'output'>('style');

  // 预览画布交互状态
  const [previewUrl, setPreviewUrl] = useState('');
  const [zoom, setZoom] = useState(100);
  const [canvasBg, setCanvasBg] = useState<'checker' | 'light' | 'dark'>('checker');
  const [compareOrig, setCompareOrig] = useState(false);
  const dragRef = useRef<{ startX: number; startY: number; origOx: number; origOy: number } | null>(null);

  // 输出与 PDF 配置
  const [pdfOverlayTop, setPdfOverlayTop] = useState(true);
  const [pdfPageMode, setPdfPageMode] = useState<'all' | 'first' | 'odd' | 'even' | 'custom'>('all');
  const [pdfPageRange, setPdfPageRange] = useState('');
  const [imageFormat, setImageFormat] = useState<'keep' | 'jpg' | 'png' | 'webp'>('keep');
  const [imageQuality, setImageQuality] = useState(92);
  const [clearExif, setClearExif] = useState(false);
  const [conflictPolicy, setConflictPolicy] = useState<'rename' | 'overwrite' | 'skip'>('rename');
  const [parallelJobs, setParallelJobs] = useState(4);
  const [outputDir, setOutputDir] = useState('');
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('_水印');

  const [autoRelay, setAutoRelay] = useState<ModuleId | ''>('');
  const [task, setTask] = useState<GlobalTaskRecord | null>(null);
  const [notice, setNotice] = useState('');
  const pollRef = useRef<number | null>(null);
  const importJsonRef = useRef<HTMLInputElement | null>(null);

  const curLayer = layers.find((l) => l.id === activeLayerId) || layers[0];
  const curFile = files[selIdx] || '';

  // 允许手动输入负号 "-" 与中间态文本，解决无法输入负角度/负偏移问题
  const [rotText, setRotText] = useState(String(curLayer?.rotation ?? 0));
  const [oxText, setOxText] = useState(String(curLayer?.offset_x ?? 0));
  const [oyText, setOyText] = useState(String(curLayer?.offset_y ?? 0));

  useEffect(() => {
    if (!curLayer) return;
    setRotText(String(curLayer.rotation));
    setOxText(String(curLayer.offset_x));
    setOyText(String(curLayer.offset_y));
  }, [curLayer?.id, curLayer?.rotation, curLayer?.offset_x, curLayer?.offset_y]);

  const loadFontsAndPresets = useCallback(async () => {
    try {
      const [fRes, pRes] = await Promise.all([
        apiFetch<{ fonts: { label: string; path: string }[] }>('/api/watermark/fonts'),
        apiFetch<SavedPreset[] | { presets: SavedPreset[] }>('/api/presets?module=watermark').catch(() => []),
      ]);
      if (fRes.fonts?.length) {
        setFonts(fRes.fonts);
        const caiyun = fRes.fonts.find((f) => f.label.includes('华文彩云') || f.path.toLowerCase().includes('stcaiyun'));
        if (caiyun) {
          setLayers((prev) => prev.map((l) => (l.kind === 'text' && (!l.font_path || l.font_path.toLowerCase().includes('stcaiyun')) ? { ...l, font_path: caiyun.path } : l)));
        }
      }
      setCustomPresets(Array.isArray(pRes) ? pRes : pRes?.presets || []);
    } catch {
      // 引擎尚未就绪时忽略，待 engineOnline 变化后自动重试
    }
  }, []);

  useEffect(() => {
    if (engineOnline) loadFontsAndPresets();
  }, [engineOnline, loadFontsAndPresets]);

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'watermark' && incomingRelay.files.length > 0) {
      setFiles((p) => Array.from(new Set([...p, ...incomingRelay.files])));
    }
  }, [incomingRelay]);

  useEffect(() => {
    if (!curFile) {
      setFileInfo(null);
      setPdfPage(0);
      return;
    }
    apiFetch<{ kind: string; page_count: number }>(`/api/watermark/file-info?path=${encodeURIComponent(curFile)}`, { method: 'POST' })
      .then((info) => {
        setFileInfo(info);
        setPdfPage(0);
      })
      .catch(() => setFileInfo(null));
  }, [curFile]);

  const updateCurLayer = (patch: Partial<WmLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === curLayer.id ? { ...l, ...patch } : l)));
  };

  useEffect(() => {
    if (!curFile) {
      setPreviewUrl('');
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const url = await apiFetchBlobUrl('/api/watermark/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: curFile,
            page: pdfPage,
            skip_watermark: compareOrig,
            config: { layers },
          }),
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
      window.clearTimeout(t);
    };
  }, [curFile, pdfPage, compareOrig, layers]);

  const addLayer = async (kind: 'text' | 'image') => {
    if (layers.length >= 10) {
      setNotice('最多支持同时叠加 10 个水印图层');
      return;
    }
    const nl = makeLayer(kind, layers.length + 1);
    if (kind === 'image') {
      const picked = await pickNativeFiles(['png', 'webp', 'jpg', 'jpeg'], false, '选择水印 Logo 图片');
      if (!picked || !picked[0]) return;
      nl.image_path = picked[0];
      nl.name = picked[0].split(/[\\/]/).pop() || nl.name;
    }
    setLayers((p) => [...p, nl]);
    setActiveLayerId(nl.id);
    setRightTab('style');
  };

  const duplicateLayer = (l: WmLayer) => {
    if (layers.length >= 10) return;
    const copy: WmLayer = { ...l, id: `wm-${Date.now()}`, name: `${l.name} 副本`, offset_x: l.offset_x + 20, offset_y: l.offset_y + 20 };
    setLayers((p) => [...p, copy]);
    setActiveLayerId(copy.id);
  };

  const moveLayer = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= layers.length) return;
    setLayers((prev) => {
      const arr = [...prev];
      [arr[idx], arr[target]] = [arr[target], arr[idx]];
      return arr;
    });
  };

  const removeLayer = (id: string) => {
    if (layers.length <= 1) {
      setNotice('至少保留一个水印图层');
      return;
    }
    setLayers((prev) => {
      const next = prev.filter((l) => l.id !== id);
      if (activeLayerId === id && next[0]) setActiveLayerId(next[0].id);
      return next;
    });
  };

  const handleSaveCustomPreset = async () => {
    const name = newPresetName.trim();
    if (!name) {
      setNotice('请先输入自定义预设名称');
      return;
    }
    try {
      await apiFetch('/api/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ module: 'watermark', name, description: `${layers.length} 个水印图层`, config: { layers } }),
      });
      setNewPresetName('');
      await loadFontsAndPresets();
      setNotice(`已保存自定义预设「${name}」`);
    } catch (e) {
      setNotice(`保存预设失败：${e}`);
    }
  };

  const handleDeleteCustomPreset = async (id: string) => {
    await apiFetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    await loadFontsAndPresets();
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify({ layers }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'FeiOStudio_水印预设.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (Array.isArray(parsed.layers) && parsed.layers.length > 0) {
          const normalized = parsed.layers.map((x: Partial<WmLayer>, idx: number) => ({ ...makeLayer(x.kind === 'image' ? 'image' : 'text', idx + 1), ...x }));
          setLayers(normalized);
          setActiveLayerId(normalized[0].id);
          setNotice(`已导入 ${normalized.length} 个水印图层`);
        }
      } catch {
        setNotice('预设 JSON 格式无效');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const runBatchForFiles = async (targetFiles: string[]) => {
    if (targetFiles.length === 0) return;
    setNotice('');
    const st = await apiFetch<GlobalTaskRecord>('/api/watermark/batch-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: targetFiles,
        config: {
          layers,
          pdf_overlay_top: pdfOverlayTop,
          pdf_page_mode: pdfPageMode,
          pdf_page_range: pdfPageRange,
          image_format: imageFormat,
          image_quality: imageQuality,
          clear_exif: clearExif,
          conflict_policy: conflictPolicy,
          parallel_jobs: parallelJobs,
          save_in_source_dir: !outputDir.trim(),
          output_dir: outputDir,
          prefix,
          suffix,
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
        if (autoRelay && cur.output_files.length > 0) onRelayFiles(autoRelay, cur.output_files);
      }
    }, 350);
  };

  const failedFiles = (task?.items || []).filter((it) => it.status === 'failed').map((it) => it.source_path);

  const bgClass =
    canvasBg === 'dark'
      ? 'bg-slate-900'
      : canvasBg === 'light'
      ? 'bg-white'
      : 'bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:14px_14px] bg-slate-100 dark:bg-slate-950';

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* 左侧待加水印文件队列 */}
      <aside className="w-[235px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="px-2.5 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-semibold">
          <span className="flex items-center gap-1 whitespace-nowrap"><Droplets className="w-3.5 h-3.5 text-cyan-600" /> 待加水印 ({files.length})</span>
          <div className="flex gap-1">
            <button
              title="添加文件"
              onClick={async () => {
                const res = await pickNativeFiles(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'bmp', 'mp4', 'mov', 'mkv', 'avi'], false, '选择图片/PDF/视频');
                if (res) setFiles((p) => Array.from(new Set([...p, ...res])));
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              title="扫描文件夹"
              onClick={async () => {
                const dirs = await pickNativeFiles([], true, '选择要批量扫描的文件夹');
                if (!dirs || !dirs[0]) return;
                const res = await apiFetch<{ files: string[]; count: number }>(`/api/watermark/scan-dir?directory=${encodeURIComponent(dirs[0])}`, { method: 'POST' });
                if (res.files.length > 0) setFiles((p) => Array.from(new Set([...p, ...res.files])));
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
            {files.length > 0 && (
              <button title="清空列表" onClick={() => { setFiles([]); setSelIdx(0); setTask(null); }} className="p-1 text-slate-400 hover:text-red-500">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {failedFiles.length > 0 && (
          <div className="px-2 py-1.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 flex items-center justify-between text-[11px] text-red-600">
            <span>失败 {failedFiles.length} 个</span>
            <button onClick={() => runBatchForFiles(failedFiles)} className="px-1.5 py-0.5 rounded bg-red-600 text-white hover:bg-red-700">
              一键重试失败项
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1 text-xs">
          {files.length === 0 ? (
            <div className="py-12 text-center text-[11px] text-slate-400">支持图片 / PDF / 视频混合批量导入</div>
          ) : (
            files.map((f, i) => {
              const tItem = task?.items?.find((it) => it.source_path === f);
              return (
                <div
                  key={f}
                  onClick={() => setSelIdx(i)}
                  className={`px-2 py-1.5 rounded-lg cursor-pointer flex items-center justify-between gap-1 ${
                    i === selIdx ? 'bg-ocean-50 text-ocean-700 font-medium dark:bg-ocean-600/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate" title={f}>{f.split(/[\\/]/).pop()}</div>
                    {tItem && (
                      <div className={`text-[10px] truncate ${tItem.status === 'failed' ? 'text-red-500' : tItem.status === 'success' ? 'text-emerald-600' : 'text-slate-400'}`}>
                        {tItem.message || tItem.status}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setFiles((p) => p.filter((x) => x !== f));
                      if (selIdx >= i && selIdx > 0) setSelIdx((s) => s - 1);
                    }}
                    className="text-slate-300 hover:text-red-500 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* 中央交互预览画布 */}
      <main className="flex-1 min-w-0 flex flex-col bg-slate-100 dark:bg-slate-950 overflow-hidden">
        <div className="h-10 px-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 text-xs shrink-0 overflow-x-auto">
          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
            {fileInfo?.kind === 'pdf' && fileInfo.page_count > 1 && (
              <div className="flex items-center gap-1 mr-1">
                <button disabled={pdfPage <= 0} onClick={() => setPdfPage((p) => Math.max(0, p - 1))} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"><ChevronLeft className="w-3.5 h-3.5" /></button>
                <span>{pdfPage + 1}/{fileInfo.page_count}</span>
                <button disabled={pdfPage >= fileInfo.page_count - 1} onClick={() => setPdfPage((p) => p + 1)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"><ChevronRight className="w-3.5 h-3.5" /></button>
              </div>
            )}
            <button onClick={() => setZoom((z) => Math.max(50, z - 25))} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">-</button>
            <span className="w-10 text-center">{zoom}%</span>
            <button onClick={() => setZoom((z) => Math.min(200, z + 25))} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">+</button>
            {curLayer.tile_mode === 'single' && (
              <span className="text-[11px] text-ocean-600 ml-1">按住画布可自由拖拽微调偏移</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
            {(['checker', 'light', 'dark'] as const).map((bg) => (
              <button
                key={bg}
                onClick={() => setCanvasBg(bg)}
                className={`px-2 py-0.5 rounded text-[11px] ${canvasBg === bg ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}
              >
                {bg === 'checker' ? '棋盘' : bg === 'light' ? '浅底' : '深底'}
              </button>
            ))}
            <button
              onMouseDown={() => setCompareOrig(true)}
              onMouseUp={() => setCompareOrig(false)}
              onMouseLeave={() => setCompareOrig(false)}
              className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px]"
            >
              按住对比原图
            </button>
          </div>
        </div>

        {notice && (
          <div className="px-3 py-1 bg-ocean-50 dark:bg-ocean-950/40 border-b border-ocean-200 dark:border-ocean-800 text-[11px] text-ocean-700 dark:text-ocean-300 flex justify-between shrink-0">
            <span>{notice}</span>
            <button onClick={() => setNotice('')}>关闭</button>
          </div>
        )}

        <div
          className={`flex-1 overflow-auto flex items-center justify-center p-4 select-none ${bgClass} ${curLayer.tile_mode === 'single' && previewUrl ? 'cursor-move' : ''}`}
          onWheel={(e) => {
            if (e.ctrlKey) {
              e.preventDefault();
              setZoom((z) => Math.max(50, Math.min(200, z + (e.deltaY < 0 ? 15 : -15))));
            }
          }}
          onMouseDown={(e) => {
            if (curLayer.tile_mode !== 'single' || !previewUrl) return;
            dragRef.current = { startX: e.clientX, startY: e.clientY, origOx: curLayer.offset_x, origOy: curLayer.offset_y };
          }}
          onMouseMove={(e) => {
            if (!dragRef.current) return;
            const dx = Math.round((e.clientX - dragRef.current.startX) * (100 / zoom));
            const dy = Math.round((e.clientY - dragRef.current.startY) * (100 / zoom));
            updateCurLayer({ offset_x: dragRef.current.origOx + dx, offset_y: dragRef.current.origOy + dy });
          }}
          onMouseUp={() => { dragRef.current = null; }}
          onMouseLeave={() => { dragRef.current = null; }}
        >
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="水印预览"
              draggable={false}
              style={{ width: zoom === 100 ? undefined : `${zoom}%`, maxHeight: zoom === 100 ? '100%' : 'none' }}
              className="max-w-full object-contain shadow-lg bg-white"
            />
          ) : (
            <div className="text-xs text-slate-400">请在左侧导入图片、PDF 或视频文件（已启用智能等比缩放，预览与导出 100% 一致）</div>
          )}
        </div>
      </main>

      {/* 右侧三标签紧凑控制栏 */}
      <aside className="w-[325px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
          {(
            [
              ['layers', `图层(${layers.length})`, Layers],
              ['style', '样式排布', Sliders],
              ['output', '输出/PDF', Settings2],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setRightTab(id)}
              className={`py-2 flex items-center justify-center gap-1 border-b-2 ${
                rightTab === id ? 'border-ocean-600 text-ocean-600 font-semibold' : 'border-transparent text-slate-500'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          {/* 标签 1：多图层与预设（内置 + 自定义持久化） */}
          {rightTab === 'layers' && (
            <>
              <div className="flex gap-1.5">
                <button onClick={() => addLayer('text')} className="flex-1 py-1.5 rounded bg-ocean-600 text-white flex items-center justify-center gap-1"><Type className="w-3.5 h-3.5" /> +文字图层</button>
                <button onClick={() => addLayer('image')} className="flex-1 py-1.5 rounded border border-ocean-600 text-ocean-600 flex items-center justify-center gap-1"><ImgIcon className="w-3.5 h-3.5" /> +图片 Logo</button>
              </div>

              <div className="space-y-1.5">
                {layers.map((l, idx) => (
                  <div
                    key={l.id}
                    onClick={() => setActiveLayerId(l.id)}
                    className={`p-2 rounded-lg border cursor-pointer flex items-center justify-between gap-1 ${
                      l.id === curLayer.id ? 'border-ocean-500 bg-ocean-50/50 dark:bg-ocean-950/30' : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setLayers((p) => p.map((x) => (x.id === l.id ? { ...x, enabled: !x.enabled } : x)));
                        }}
                        className={l.enabled ? 'text-ocean-600' : 'text-slate-300'}
                      >
                        {l.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <span className="truncate font-medium">{l.name}</span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button title="上移" onClick={(e) => { e.stopPropagation(); moveLayer(idx, -1); }} className="p-0.5 hover:text-ocean-600"><ArrowUp className="w-3 h-3" /></button>
                      <button title="下移" onClick={(e) => { e.stopPropagation(); moveLayer(idx, 1); }} className="p-0.5 hover:text-ocean-600"><ArrowDown className="w-3 h-3" /></button>
                      <button title="深拷贝复制" onClick={(e) => { e.stopPropagation(); duplicateLayer(l); }} className="p-0.5 hover:text-ocean-600"><Copy className="w-3 h-3" /></button>
                      <button title="删除" onClick={(e) => { e.stopPropagation(); removeLayer(l.id); }} className="p-0.5 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  </div>
                ))}
              </div>

              {/* 保存为自定义预设 */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">保存当前配置为预设</div>
                <div className="flex gap-1">
                  <input
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="输入预设名称..."
                    className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button onClick={handleSaveCustomPreset} className="px-2.5 py-1 rounded bg-ocean-600 text-white flex items-center gap-1 shrink-0"><Save className="w-3 h-3" /> 保存</button>
                </div>
                {customPresets.length > 0 && (
                  <div className="space-y-1">
                    {customPresets.map((cp) => (
                      <div key={cp.id} className="flex items-center justify-between px-2 py-1 rounded bg-ocean-50/60 dark:bg-ocean-950/30">
                        <button
                          onClick={() => {
                            if (cp.config?.layers?.length) {
                              setLayers(cp.config.layers);
                              setActiveLayerId(cp.config.layers[0].id);
                              setNotice(`已加载预设：${cp.name}`);
                            }
                          }}
                          className="truncate text-left flex-1 hover:text-ocean-600 font-medium"
                        >
                          ★ {cp.name}
                        </button>
                        <button onClick={() => handleDeleteCustomPreset(cp.id)} className="text-slate-400 hover:text-red-500 ml-1"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">内置商业场景预设</div>
                <div className="grid grid-cols-1 gap-1">
                  {Object.entries(BUILTIN_PRESETS).map(([key, p]) => (
                    <button
                      key={key}
                      onClick={() => {
                        const cloned = p.layers.map((x, idx) => ({ ...x, id: `wm-${Date.now()}-${idx}` }));
                        setLayers(cloned);
                        setActiveLayerId(cloned[0].id);
                        setNotice(`已应用预设：${p.label}`);
                      }}
                      className="text-left px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-800 hover:bg-ocean-50 hover:text-ocean-700 dark:hover:bg-ocean-950/40"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button onClick={handleExportJson} className="flex-1 py-1 rounded border border-slate-300 dark:border-slate-700 flex items-center justify-center gap-1"><Download className="w-3 h-3" /> 导出 JSON</button>
                  <button onClick={() => importJsonRef.current?.click()} className="flex-1 py-1 rounded border border-slate-300 dark:border-slate-700 flex items-center justify-center gap-1"><Upload className="w-3 h-3" /> 导入 JSON</button>
                  <input ref={importJsonRef} type="file" accept=".json" onChange={handleImportJson} className="hidden" />
                </div>
              </div>
            </>
          )}

          {/* 标签 2：当前图层样式与排布 */}
          {rightTab === 'style' && curLayer && (
            <>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>正在编辑：<b className="text-slate-800 dark:text-slate-200">{curLayer.name}</b></span>
                <label className="flex items-center gap-1 text-ocean-600 cursor-pointer" title="根据原图分辨率自动等比缩放水印，确保预览图与 6000px 大图视觉效果完全一致">
                  <input type="checkbox" checked={curLayer.smart_scaling} onChange={(e) => updateCurLayer({ smart_scaling: e.target.checked })} className="accent-ocean-600" />
                  <span>智能自适应缩放</span>
                </label>
              </div>

              {curLayer.kind === 'text' ? (
                <>
                  <div>
                    <textarea
                      rows={2}
                      value={curLayer.text}
                      onChange={(e) => updateCurLayer({ text: e.target.value })}
                      placeholder="输入水印文字（支持回车换行与下方动态变量）"
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 resize-none"
                    />
                    <div className="flex flex-wrap gap-1 mt-1">
                      {DYN_VARS.map((v) => (
                        <button
                          key={v}
                          onClick={() => updateCurLayer({ text: `${curLayer.text}${curLayer.text ? ' ' : ''}${v}` })}
                          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:text-ocean-600 text-[10px]"
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <select
                      value={curLayer.font_path}
                      onChange={(e) => updateCurLayer({ font_path: e.target.value })}
                      className="flex-1 min-w-0 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">默认系统黑体/雅黑 ({fonts.length} 款可选)</option>
                      {fonts.map((f) => (
                        <option key={f.path} value={f.path}>{f.label}</option>
                      ))}
                    </select>
                    <button onClick={loadFontsAndPresets} title="刷新系统字体列表" className="p-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="flex gap-1">
                      {([['bold', 'B'], ['italic', 'I'], ['underline', 'U']] as const).map(([k, ch]) => (
                        <button
                          key={k}
                          onClick={() => updateCurLayer({ [k]: !curLayer[k] })}
                          className={`flex-1 py-1 rounded border font-semibold ${curLayer[k] ? 'bg-ocean-600 text-white border-ocean-600' : 'border-slate-300 dark:border-slate-700'}`}
                        >
                          {ch}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-1">
                      {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([al, Icon]) => (
                        <button
                          key={al}
                          onClick={() => updateCurLayer({ text_align: al })}
                          title={`多行${al === 'left' ? '左' : al === 'center' ? '居中' : '右'}对齐`}
                          className={`flex-1 py-1 rounded border flex items-center justify-center ${curLayer.text_align === al ? 'bg-ocean-600 text-white border-ocean-600' : 'border-slate-300 dark:border-slate-700'}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <div><label className="text-[10px] text-slate-500">基准字号</label><input type="number" value={curLayer.font_size} onChange={(e) => updateCurLayer({ font_size: Number(e.target.value) || 28 })} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                    <div>
                      <label className="text-[10px] text-slate-500">角度°</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={rotText}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setRotText(raw);
                          if (/^-?\d+(\.\d+)?$/.test(raw.trim())) {
                            const n = Math.max(-180, Math.min(180, Number(raw)));
                            updateCurLayer({ rotation: n });
                          }
                        }}
                        onBlur={() => {
                          const n = Number(rotText);
                          const clamped = Number.isNaN(n) ? 0 : Math.max(-180, Math.min(180, n));
                          setRotText(String(clamped));
                          updateCurLayer({ rotation: clamped });
                        }}
                        className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div><label className="text-[10px] text-slate-500">不透%</label><input type="number" min={5} max={100} value={curLayer.opacity} onChange={(e) => updateCurLayer({ opacity: Number(e.target.value) || 40 })} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 items-end">
                    <div><label className="text-[10px] text-slate-500">字色</label><input type="color" value={curLayer.color} onChange={(e) => updateCurLayer({ color: e.target.value })} className="w-full h-7 rounded border border-slate-300 dark:border-slate-700" /></div>
                    <div><label className="text-[10px] text-slate-500">描边粗细</label><input type="number" min={0} max={12} value={curLayer.stroke_width} onChange={(e) => updateCurLayer({ stroke_width: Number(e.target.value) || 0 })} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                    <div><label className="text-[10px] text-slate-500">描边色</label><input type="color" value={curLayer.stroke_color} onChange={(e) => updateCurLayer({ stroke_color: e.target.value })} className="w-full h-7 rounded border border-slate-300 dark:border-slate-700" /></div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <label className="flex items-center gap-1"><input type="checkbox" checked={curLayer.shadow_enabled} onChange={(e) => updateCurLayer({ shadow_enabled: e.target.checked })} className="accent-ocean-600" />文字阴影</label>
                    <label className="flex items-center gap-1"><input type="checkbox" checked={curLayer.bg_enabled} onChange={(e) => updateCurLayer({ bg_enabled: e.target.checked })} className="accent-ocean-600" />圆角底色</label>
                    {curLayer.bg_enabled && (
                      <div className="flex items-center gap-1">
                        <input type="color" value={curLayer.bg_color} onChange={(e) => updateCurLayer({ bg_color: e.target.value })} className="w-5 h-5 rounded border" />
                        <input type="number" min={10} max={100} value={curLayer.bg_opacity} onChange={(e) => updateCurLayer({ bg_opacity: Number(e.target.value) || 40 })} className="w-11 px-1 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />%
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <button
                    onClick={async () => {
                      const picked = await pickNativeFiles(['png', 'webp', 'jpg', 'jpeg'], false, '更换水印 Logo 图片');
                      if (picked && picked[0]) updateCurLayer({ image_path: picked[0], name: picked[0].split(/[\\/]/).pop() || curLayer.name });
                    }}
                    className="w-full py-1.5 rounded border border-dashed border-ocean-500 text-ocean-600 truncate px-2"
                  >
                    {curLayer.image_path ? `已选：${curLayer.image_path.split(/[\\/]/).pop()}` : '点击选择水印 Logo 图片'}
                  </button>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div><label className="text-[10px] text-slate-500">占比%</label><input type="number" min={3} max={100} value={curLayer.scale_percent} onChange={(e) => updateCurLayer({ scale_percent: Number(e.target.value) || 20 })} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                    <div>
                      <label className="text-[10px] text-slate-500">角度°</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={rotText}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setRotText(raw);
                          if (/^-?\d+(\.\d+)?$/.test(raw.trim())) {
                            const n = Math.max(-180, Math.min(180, Number(raw)));
                            updateCurLayer({ rotation: n });
                          }
                        }}
                        onBlur={() => {
                          const n = Number(rotText);
                          const clamped = Number.isNaN(n) ? 0 : Math.max(-180, Math.min(180, n));
                          setRotText(String(clamped));
                          updateCurLayer({ rotation: clamped });
                        }}
                        className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div><label className="text-[10px] text-slate-500">不透%</label><input type="number" min={5} max={100} value={curLayer.opacity} onChange={(e) => updateCurLayer({ opacity: Number(e.target.value) || 45 })} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                  </div>
                </>
              )}

              {/* 排布与定位 */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <select
                  value={curLayer.tile_mode}
                  onChange={(e) => updateCurLayer({ tile_mode: e.target.value as WmLayer['tile_mode'] })}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="brick">砖墙交错无缝旋转平铺</option>
                  <option value="grid">规则网格全屏平铺</option>
                  <option value="single">3×3 九宫格单点 + 自由拖拽</option>
                </select>

                {curLayer.tile_mode === 'single' ? (
                  <div className="flex items-start gap-3">
                    <div className="grid grid-cols-3 gap-1 w-24 shrink-0">
                      {ANCHORS.map((a) => (
                        <button
                          key={a}
                          onClick={() => updateCurLayer({ anchor: a })}
                          className={`h-6 rounded border text-[10px] ${curLayer.anchor === a ? 'bg-ocean-600 text-white border-ocean-600' : 'border-slate-200 dark:border-slate-700'}`}
                        >
                          ●
                        </button>
                      ))}
                    </div>
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center gap-1">
                        <span className="w-6 text-[10px] text-slate-500">X偏</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={oxText}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setOxText(raw);
                            if (/^-?\d+$/.test(raw.trim())) updateCurLayer({ offset_x: Number(raw) });
                          }}
                          onBlur={() => {
                            const n = Number(oxText);
                            const v = Number.isNaN(n) ? 0 : Math.round(n);
                            setOxText(String(v));
                            updateCurLayer({ offset_x: v });
                          }}
                          className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="w-6 text-[10px] text-slate-500">Y偏</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={oyText}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setOyText(raw);
                            if (/^-?\d+$/.test(raw.trim())) updateCurLayer({ offset_y: Number(raw) });
                          }}
                          onBlur={() => {
                            const n = Number(oyText);
                            const v = Number.isNaN(n) ? 0 : Math.round(n);
                            setOyText(String(v));
                            updateCurLayer({ offset_y: v });
                          }}
                          className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                      <button onClick={() => updateCurLayer({ offset_x: 0, offset_y: 0 })} className="text-[11px] text-ocean-600 flex items-center gap-0.5 hover:underline">
                        <RotateCcw className="w-3 h-3" /> 偏移归零
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex justify-between text-[10px]"><span>水平间距</span><span>{curLayer.tile_gap_x}</span></div>
                      <input type="range" min={30} max={500} value={curLayer.tile_gap_x} onChange={(e) => updateCurLayer({ tile_gap_x: Number(e.target.value) })} className="w-full accent-ocean-600" />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px]"><span>垂直间距</span><span>{curLayer.tile_gap_y}</span></div>
                      <input type="range" min={30} max={500} value={curLayer.tile_gap_y} onChange={(e) => updateCurLayer({ tile_gap_y: Number(e.target.value) })} className="w-full accent-ocean-600" />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* 标签 3：输出、并发与 PDF 专项设置 */}
          {rightTab === 'output' && (
            <>
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">PDF 水印选项</div>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={pdfOverlayTop} onChange={(e) => setPdfOverlayTop(e.target.checked)} className="accent-ocean-600" />
                  <span>水印置于正文顶层（取消则置于底层）</span>
                </label>
                <select value={pdfPageMode} onChange={(e) => setPdfPageMode(e.target.value as typeof pdfPageMode)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="all">PDF 页码范围：全部页面</option>
                  <option value="first">PDF 页码范围：仅首页</option>
                  <option value="odd">PDF 页码范围：仅奇数页</option>
                  <option value="even">PDF 页码范围：仅偶数页</option>
                  <option value="custom">PDF 页码范围：自定义页码</option>
                </select>
                {pdfPageMode === 'custom' && (
                  <input value={pdfPageRange} onChange={(e) => setPdfPageRange(e.target.value)} placeholder="例如：1-3, 5, 8-10" className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">图片质量与并发</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select value={imageFormat} onChange={(e) => setImageFormat(e.target.value as typeof imageFormat)} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    <option value="keep">格式：保持原格式</option>
                    <option value="jpg">统一转 JPG</option>
                    <option value="png">统一转 PNG</option>
                    <option value="webp">统一转 WebP</option>
                  </select>
                  <select value={parallelJobs} onChange={(e) => setParallelJobs(Number(e.target.value))} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    {[1, 2, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>{n} 线程并发</option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="flex justify-between text-[11px]"><span>JPG/WebP 导出质量</span><span>{imageQuality}%</span></div>
                  <input type="range" min={50} max={100} value={imageQuality} onChange={(e) => setImageQuality(Number(e.target.value))} className="w-full accent-ocean-600" />
                </div>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={clearExif} onChange={(e) => setClearExif(e.target.checked)} className="accent-ocean-600" />
                  <span>导出图片时自动清除 EXIF 隐私元数据</span>
                </label>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">命名、重名策略与输出目录</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div><label className="text-[10px] text-slate-500">文件前缀</label><input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="可选" className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                  <div><label className="text-[10px] text-slate-500">文件后缀</label><input value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="_水印" className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
                </div>
                <select value={conflictPolicy} onChange={(e) => setConflictPolicy(e.target.value as typeof conflictPolicy)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="rename">重名策略：自动递增编号（最安全）</option>
                  <option value="overwrite">重名策略：覆盖已有输出（绝不覆源文件）</option>
                  <option value="skip">重名策略：跳过已存在文件</option>
                </select>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>自定义输出目录</span>
                  <button
                    onClick={async () => {
                      const res = await pickNativeFiles([], true, '选择水印输出目录');
                      if (res && res[0]) setOutputDir(res[0]);
                    }}
                    className="text-ocean-600 hover:underline"
                  >
                    选择
                  </button>
                </div>
                <input value={outputDir} onChange={(e) => setOutputDir(e.target.value)} placeholder="留空则输出至原文件所在目录" className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]" />
              </div>
            </>
          )}
        </div>

        <RelayActionBar
          currentModule="watermark"
          actionLabel={`开始批量加水印 (${files.length} 个)`}
          disabled={files.length === 0}
          task={task}
          autoRelayTarget={autoRelay}
          onChangeAutoRelay={setAutoRelay}
          onStart={() => runBatchForFiles(files)}
          onCancel={() => task && coreApi.cancelTask(task.task_id)}
          onRelayFiles={onRelayFiles}
        />
      </aside>
    </div>
  );
};
