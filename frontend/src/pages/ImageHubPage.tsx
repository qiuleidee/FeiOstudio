import React, { useEffect, useState } from 'react';
import { FolderOpen, Image as ImageIcon, LayoutGrid, ScanLine, Sparkles } from 'lucide-react';
import { apiFetch, coreApi, pickNativeFiles } from '../api/client';
import type { ModuleId, RelayPayload, SubTabRequest } from '../types/common';
import { WhiteboardPage } from './WhiteboardPage';

type ImgSub = 'scan' | 'stitch' | 'format';

export const ImageHubPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
  subTabReq?: SubTabRequest | null;
}> = ({ incomingRelay, onRelayFiles, subTabReq }) => {
  const [sub, setSub] = useState<ImgSub>('scan');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [lastOut, setLastOut] = useState('');

  // N7: 拼接与身份证排版
  const [stitchFiles, setStitchFiles] = useState<string[]>([]);
  const [stitchMode, setStitchMode] = useState<'vertical' | 'horizontal' | 'grid'>('vertical');
  const [gridCols, setGridCols] = useState(2);
  const [gap, setGap] = useState(12);
  const [stitchFmt, setStitchFmt] = useState<'png' | 'jpg'>('png');

  const [idFront, setIdFront] = useState('');
  const [idBack, setIdBack] = useState('');
  const [idWm, setIdWm] = useState('仅供办理指定业务使用，他用无效');
  const [idOutFmt, setIdOutFmt] = useState<'pdf' | 'png'>('pdf');

  // N13: 格式互转 & ICO 图标
  const [convFiles, setConvFiles] = useState<string[]>([]);
  const [targetFmt, setTargetFmt] = useState<'jpg' | 'png' | 'webp' | 'bmp' | 'tiff'>('jpg');
  const [quality, setQuality] = useState(92);
  const [icoFile, setIcoFile] = useState('');

  useEffect(() => {
    if (subTabReq?.tab === 'scan' || subTabReq?.tab === 'stitch' || subTabReq?.tab === 'format') {
      setSub(subTabReq.tab);
    }
  }, [subTabReq]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg('');
    try {
      await fn();
    } catch (e) {
      setMsg(`失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (p: string) => p.split(/[\\/]/).pop() || p;

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
      {/* 顶部轻量子页切换（默认直达白板扫描，零侵入原有功能） */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['scan', '白板扫描增强', <ScanLine className="w-3.5 h-3.5" key="s" />],
              ['stitch', '多图拼接 & 证件 A4 排版', <LayoutGrid className="w-3.5 h-3.5" key="g" />],
              ['format', '格式互转 & ICO 图标', <ImageIcon className="w-3.5 h-3.5" key="f" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              onClick={() => {
                setSub(id);
                setMsg('');
              }}
              className={`px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
                sub === id
                  ? 'bg-ocean-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {icon} {label}
            </button>
          ))}
        </div>
        {lastOut && sub !== 'scan' && (
          <button onClick={() => coreApi.openFolder(lastOut)} className="text-xs text-ocean-600 hover:underline flex items-center gap-1">
            <FolderOpen className="w-3.5 h-3.5" /> 打开输出目录
          </button>
        )}
      </div>

      {/* 子页 1：保持原 WhiteboardPage 完整挂载不丢状态 */}
      <div className={sub === 'scan' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
        <WhiteboardPage incomingRelay={incomingRelay} onRelayFiles={onRelayFiles} />
      </div>

      {/* 子页 2：多图拼接 & 证件 A4 防盗水印排版 */}
      {sub === 'stitch' && (
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-4xl mx-auto space-y-4 text-xs">
            {msg && <div className="p-2.5 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 text-ocean-800 dark:text-blue-200">{msg}</div>}

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm">1. 多图无缝拼接（竖向长图 / 横向 / 宫格）</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp', 'bmp'], false, '选择多张图片');
                    if (fs?.length) setStitchFiles(fs);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择图片 ({stitchFiles.length})
                </button>
                <select value={stitchMode} onChange={(e) => setStitchMode(e.target.value as 'vertical' | 'horizontal' | 'grid')} className="px-2 py-1.5 rounded border bg-white dark:bg-slate-950">
                  <option value="vertical">竖向拼长图</option>
                  <option value="horizontal">横向拼接</option>
                  <option value="grid">宫格网格拼接</option>
                </select>
                {stitchMode === 'grid' && (
                  <label className="flex items-center gap-1">列数<input type="number" min={1} max={6} value={gridCols} onChange={(e) => setGridCols(Number(e.target.value) || 2)} className="w-12 px-1.5 py-1 rounded border bg-white dark:bg-slate-950" /></label>
                )}
                <label className="flex items-center gap-1">间距px<input type="number" min={0} max={100} value={gap} onChange={(e) => setGap(Number(e.target.value) || 0)} className="w-14 px-1.5 py-1 rounded border bg-white dark:bg-slate-950" /></label>
                <select value={stitchFmt} onChange={(e) => setStitchFmt(e.target.value as 'png' | 'jpg')} className="px-2 py-1.5 rounded border bg-white dark:bg-slate-950">
                  <option value="png">PNG</option>
                  <option value="jpg">JPG</option>
                </select>
                <button
                  disabled={busy || stitchFiles.length < 2}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_path: string; width: number; height: number }>('/api/imgtools/stitch', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: stitchFiles, mode: stitchMode, grid_cols: gridCols, gap, output_format: stitchFmt }),
                      });
                      setLastOut(r.output_path);
                      setMsg(`拼接成功（${r.width}×${r.height}）：${r.output_path}`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  开始拼接
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-ocean-600" /> 2. 身份证 / 证件正反面一键 A4 防盗水印排版</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="p-2.5 rounded-lg border flex items-center justify-between gap-2">
                  <span className="truncate">正面：{idFront ? nameOf(idFront) : '未选择'}</span>
                  <button onClick={async () => { const f = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp'], false, '选择证件正面'); if (f?.[0]) setIdFront(f[0]); }} className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800">选择</button>
                </div>
                <div className="p-2.5 rounded-lg border flex items-center justify-between gap-2">
                  <span className="truncate">反面：{idBack ? nameOf(idBack) : '可选'}</span>
                  <button onClick={async () => { const f = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp'], false, '选择证件反面'); if (f?.[0]) setIdBack(f[0]); }} className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800">选择</button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input value={idWm} onChange={(e) => setIdWm(e.target.value)} placeholder="防盗用途水印（留空不加）" className="flex-1 px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <select value={idOutFmt} onChange={(e) => setIdOutFmt(e.target.value as 'pdf' | 'png')} className="px-2 py-1.5 rounded border bg-white dark:bg-slate-950">
                  <option value="pdf">导出 A4 打印 PDF</option>
                  <option value="png">导出 A4 高清 PNG</option>
                </select>
                <button
                  disabled={busy || !idFront}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_path: string }>('/api/imgtools/idcard-a4', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ front_path: idFront, back_path: idBack, watermark_text: idWm, output_format: idOutFmt }),
                      });
                      setLastOut(r.output_path);
                      setMsg(`A4 证件排版完成：${r.output_path}`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium"
                >
                  生成 A4 排版
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 子页 3：图片批量格式互转 & 多尺寸 ICO 图标制作 */}
      {sub === 'format' && (
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-4xl mx-auto space-y-4 text-xs">
            {msg && <div className="p-2.5 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 text-ocean-800 dark:text-blue-200">{msg}</div>}

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm">1. 图片批量格式互转（JPG / PNG / WebP / BMP / TIFF）</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'], false, '选择待转格式图片');
                    if (fs?.length) setConvFiles(fs);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择图片 ({convFiles.length})
                </button>
                <select value={targetFmt} onChange={(e) => setTargetFmt(e.target.value as typeof targetFmt)} className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950">
                  <option value="jpg">转为 JPG（通用）</option>
                  <option value="png">转为 PNG（无损透明）</option>
                  <option value="webp">转为 WebP（轻量）</option>
                  <option value="bmp">转为 BMP</option>
                  <option value="tiff">转为 TIFF</option>
                </select>
                <label className="flex items-center gap-1">质量<input type="number" min={30} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value) || 92)} className="w-14 px-1.5 py-1 rounded border bg-white dark:bg-slate-950" /></label>
                <button
                  disabled={busy || convFiles.length === 0}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_files: string[]; count: number }>('/api/imgtools/convert-format', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: convFiles, target_format: targetFmt, quality }),
                      });
                      if (r.output_files[0]) setLastOut(r.output_files[0]);
                      setMsg(`批量格式转换完成（共 ${r.count} 张）`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  开始批量转换
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm">2. 一键制作标准多尺寸 Windows 图标（.ico）</div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(['png', 'jpg', 'jpeg', 'webp'], false, '选择原图（推荐透明 PNG）');
                    if (fs?.[0]) setIcoFile(fs[0]);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择原图
                </button>
                <span className="truncate text-slate-500">{icoFile ? nameOf(icoFile) : '自动打包 16/32/48/64/128/256px 全套尺寸'}</span>
                <button
                  disabled={busy || !icoFile}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_path: string }>('/api/imgtools/make-ico', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: icoFile }),
                      });
                      setLastOut(r.output_path);
                      setMsg(`ICO 图标制作完成：${r.output_path}`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  生成 .ico 图标
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
