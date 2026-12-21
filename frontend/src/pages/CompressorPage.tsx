import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileArchive,
  FileSpreadsheet,
  Film,
  FolderOpen,
  Gauge,
  Image as ImgIcon,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { API_BASE, apiFetch, coreApi, pickNativeFiles } from '../api/client';
import { RelayActionBar } from '../components/CommonUI';
import type { GlobalTaskRecord, ModuleId, RelayPayload } from '../types/common';

interface PdfInspectInfo {
  path: string;
  filename: string;
  size_bytes: number;
  page_count: number;
  doc_type: string;
  unique_image_count: number;
  color_page_count: number;
  avg_image_width: number;
  avg_image_height: number;
  recommended_target_mb: number;
}

interface VideoMeta {
  path: string;
  filename: string;
  size_bytes: number;
  duration_sec: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  video_bitrate_kbps: number;
  audio_bitrate_kbps: number;
  has_audio: boolean;
  selected: boolean;
  sampled_crf_kbps?: number | null;
  probe_error?: string;
}

interface VideoEstSummary {
  count: number;
  total_duration: number;
  orig_bytes: number;
  est_bytes: number;
  saving_pct: number;
  quality_level: string;
  quality_color: string;
  warning: string;
  per_item: Record<string, { est_video_kbps: number; est_audio_kbps: number; est_size_bytes: number }>;
}

const fmtBytes = (b: number) => {
  if (!b || b <= 0) return '0 B';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(2)} MB`;
};

const fmtDur = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
};

export const CompressorPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({ incomingRelay, onRelayFiles }) => {
  const [sub, setSub] = useState<'pdf' | 'video' | 'image' | 'office'>('pdf');

  // PDF 状态
  const [pdfFile, setPdfFile] = useState<string>('');
  const [pdfMeta, setPdfMeta] = useState<PdfInspectInfo | null>(null);
  const [pdfMode, setPdfMode] = useState<'target_size' | 'preset'>('target_size');
  const [pdfTargetVal, setPdfTargetVal] = useState(2.0);
  const [pdfTargetUnit, setPdfTargetUnit] = useState<'MB' | 'KB'>('MB');
  const [pdfPreset, setPdfPreset] = useState<'high' | 'balanced' | 'extreme_color' | 'bw_doc'>('balanced');
  const [whiten, setWhiten] = useState(35);
  const [keepColor, setKeepColor] = useState(true);
  const [sharpen, setSharpen] = useState(true);
  const [pdfPageIdx, setPdfPageIdx] = useState(0);
  const [pdfZoom, setPdfZoom] = useState<'fit' | '130' | '190' | '280'>('fit');
  const [showPdfLogs, setShowPdfLogs] = useState(false);

  // 视频状态（默认按合计目标总大小自动匹配码率）
  const [videos, setVideos] = useState<VideoMeta[]>([]);
  const [vMode, setVMode] = useState<'crf' | 'target_total_mb' | 'bitrate'>('target_total_mb');
  const [crf, setCrf] = useState(26);
  const [vTargetMb, setVTargetMb] = useState(20);
  const [vUnitDec, setVUnitDec] = useState(false);
  const [vAlloc, setVAlloc] = useState<'complexity' | 'duration' | 'proportional'>('complexity');
  const [vBitrate, setVBitrate] = useState(1200);
  const [vCodec, setVCodec] = useState<'libx264' | 'libx265'>('libx264');
  const [vPreset, setVPreset] = useState<'veryfast' | 'fast' | 'medium' | 'slow'>('fast');
  const [vResMode, setVResMode] = useState<'keep' | '1080p' | '720p' | '540p' | '480p' | 'scale_pct'>('keep');
  const [vScalePct, setVScalePct] = useState(75);
  const [vFpsMode, setVFpsMode] = useState<'keep' | '60' | '30' | '24' | '15'>('keep');
  const [vAudioMode, setVAudioMode] = useState<'64k' | '96k' | '128k' | '192k' | 'copy' | 'none'>('128k');
  const [vParallel, setVParallel] = useState(2);
  const [vEst, setVEst] = useState<VideoEstSummary | null>(null);
  const [sampling, setSampling] = useState(false);

  // 图片 & Office 状态（图片默认按目标体积 KB 自动匹配参数，设 0 表示不限制）
  const [imgFiles, setImgFiles] = useState<string[]>([]);
  const [imgFmt, setImgFmt] = useState<'jpg' | 'webp' | 'png'>('jpg');
  const [imgQ, setImgQ] = useState(82);
  const [imgMaxW, setImgMaxW] = useState(2400);
  const [imgTargetKb, setImgTargetKb] = useState(300);

  const [officeFiles, setOfficeFiles] = useState<string[]>([]);
  const [officeQ, setOfficeQ] = useState(78);
  const [officeMaxW, setOfficeMaxW] = useState(1920);

  const [outputDir, setOutputDir] = useState('');
  const [autoRelay, setAutoRelay] = useState<ModuleId | ''>('');
  const [tasksBySub, setTasksBySub] = useState<Record<'pdf' | 'video' | 'image' | 'office', GlobalTaskRecord | null>>({
    pdf: null,
    video: null,
    image: null,
    office: null,
  });
  const task = tasksBySub[sub];
  const setSubTask = (targetSub: 'pdf' | 'video' | 'image' | 'office', rec: GlobalTaskRecord | null) => {
    setTasksBySub((prev) => ({ ...prev, [targetSub]: rec }));
  };
  const [notice, setNotice] = useState('');
  const pollRef = useRef<number | null>(null);

  // PDF 左右同步滚动引用
  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const rightScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef(false);

  const syncScroll = (src: 'left' | 'right') => {
    if (syncingRef.current) return;
    const a = src === 'left' ? leftScrollRef.current : rightScrollRef.current;
    const b = src === 'left' ? rightScrollRef.current : leftScrollRef.current;
    if (!a || !b) return;
    syncingRef.current = true;
    b.scrollTop = a.scrollTop;
    b.scrollLeft = a.scrollLeft;
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  };

  const loadFiles = async (paths: string[], forcedKind?: 'pdf' | 'video' | 'image' | 'office') => {
    if (paths.length === 0) return;
    const first = paths[0].toLowerCase();
    const kind =
      forcedKind ||
      (first.endsWith('.pdf')
        ? 'pdf'
        : /\.(mp4|mov|mkv|avi|wmv|flv|webm|m4v|ts)$/i.test(first)
        ? 'video'
        : /\.(docx|xlsx|pptx)$/i.test(first)
        ? 'office'
        : 'image');

    setSub(kind);
    if (kind === 'pdf') {
      setPdfFile(paths[0]);
      setPdfPageIdx(0);
      setSubTask('pdf', null);
      try {
        const info = await apiFetch<PdfInspectInfo>(`/api/compress/pdf/inspect?path=${encodeURIComponent(paths[0])}`, { method: 'POST' });
        setPdfMeta(info);
        setPdfTargetUnit('MB');
        setPdfTargetVal(info.recommended_target_mb);
      } catch (e) {
        setNotice(String(e));
      }
    } else if (kind === 'video') {
      const existing = new Set(videos.map((v) => v.path));
      const fresh = paths.filter((p) => !existing.has(p));
      if (fresh.length === 0) return;
      try {
        const probed = await apiFetch<Omit<VideoMeta, 'selected'>[]>('/api/compress/video/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fresh),
        });
        setVideos((prev) => {
          const next = [...prev, ...probed.map((x) => ({ ...x, selected: true }))];
          const totalMb = next.reduce((acc, it) => acc + (it.size_bytes || 0), 0) / (1024 * 1024);
          if (totalMb > 0) {
            setVTargetMb(Math.max(1, Number((totalMb * 0.35).toFixed(1))));
          }
          return next;
        });
      } catch (e) {
        setNotice(String(e));
      }
    } else if (kind === 'image') {
      setImgFiles((p) => Array.from(new Set([...p, ...paths])));
    } else {
      setOfficeFiles((p) => Array.from(new Set([...p, ...paths])));
    }
  };

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'compressor' && incomingRelay.files.length > 0) {
      loadFiles(incomingRelay.files);
    }
  }, [incomingRelay]);

  // 视频参数变化时自动刷新 BPP 预估
  useEffect(() => {
    if (sub !== 'video' || videos.length === 0) {
      setVEst(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<VideoEstSummary>('/api/compress/video/estimate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: videos,
            mode: vMode,
            target_total_mb: vTargetMb,
            size_unit_decimal: vUnitDec,
            alloc_strategy: vAlloc,
            video_bitrate_kbps: vBitrate,
            crf,
            codec: vCodec,
            preset: vPreset,
            res_mode: vResMode,
            res_scale_pct: vScalePct,
            fps_mode: vFpsMode,
            audio_mode: vAudioMode,
          }),
        });
        setVEst(res);
      } catch {
        // 忽略瞬态错误
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [sub, videos, vMode, vTargetMb, vUnitDec, vAlloc, vBitrate, crf, vCodec, vPreset, vResMode, vScalePct, vFpsMode, vAudioMode]);

  const handleSampleCrf = async () => {
    const selected = videos.filter((v) => v.selected);
    if (selected.length === 0) return;
    setSampling(true);
    setNotice('正在对选中视频抽取 10 秒进行真实 CRF 试压精算...');
    try {
      const updates: Record<string, number> = {};
      for (const v of selected) {
        const res = await apiFetch<{ path: string; sampled_crf_kbps: number }>('/api/compress/video/sample-crf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: v.path,
            duration_sec: v.duration_sec,
            crf,
            codec: vCodec,
            preset: vPreset,
            res_mode: vResMode,
            res_scale_pct: vScalePct,
            fps_mode: vFpsMode,
          }),
        });
        updates[v.path] = res.sampled_crf_kbps;
      }
      setVideos((prev) => prev.map((v) => (updates[v.path] ? { ...v, sampled_crf_kbps: updates[v.path] } : v)));
      setNotice('10 秒 CRF 试压精算完成，预估体积已更新为实测码率');
    } catch (e) {
      setNotice(`采样失败：${e}`);
    } finally {
      setSampling(false);
    }
  };

  const handleScanFolder = async () => {
    if (sub === 'pdf') return;
    const dirs = await pickNativeFiles([], true, '选择要批量扫描的文件夹');
    if (!dirs || dirs.length === 0) return;
    try {
      const res = await apiFetch<{ files: string[]; count: number }>(
        `/api/compress/scan-dir?directory=${encodeURIComponent(dirs[0])}&kind=${sub}`,
        { method: 'POST' }
      );
      if (res.files.length > 0) {
        await loadFiles(res.files, sub);
        setNotice(`已从文件夹导入 ${res.count} 个文件`);
      } else {
        setNotice('所选文件夹中未找到匹配的待压缩文件');
      }
    } catch (e) {
      setNotice(String(e));
    }
  };

  const handleStart = async () => {
    setNotice('');
    let st: GlobalTaskRecord;
    if (sub === 'pdf') {
      if (!pdfFile) return;
      st = await apiFetch<GlobalTaskRecord>('/api/compress/pdf/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: pdfFile,
          mode: pdfMode,
          target_value: pdfTargetVal,
          target_unit: pdfTargetUnit,
          preset: pdfPreset,
          whiten_strength: whiten,
          keep_color: keepColor,
          sharpen,
          output_dir: outputDir,
        }),
      });
    } else if (sub === 'video') {
      const sel = videos.filter((v) => v.selected).map((v) => v.path);
      if (sel.length === 0) return;
      st = await apiFetch<GlobalTaskRecord>('/api/compress/video/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: sel,
          mode: vMode,
          crf,
          video_bitrate_kbps: vBitrate,
          target_total_mb: vTargetMb,
          size_unit_decimal: vUnitDec,
          alloc_strategy: vAlloc,
          codec: vCodec,
          preset: vPreset,
          res_mode: vResMode,
          res_scale_pct: vScalePct,
          fps_mode: vFpsMode,
          audio_mode: vAudioMode,
          parallel_jobs: vParallel,
          output_dir: outputDir,
        }),
      });
    } else if (sub === 'image') {
      if (imgFiles.length === 0) return;
      st = await apiFetch<GlobalTaskRecord>('/api/compress/image/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: imgFiles,
          format: imgFmt,
          quality: imgQ,
          max_width: imgMaxW,
          target_kb: imgTargetKb,
          output_dir: outputDir,
        }),
      });
    } else {
      if (officeFiles.length === 0) return;
      st = await apiFetch<GlobalTaskRecord>('/api/compress/office/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: officeFiles,
          quality: officeQ,
          max_width: officeMaxW,
          output_dir: outputDir,
        }),
      });
    }

    const runSub = sub;
    setSubTask(runSub, st);
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const cur = await coreApi.getTask(st.task_id);
      setSubTask(runSub, cur);
      if (cur.status !== 'running' && cur.status !== 'paused') {
        if (pollRef.current) window.clearInterval(pollRef.current);
        if (autoRelay && cur.output_files.length > 0) onRelayFiles(autoRelay, cur.output_files);
      }
    }, 450);
  };

  const pdfTask = tasksBySub.pdf;
  const pdfExtra = (pdfTask?.items?.[0]?.extra || null) as {
    orig_bytes?: number;
    new_bytes?: number;
    reduction_pct?: number;
    psnr_score?: number;
    logs?: string[];
  } | null;

  const activeCount =
    sub === 'pdf'
      ? pdfFile
        ? 1
        : 0
      : sub === 'video'
      ? videos.filter((v) => v.selected).length
      : sub === 'image'
      ? imgFiles.length
      : officeFiles.length;

  const imgWidthStyle = pdfZoom === 'fit' ? '100%' : `${pdfZoom}%`;
  const rawPdfOut = pdfTask?.output_files?.[0] || pdfTask?.items?.[0]?.output_path || '';
  const pdfTaskOut = rawPdfOut.toLowerCase().endsWith('.pdf') ? rawPdfOut : '';

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      <main className="flex-1 min-w-0 flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
        {/* 顶部工具栏（严格单行不折行） */}
        <div className="h-10 px-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 text-xs shrink-0 overflow-x-auto">
          <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
            {(
              [
                ['pdf', 'PDF 极限压缩', FileArchive],
                ['video', '视频批量压缩', Film],
                ['image', '图片批量压缩', ImgIcon],
                ['office', 'Office 压缩', FileSpreadsheet],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setSub(id)}
                className={`px-2.5 py-1 rounded flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  sub === id ? 'bg-ocean-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <button
              onClick={async () => {
                const exts =
                  sub === 'pdf'
                    ? ['pdf']
                    : sub === 'video'
                    ? ['mp4', 'mov', 'mkv', 'avi', 'wmv', 'webm']
                    : sub === 'image'
                    ? ['jpg', 'jpeg', 'png', 'webp', 'bmp']
                    : ['docx', 'xlsx', 'pptx'];
                const res = await pickNativeFiles(exts, false, '选择待压缩文件');
                if (res) loadFiles(res, sub);
              }}
              className="px-2.5 py-1 rounded bg-ocean-600 text-white flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> 添加文件
            </button>
            {sub !== 'pdf' && (
              <button
                onClick={handleScanFolder}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" /> 扫文件夹
              </button>
            )}
            {activeCount > 0 && (
              <button
                onClick={() => {
                  if (sub === 'pdf') {
                    setPdfFile('');
                    setPdfMeta(null);
                  } else if (sub === 'video') {
                    setVideos([]);
                    setVEst(null);
                  } else if (sub === 'image') {
                    setImgFiles([]);
                  } else {
                    setOfficeFiles([]);
                  }
                  setSubTask(sub, null);
                }}
                title="清空列表"
                className="p-1 text-slate-400 hover:text-red-500 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {notice && (
          <div className="px-3 py-1.5 bg-ocean-50 dark:bg-ocean-950/40 border-b border-ocean-200 dark:border-ocean-800 text-[11px] text-ocean-700 dark:text-ocean-300 flex items-center justify-between shrink-0">
            <span>{notice}</span>
            <button onClick={() => setNotice('')} className="text-slate-400 hover:text-slate-600">关闭</button>
          </div>
        )}

        <div className="flex-1 overflow-auto p-3 space-y-3">
          {/* ====== 1. PDF 极限压缩主视图 ====== */}
          {sub === 'pdf' && (
            <>
              {pdfMeta && (
                <div className="grid grid-cols-4 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-ocean-600 shadow-xs">
                    <div className="text-slate-400 text-[11px]">原始体积</div>
                    <div className="text-sm font-bold mt-0.5">{fmtBytes(pdfMeta.size_bytes)}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-emerald-500 shadow-xs">
                    <div className="text-slate-400 text-[11px]">{pdfMeta.doc_type} · {pdfMeta.page_count} 页</div>
                    <div className="text-sm font-bold mt-0.5">{pdfMeta.unique_image_count} 图 · {pdfMeta.color_page_count} 彩页</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-amber-500 shadow-xs">
                    <div className="text-slate-400 text-[11px]">压缩后体积</div>
                    <div className="text-sm font-bold mt-0.5">
                      {pdfExtra?.new_bytes
                        ? `${fmtBytes(pdfExtra.new_bytes)}${typeof pdfExtra.reduction_pct === 'number' ? ` (-${pdfExtra.reduction_pct}%)` : ''}`
                        : '待压缩'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-violet-500 shadow-xs">
                    <div className="text-slate-400 text-[11px]">PSNR 清晰度保留分</div>
                    <div className="text-sm font-bold mt-0.5">{pdfExtra?.psnr_score ? `${pdfExtra.psnr_score} / 100` : '--'}</div>
                  </div>
                </div>
              )}

              {pdfFile ? (
                <div className="space-y-2">
                  {/* 翻页 + 4 档缩放 + 同步滚动提示 */}
                  <div className="flex items-center justify-between text-xs bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      <button
                        disabled={pdfPageIdx <= 0}
                        onClick={() => setPdfPageIdx((p) => Math.max(0, p - 1))}
                        className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span>第 {pdfPageIdx + 1} / {pdfMeta?.page_count || 1} 页</span>
                      <button
                        disabled={!pdfMeta || pdfPageIdx >= pdfMeta.page_count - 1}
                        onClick={() => setPdfPageIdx((p) => p + 1)}
                        className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <span className="text-[11px] text-slate-400 ml-2">左右视图已启用同步滚动</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {(['fit', '130', '190', '280'] as const).map((z) => (
                        <button
                          key={z}
                          onClick={() => setPdfZoom(z)}
                          className={`px-2 py-0.5 rounded text-[11px] ${
                            pdfZoom === z ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                          }`}
                        >
                          {z === 'fit' ? '适应宽度' : `${z}%`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 h-[410px]">
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-2 flex flex-col">
                      <div className="text-[11px] font-medium text-slate-500 mb-1">原文件预览</div>
                      <div
                        ref={leftScrollRef}
                        onScroll={() => syncScroll('left')}
                        className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 rounded p-2"
                      >
                        <img
                          src={`${API_BASE}/api/compress/pdf/render?path=${encodeURIComponent(pdfFile)}&page=${pdfPageIdx}&dpi=130`}
                          alt="原图"
                          style={{ width: imgWidthStyle, maxWidth: 'none' }}
                          className="mx-auto shadow-xs"
                        />
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-2 flex flex-col">
                      <div className="text-[11px] font-medium text-emerald-600 mb-1">压缩后效果对比</div>
                      <div
                        ref={rightScrollRef}
                        onScroll={() => syncScroll('right')}
                        className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 rounded p-2 flex"
                      >
                        {pdfTaskOut ? (
                          <img
                            key={`${pdfTaskOut}-${pdfPageIdx}-${pdfTask?.task_id || ''}`}
                            src={`${API_BASE}/api/compress/pdf/render?path=${encodeURIComponent(pdfTaskOut)}&page=${pdfPageIdx}&dpi=130&v=${encodeURIComponent(pdfTask?.task_id || '1')}`}
                            alt="压缩图"
                            style={{ width: imgWidthStyle, maxWidth: 'none' }}
                            className="mx-auto shadow-xs self-start"
                          />
                        ) : (
                          <span className="m-auto text-xs text-slate-400">点击右侧“开始极限压缩”后即可同步放大对比画质</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 折叠探测日志抽屉 */}
                  {pdfExtra?.logs && pdfExtra.logs.length > 0 && (
                    <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                      <button
                        onClick={() => setShowPdfLogs((v) => !v)}
                        className="w-full px-3 py-1.5 flex items-center justify-between text-slate-600 dark:text-slate-300 font-medium"
                      >
                        <span>二分探测与压缩日志 ({pdfExtra.logs.length} 条)</span>
                        {showPdfLogs ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                      {showPdfLogs && (
                        <div className="px-3 pb-2 font-mono text-[11px] text-slate-500 space-y-0.5 max-h-36 overflow-auto border-t border-slate-100 dark:border-slate-800 pt-1.5">
                          {pdfExtra.logs.map((line, i) => (
                            <div key={i}>{line}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-24 text-center text-xs text-slate-400">
                  点击右上角“添加文件”导入 PDF 文档，自动完成深度体检与目标体积极限压缩
                </div>
              )}
            </>
          )}

          {/* ====== 2. 视频批量压缩主视图 ====== */}
          {sub === 'video' && (
            <>
              <div className="grid grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-ocean-600 shadow-xs">
                  <div className="text-slate-400 text-[11px]">待压视频 / 总时长</div>
                  <div className="text-sm font-bold mt-0.5">{vEst?.count || 0} 个 · {fmtDur(vEst?.total_duration || 0)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-slate-400 shadow-xs">
                  <div className="text-slate-400 text-[11px]">原始总大小</div>
                  <div className="text-sm font-bold mt-0.5">{fmtBytes(vEst?.orig_bytes || 0)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-emerald-500 shadow-xs">
                  <div className="text-slate-400 text-[11px]">预估总大小 / 节省率</div>
                  <div className="text-sm font-bold mt-0.5">
                    {vEst && vEst.est_bytes > 0 ? `${fmtBytes(vEst.est_bytes)} (${vEst.saving_pct >= 0 ? '-' : '+'}${Math.abs(vEst.saving_pct)}%)` : '--'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border-l-4 border-violet-500 shadow-xs">
                  <div className="text-slate-400 text-[11px] flex items-center gap-1"><Gauge className="w-3 h-3" /> BPP 画质健康度</div>
                  <div className="text-sm font-bold mt-0.5" style={{ color: vEst?.quality_color || '#64748b' }}>
                    {vEst?.quality_level || '等待添加'}
                  </div>
                </div>
              </div>

              {vEst?.warning && (
                <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{vEst.warning}</span>
                </div>
              )}

              {videos.length === 0 ? (
                <div className="py-20 text-center text-xs text-slate-400">
                  点击右上角“添加文件”或“扫文件夹”导入 MP4 / MOV / MKV / AVI 视频，支持 BPP 码率评估与 10 秒 CRF 试压精算
                </div>
              ) : (
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden text-xs">
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          const allSel = videos.every((v) => v.selected);
                          setVideos((p) => p.map((x) => ({ ...x, selected: !allSel })));
                        }}
                        className="text-ocean-600 hover:underline"
                      >
                        {videos.every((v) => v.selected) ? '取消全选' : '全选'}
                      </button>
                      <button
                        onClick={() => setVideos((p) => p.map((x) => ({ ...x, selected: !x.selected })))}
                        className="text-slate-500 hover:underline"
                      >
                        反选
                      </button>
                    </div>
                    <span className="text-slate-400">已勾选 {videos.filter((v) => v.selected).length} / {videos.length} 个视频</span>
                  </div>
                  <table className="w-full text-left">
                    <thead className="bg-slate-50/70 dark:bg-slate-800/40 text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="p-2 w-7"></th>
                        <th className="p-2">文件名</th>
                        <th className="p-2">参数</th>
                        <th className="p-2">时长</th>
                        <th className="p-2">原始大小</th>
                        <th className="p-2">预估大小</th>
                        <th className="p-2">状态</th>
                        <th className="p-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {videos.map((v) => {
                        const pe = vEst?.per_item?.[v.path];
                        const tItem = task?.items?.find((it) => it.source_path === v.path);
                        return (
                          <tr key={v.path} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="p-2">
                              <button onClick={() => setVideos((p) => p.map((x) => (x.path === v.path ? { ...x, selected: !x.selected } : x)))}>
                                {v.selected ? <CheckSquare className="w-3.5 h-3.5 text-ocean-600" /> : <Square className="w-3.5 h-3.5 text-slate-400" />}
                              </button>
                            </td>
                            <td className="p-2 max-w-[180px] truncate font-medium" title={v.path}>
                              {v.filename}
                              {v.sampled_crf_kbps && <span className="ml-1 text-[10px] px-1 py-0.2 rounded bg-emerald-50 text-emerald-600">已采样</span>}
                            </td>
                            <td className="p-2 text-[11px] text-slate-500">{v.width}×{v.height} · {v.fps}fps · {v.codec}</td>
                            <td className="p-2 text-[11px]">{fmtDur(v.duration_sec)}</td>
                            <td className="p-2 text-[11px]">{fmtBytes(v.size_bytes)}</td>
                            <td className="p-2 text-[11px] text-ocean-600 font-medium">{pe ? fmtBytes(pe.est_size_bytes) : '--'}</td>
                            <td className="p-2 text-[11px] max-w-[160px] truncate" title={tItem?.message || v.probe_error}>
                              {tItem ? (
                                tItem.message || tItem.status
                              ) : v.probe_error ? (
                                <span className="text-amber-600">{v.probe_error}</span>
                              ) : (
                                '等待中'
                              )}
                            </td>
                            <td className="p-2">
                              <button onClick={() => setVideos((p) => p.filter((x) => x.path !== v.path))} className="text-slate-400 hover:text-red-500">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* ====== 3 & 4. 图片 / Office 批量列表 ====== */}
          {(sub === 'image' || sub === 'office') && (
            <div className="space-y-1.5 text-xs">
              {(sub === 'image' ? imgFiles : officeFiles).length === 0 ? (
                <div className="py-24 text-center text-slate-400">
                  {sub === 'image'
                    ? '点击右上角“添加文件”或“扫文件夹”导入 JPG / PNG / WebP 图片，支持按目标体积（KB）二分压缩'
                    : '点击右上角“添加文件”或“扫文件夹”导入 .docx / .xlsx / .pptx 文档，保持文字公式不变，仅瘦身内嵌大图'}
                </div>
              ) : (
                (sub === 'image' ? imgFiles : officeFiles).map((f) => {
                  const tItem = task?.items?.find((it) => it.source_path === f);
                  return (
                    <div key={f} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{f.split(/[\\/]/).pop()}</div>
                        <div className="truncate text-[11px] text-slate-400">{f}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {tItem && (
                          <span className={`text-[11px] ${tItem.status === 'failed' ? 'text-red-500' : 'text-emerald-600'}`}>
                            {tItem.message || tItem.status}
                          </span>
                        )}
                        <button
                          onClick={() =>
                            sub === 'image'
                              ? setImgFiles((p) => p.filter((x) => x !== f))
                              : setOfficeFiles((p) => p.filter((x) => x !== f))
                          }
                          className="text-slate-400 hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </main>

      {/* 右侧紧凑参数栏 */}
      <aside className="w-[310px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          {sub === 'pdf' && (
            <>
              <select
                value={pdfMode}
                onChange={(e) => setPdfMode(e.target.value as 'target_size' | 'preset')}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="target_size">目标体积自适应二分压缩（推荐）</option>
                <option value="preset">手动画质档位预设</option>
              </select>

              {pdfMode === 'target_size' ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <span className="shrink-0">目标体积</span>
                    <input
                      type="number"
                      step={pdfTargetUnit === 'MB' ? 0.5 : 50}
                      value={pdfTargetVal}
                      onChange={(e) => setPdfTargetVal(Number(e.target.value) || 1)}
                      className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <select
                      value={pdfTargetUnit}
                      onChange={(e) => setPdfTargetUnit(e.target.value as 'MB' | 'KB')}
                      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="MB">MB</option>
                      <option value="KB">KB</option>
                    </select>
                  </div>
                  <div className="flex gap-1 flex-wrap">
                    {pdfMeta && (
                      <button
                        onClick={() => {
                          setPdfTargetUnit('MB');
                          setPdfTargetVal(Math.max(0.2, Number((pdfMeta.size_bytes / 1024 / 1024 * 0.1).toFixed(2))));
                        }}
                        className="px-2 py-0.5 rounded bg-ocean-50 text-ocean-700 dark:bg-ocean-950 dark:text-ocean-300"
                      >
                        极限 10%
                      </button>
                    )}
                    {[1, 2, 5, 10].map((v) => (
                      <button
                        key={v}
                        onClick={() => {
                          setPdfTargetUnit('MB');
                          setPdfTargetVal(v);
                        }}
                        className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-ocean-50 hover:text-ocean-600"
                      >
                        {v} MB
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <select
                  value={pdfPreset}
                  onChange={(e) => setPdfPreset(e.target.value as typeof pdfPreset)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="high">高清近无损 (180 DPI)</option>
                  <option value="balanced">均衡高压缩 (140 DPI · 推荐)</option>
                  <option value="extreme_color">极限彩色保真 (110 DPI)</option>
                  <option value="bw_doc">超极限黑白文档 (灰度去噪)</option>
                </select>
              )}

              <div>
                <div className="flex justify-between"><span>白底漂白去噪（保护红章）</span><span>{whiten}%</span></div>
                <input type="range" min={0} max={100} value={whiten} onChange={(e) => setWhiten(Number(e.target.value))} className="w-full accent-ocean-600" />
              </div>

              <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={keepColor} onChange={(e) => setKeepColor(e.target.checked)} className="accent-ocean-600" />
                  <span>强制保留彩色公章与彩图</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={sharpen} onChange={(e) => setSharpen(e.target.checked)} className="accent-ocean-600" />
                  <span>降采样后边缘微锐化保字</span>
                </label>
              </div>
            </>
          )}

          {sub === 'video' && (
            <>
              <select
                value={vMode}
                onChange={(e) => setVMode(e.target.value as typeof vMode)}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="target_total_mb">按合计目标总大小自动匹配码率（推荐）</option>
                <option value="crf">恒定画质 CRF</option>
                <option value="bitrate">固定视频码率 (kbps)</option>
              </select>

              {vMode === 'crf' && (
                <div className="space-y-1.5">
                  <div className="flex justify-between"><span>CRF 画质（越小越清晰）</span><span>{crf}</span></div>
                  <input type="range" min={18} max={36} value={crf} onChange={(e) => setCrf(Number(e.target.value))} className="w-full accent-ocean-600" />
                  <button
                    disabled={sampling || videos.filter((v) => v.selected).length === 0}
                    onClick={handleSampleCrf}
                    className="w-full py-1.5 rounded border border-ocean-500 text-ocean-600 hover:bg-ocean-50 dark:hover:bg-ocean-950/40 flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> {sampling ? '正在 10 秒试压采样...' : '10 秒快速采样精算体积'}
                  </button>
                </div>
              )}

              {vMode === 'target_total_mb' && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="shrink-0">合计目标</span>
                    <input
                      type="number"
                      value={vTargetMb}
                      onChange={(e) => setVTargetMb(Number(e.target.value) || 20)}
                      className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <select
                      value={vUnitDec ? 'MB' : 'MiB'}
                      onChange={(e) => setVUnitDec(e.target.value === 'MB')}
                      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="MiB">MiB (1024)</option>
                      <option value="MB">MB (1000)</option>
                    </select>
                  </div>
                  <select
                    value={vAlloc}
                    onChange={(e) => setVAlloc(e.target.value as typeof vAlloc)}
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="complexity">码率分配：智能复杂度加权（推荐）</option>
                    <option value="duration">码率分配：按时长平均</option>
                    <option value="proportional">码率分配：按原体积等比</option>
                  </select>
                </div>
              )}

              {vMode === 'bitrate' && (
                <div className="flex items-center gap-2">
                  <span>视频码率 (kbps)</span>
                  <input
                    type="number"
                    step={100}
                    value={vBitrate}
                    onChange={(e) => setVBitrate(Number(e.target.value) || 800)}
                    className="w-24 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label className="text-[11px] text-slate-500">编码格式</label>
                  <select value={vCodec} onChange={(e) => setVCodec(e.target.value as typeof vCodec)} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    <option value="libx264">H.264 通用</option>
                    <option value="libx265">H.265 高压缩</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">编码速度</label>
                  <select value={vPreset} onChange={(e) => setVPreset(e.target.value as typeof vPreset)} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    <option value="veryfast">极快</option>
                    <option value="fast">快速</option>
                    <option value="medium">均衡</option>
                    <option value="slow">高压缩慢速</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">分辨率</label>
                  <select value={vResMode} onChange={(e) => setVResMode(e.target.value as typeof vResMode)} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    <option value="keep">保持原样</option>
                    <option value="1080p">限高 1080p</option>
                    <option value="720p">限高 720p</option>
                    <option value="540p">限高 540p</option>
                    <option value="480p">限高 480p</option>
                    <option value="scale_pct">按百分比缩放</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">帧率</label>
                  <select value={vFpsMode} onChange={(e) => setVFpsMode(e.target.value as typeof vFpsMode)} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    <option value="keep">保持原帧率</option>
                    <option value="60">60 fps</option>
                    <option value="30">30 fps</option>
                    <option value="24">24 fps</option>
                    <option value="15">15 fps</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">音频处理</label>
                  <select value={vAudioMode} onChange={(e) => setVAudioMode(e.target.value as typeof vAudioMode)} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    <option value="128k">AAC 128k</option>
                    <option value="96k">AAC 96k</option>
                    <option value="64k">AAC 64k</option>
                    <option value="192k">AAC 192k</option>
                    <option value="copy">原音轨拷贝</option>
                    <option value="none">移除音频</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">并发任务</label>
                  <select value={vParallel} onChange={(e) => setVParallel(Number(e.target.value))} className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>{n} 路并行</option>
                    ))}
                  </select>
                </div>
              </div>

              {vResMode === 'scale_pct' && (
                <div>
                  <div className="flex justify-between"><span>分辨率缩放比例</span><span>{vScalePct}%</span></div>
                  <input type="range" min={30} max={95} value={vScalePct} onChange={(e) => setVScalePct(Number(e.target.value))} className="w-full accent-ocean-600" />
                </div>
              )}
            </>
          )}

          {sub === 'image' && (
            <>
              <select
                value={imgFmt}
                onChange={(e) => setImgFmt(e.target.value as 'jpg' | 'webp' | 'png')}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="jpg">JPG 有损高压缩（透明铺白底）</option>
                <option value="webp">WebP 极小体积（保透明）</option>
                <option value="png">PNG 无损优化（保透明）</option>
              </select>
              <div>
                <div className="flex justify-between"><span>画质系数</span><span>{imgQ}%</span></div>
                <input type="range" min={20} max={95} value={imgQ} onChange={(e) => setImgQ(Number(e.target.value))} className="w-full accent-ocean-600" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-slate-500">最大边长 (0不限)</label>
                  <input type="number" step={200} value={imgMaxW} onChange={(e) => setImgMaxW(Number(e.target.value) || 0)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">目标大小 KB (0不限)</label>
                  <input type="number" step={50} value={imgTargetKb} onChange={(e) => setImgTargetKb(Number(e.target.value) || 0)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
              </div>
              <div className="text-[11px] text-slate-400">设定目标 KB 后将自动进行质量二分与等比缩放双阶段达标压缩。</div>
            </>
          )}

          {sub === 'office' && (
            <>
              <div>
                <div className="flex justify-between"><span>内嵌大图压缩质量</span><span>{officeQ}%</span></div>
                <input type="range" min={35} max={95} value={officeQ} onChange={(e) => setOfficeQ(Number(e.target.value))} className="w-full accent-ocean-600" />
              </div>
              <div>
                <label className="text-[11px] text-slate-500">内嵌图最大边长 (px)</label>
                <input type="number" step={200} value={officeMaxW} onChange={(e) => setOfficeMaxW(Number(e.target.value) || 1920)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 space-y-1">
                <div>• 完整保留 Word/Excel/PPT 的文字、公式、排版与样式。</div>
                <div>• 仅在压缩后确实更小时替换内嵌图，绝不反向变大。</div>
                <div>• 含数字签名的文档将自动拦截跳过。</div>
              </div>
            </>
          )}

          {/* 公共输出目录 */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>自定义输出目录（留空输出至同目录）</span>
              <button
                onClick={async () => {
                  const res = await pickNativeFiles([], true, '选择压缩输出目录');
                  if (res && res[0]) setOutputDir(res[0]);
                }}
                className="text-ocean-600 hover:underline"
              >
                选择
              </button>
            </div>
            <input
              value={outputDir}
              onChange={(e) => setOutputDir(e.target.value)}
              placeholder="留空则输出到原文件所在目录"
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
            />
          </div>
        </div>

        <RelayActionBar
          currentModule="compressor"
          actionLabel={`开始极限压缩 (${activeCount} 个)`}
          disabled={activeCount === 0}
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
