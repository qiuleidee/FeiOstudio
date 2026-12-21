import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, FolderOpen, Image as ImageIcon, LayoutGrid, Plus, ScanLine, Trash2 } from 'lucide-react';
import { API_BASE, apiFetch, apiFetchBlobUrl, coreApi, pickNativeFiles } from '../api/client';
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

  // 子页 2：拼图 / 证件 A4 实时画布
  const [canvasMode, setCanvasMode] = useState<'idcard' | 'stitch'>('idcard');
  const [idFront, setIdFront] = useState('');
  const [idBack, setIdBack] = useState('');
  const [idWm, setIdWm] = useState('仅供办理指定业务使用，他用无效');
  const [wmAngle, setWmAngle] = useState(24);
  const [wmOpacity, setWmOpacity] = useState(95);
  const [wmSize, setWmSize] = useState(34);
  const [wmColor, setWmColor] = useState('#B41E1E');
  const [idOutFmt, setIdOutFmt] = useState<'pdf' | 'png'>('pdf');
  const [idPreviewUrl, setIdPreviewUrl] = useState('');

  const [stitchFiles, setStitchFiles] = useState<string[]>([]);
  const [stitchMode, setStitchMode] = useState<'vertical' | 'horizontal' | 'grid'>('vertical');
  const [gridCols, setGridCols] = useState(2);
  const [gap, setGap] = useState(12);
  const [bgColor, setBgColor] = useState('#FFFFFF');
  const [stitchFmt, setStitchFmt] = useState<'png' | 'jpg'>('png');

  // 子页 3：格式互转 & ICO 六尺寸实时预览
  const [fmtTab, setFmtTab] = useState<'convert' | 'ico'>('convert');
  const [convFiles, setConvFiles] = useState<string[]>([]);
  const [targetFmt, setTargetFmt] = useState<'jpg' | 'png' | 'webp' | 'bmp' | 'tiff'>('jpg');
  const [quality, setQuality] = useState(92);
  const [fillBg, setFillBg] = useState('#FFFFFF');
  const [icoFile, setIcoFile] = useState('');

  useEffect(() => {
    if (subTabReq?.tab === 'scan' || subTabReq?.tab === 'stitch' || subTabReq?.tab === 'format') {
      setSub(subTabReq.tab);
    }
  }, [subTabReq]);

  // 实时刷新 A4 证件防盗水印预览画布（防抖 220ms）
  useEffect(() => {
    if (sub !== 'stitch' || canvasMode !== 'idcard' || !idFront) {
      setIdPreviewUrl('');
      return;
    }
    const timer = window.setTimeout(() => {
      apiFetchBlobUrl('/api/imgtools/idcard-a4-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          front_path: idFront,
          back_path: idBack,
          watermark_text: idWm,
          wm_angle: wmAngle,
          wm_opacity: wmOpacity,
          wm_size: wmSize,
          wm_color: wmColor,
        }),
      })
        .then((u) => setIdPreviewUrl((old) => { if (old) URL.revokeObjectURL(old); return u; }))
        .catch(() => {});
    }, 220);
    return () => window.clearTimeout(timer);
  }, [sub, canvasMode, idFront, idBack, idWm, wmAngle, wmOpacity, wmSize, wmColor]);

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
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* 顶部子页切换栏 */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['scan', '白板扫描增强', <ScanLine className="w-3.5 h-3.5" key="s" />],
              ['stitch', '证件 A4 排版 & 多图拼接', <LayoutGrid className="w-3.5 h-3.5" key="g" />],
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
                sub === id ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {icon} {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          {msg && sub !== 'scan' && <span className="text-ocean-600 truncate max-w-md">{msg}</span>}
          {lastOut && sub !== 'scan' && (
            <button onClick={() => coreApi.openFolder(lastOut)} className="text-ocean-600 hover:underline flex items-center gap-1 shrink-0">
              <FolderOpen className="w-3.5 h-3.5" /> 打开输出目录
            </button>
          )}
        </div>
      </div>

      {/* 子页 1：保持原 WhiteboardPage 完整挂载 */}
      <div className={sub === 'scan' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
        <WhiteboardPage incomingRelay={incomingRelay} onRelayFiles={onRelayFiles} />
      </div>

      {/* 子页 2：满屏三栏实时画布（证件 A4 防盗水印 / 多图拼接） */}
      {sub === 'stitch' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <aside className="w-[235px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-1">
              <button onClick={() => setCanvasMode('idcard')} className={`py-1.5 rounded-md font-medium ${canvasMode === 'idcard' ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>证件 A4 排版</button>
              <button onClick={() => setCanvasMode('stitch')} className={`py-1.5 rounded-md font-medium ${canvasMode === 'stitch' ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>多图无缝拼接</button>
            </div>
            <div className="p-2.5 flex-1 overflow-y-auto space-y-2.5">
              {canvasMode === 'idcard' ? (
                <>
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="font-semibold">1. 证件正面（必选）</div>
                    <button onClick={async () => { const f = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp'], false, '选择证件正面'); if (f?.[0]) setIdFront(f[0]); }} className="w-full py-1.5 rounded bg-ocean-600 text-white">选择正面照片</button>
                    {idFront && <div className="text-[11px] text-slate-500 truncate">{nameOf(idFront)}</div>}
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="font-semibold">2. 证件反面（可选）</div>
                    <button onClick={async () => { const f = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp'], false, '选择证件反面'); if (f?.[0]) setIdBack(f[0]); }} className="w-full py-1.5 rounded border hover:bg-slate-50 dark:hover:bg-slate-800">选择反面照片</button>
                    {idBack && <div className="text-[11px] text-slate-500 truncate">{nameOf(idBack)}</div>}
                  </div>
                </>
              ) : (
                <>
                  <button onClick={async () => { const fs = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp', 'bmp'], false, '添加待拼接图片'); if (fs?.length) setStitchFiles((p) => [...p, ...fs]); }} className="w-full py-1.5 rounded-lg bg-ocean-600 text-white font-medium flex items-center justify-center gap-1"><Plus className="w-3.5 h-3.5" /> 添加图片</button>
                  {stitchFiles.map((f, i) => (
                    <div key={`${f}-${i}`} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center gap-2">
                      <img src={`${API_BASE}/api/imgtools/thumb?path=${encodeURIComponent(f)}&size=72`} alt="" className="w-9 h-9 object-cover rounded shrink-0" />
                      <span className="truncate flex-1">{nameOf(f)}</span>
                      <div className="flex flex-col shrink-0">
                        <button disabled={i === 0} onClick={() => setStitchFiles((a) => { const n = [...a]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })} className="disabled:opacity-30"><ArrowUp className="w-3 h-3" /></button>
                        <button disabled={i === stitchFiles.length - 1} onClick={() => setStitchFiles((a) => { const n = [...a]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })} className="disabled:opacity-30"><ArrowDown className="w-3 h-3" /></button>
                      </div>
                      <button onClick={() => setStitchFiles((a) => a.filter((_, k) => k !== i))} className="text-red-500"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  ))}
                </>
              )}
            </div>
          </aside>

          {/* 中栏：所见即所得实时预览画布 */}
          <main className="flex-1 overflow-auto p-5 flex items-center justify-center bg-slate-100/80 dark:bg-slate-950">
            {canvasMode === 'idcard' ? (
              idPreviewUrl ? (
                <img src={idPreviewUrl} alt="A4 实时预览" className="max-h-[calc(100vh-140px)] shadow-2xl rounded border border-slate-300 bg-white object-contain" />
              ) : (
                <div className="w-[340px] aspect-[210/297] rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900 flex flex-col items-center justify-center text-slate-400 p-6 text-center gap-2">
                  <div className="font-semibold text-slate-500">1:1 标准 A4 证件实时画布</div>
                  <div className="text-[11px]">在左侧选择身份证正反面后，此处将实时呈现物理尺寸居中排版与防盗用途水印效果</div>
                </div>
              )
            ) : stitchFiles.length === 0 ? (
              <div className="text-slate-400">请在左侧添加 2 张以上图片，支持拖拽排序与实时预览</div>
            ) : (
              <div
                className="p-3 rounded-xl shadow-xl border border-slate-200 max-h-[calc(100vh-150px)] overflow-auto"
                style={{ backgroundColor: bgColor }}
              >
                <div
                  className={stitchMode === 'vertical' ? 'flex flex-col items-center' : stitchMode === 'horizontal' ? 'flex items-center' : 'grid'}
                  style={{
                    gap: `${Math.min(30, gap)}px`,
                    gridTemplateColumns: stitchMode === 'grid' ? `repeat(${gridCols}, minmax(120px, 1fr))` : undefined,
                  }}
                >
                  {stitchFiles.map((f, i) => (
                    <img key={`${f}-${i}`} src={`${API_BASE}/api/imgtools/thumb?path=${encodeURIComponent(f)}&size=320`} alt="" className="max-w-[260px] max-h-[220px] object-contain rounded-xs" />
                  ))}
                </div>
              </div>
            )}
          </main>

          {/* 右栏：实时参数面板 */}
          <aside className="w-[260px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between gap-3 overflow-y-auto">
            {canvasMode === 'idcard' ? (
              <>
                <div className="space-y-3">
                  <div className="font-bold">防盗水印与导出参数</div>
                  <div><label className="text-slate-500 block mb-1">防盗用途水印文字（留空不加）</label><input value={idWm} onChange={(e) => setIdWm(e.target.value)} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" /></div>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-slate-500 block mb-1">字号 ({wmSize})</label><input type="range" min={18} max={64} value={wmSize} onChange={(e) => setWmSize(Number(e.target.value))} className="w-full" /></div>
                    <div><label className="text-slate-500 block mb-1">角度 ({wmAngle}°)</label><input type="range" min={-60} max={60} value={wmAngle} onChange={(e) => setWmAngle(Number(e.target.value))} className="w-full" /></div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-slate-500 block mb-1">不透明度 ({wmOpacity})</label><input type="range" min={25} max={200} value={wmOpacity} onChange={(e) => setWmOpacity(Number(e.target.value))} className="w-full" /></div>
                    <div><label className="text-slate-500 block mb-1">水印颜色</label><input type="color" value={wmColor} onChange={(e) => setWmColor(e.target.value)} className="w-full h-7 rounded border" /></div>
                  </div>
                  <div><label className="text-slate-500 block mb-1">输出格式</label><select value={idOutFmt} onChange={(e) => setIdOutFmt(e.target.value as 'pdf' | 'png')} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950"><option value="pdf">标准 A4 打印 PDF</option><option value="png">高清 A4 PNG 图片</option></select></div>
                </div>
                <button
                  disabled={busy || !idFront}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_path: string }>('/api/imgtools/idcard-a4', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ front_path: idFront, back_path: idBack, watermark_text: idWm, wm_angle: wmAngle, wm_opacity: wmOpacity, wm_size: wmSize, wm_color: wmColor, output_format: idOutFmt }),
                      });
                      setLastOut(r.output_path);
                      setMsg(`A4 证件排版导出成功`);
                    })
                  }
                  className="w-full py-2.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium"
                >
                  导出高清 A4 排版文件
                </button>
              </>
            ) : (
              <>
                <div className="space-y-3">
                  <div className="font-bold">拼接排版参数</div>
                  <div><label className="text-slate-500 block mb-1">拼接方向</label><select value={stitchMode} onChange={(e) => setStitchMode(e.target.value as typeof stitchMode)} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950"><option value="vertical">竖向无缝长图</option><option value="horizontal">横向拼接</option><option value="grid">宫格网格拼接</option></select></div>
                  {stitchMode === 'grid' && <div><label className="text-slate-500 block mb-1">每行列数</label><input type="number" min={1} max={6} value={gridCols} onChange={(e) => setGridCols(Number(e.target.value) || 2)} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950" /></div>}
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-slate-500 block mb-1">间距 (px)</label><input type="number" min={0} max={100} value={gap} onChange={(e) => setGap(Number(e.target.value) || 0)} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950" /></div>
                    <div><label className="text-slate-500 block mb-1">底色</label><input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} className="w-full h-8 rounded border" /></div>
                  </div>
                  <div><label className="text-slate-500 block mb-1">输出格式</label><select value={stitchFmt} onChange={(e) => setStitchFmt(e.target.value as 'png' | 'jpg')} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950"><option value="png">PNG 无损</option><option value="jpg">JPG 轻量</option></select></div>
                </div>
                <button
                  disabled={busy || stitchFiles.length < 2}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_path: string; width: number; height: number }>('/api/imgtools/stitch', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: stitchFiles, mode: stitchMode, grid_cols: gridCols, gap, bg_color: bgColor, output_format: stitchFmt }),
                      });
                      setLastOut(r.output_path);
                      setMsg(`拼接完成（${r.width}×${r.height}）`);
                    })
                  }
                  className="w-full py-2.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
                >
                  导出高清拼接图 ({stitchFiles.length} 张)
                </button>
              </>
            )}
          </aside>
        </div>
      )}

      {/* 子页 3：格式互转 & ICO 六尺寸同屏真实预览 */}
      {sub === 'format' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <aside className="w-[235px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-1">
              <button onClick={() => setFmtTab('convert')} className={`py-1.5 rounded-md font-medium ${fmtTab === 'convert' ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>批量格式互转</button>
              <button onClick={() => setFmtTab('ico')} className={`py-1.5 rounded-md font-medium ${fmtTab === 'ico' ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>ICO 图标制作</button>
            </div>
            {fmtTab === 'convert' ? (
              <button onClick={async () => { const fs = await pickNativeFiles(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'], false, '选择待转格式图片'); if (fs?.length) setConvFiles(fs); }} className="w-full py-2 rounded-lg bg-ocean-600 text-white font-medium">选择图片 ({convFiles.length})</button>
            ) : (
              <button onClick={async () => { const fs = await pickNativeFiles(['png', 'jpg', 'jpeg', 'webp'], false, '选择图标原图'); if (fs?.[0]) setIcoFile(fs[0]); }} className="w-full py-2 rounded-lg bg-ocean-600 text-white font-medium">选择图标原图</button>
            )}
          </aside>

          <main className="flex-1 overflow-auto p-5 flex items-center justify-center">
            {fmtTab === 'ico' ? (
              !icoFile ? (
                <div className="text-slate-400">请在左侧选择原图，此处将同屏展示 16 / 32 / 48 / 64 / 128 / 256px 六种真实像素图标效果</div>
              ) : (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 flex items-end justify-center gap-6 flex-wrap shadow-sm">
                  {[256, 128, 64, 48, 32, 16].map((sz) => (
                    <div key={sz} className="flex flex-col items-center gap-2">
                      <div className="p-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-[linear-gradient(45deg,#eee_25%,transparent_25%,transparent_75%,#eee_75%),linear-gradient(45deg,#eee_25%,transparent_25%,transparent_75%,#eee_75%)] bg-[length:12px_12px] bg-[position:0_0,6px_6px]">
                        <img src={`${API_BASE}/api/imgtools/thumb?path=${encodeURIComponent(icoFile)}&size=${sz}`} alt={`${sz}px`} style={{ width: Math.min(sz, 160), height: Math.min(sz, 160) }} className="object-contain" />
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">{sz}×{sz}</span>
                    </div>
                  ))}
                </div>
              )
            ) : convFiles.length === 0 ? (
              <div className="text-slate-400">请在左侧选择一批图片进行批量格式转换</div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 w-full self-start">
                {convFiles.map((f, i) => (
                  <div key={`${f}-${i}`} className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col items-center gap-1.5">
                    <img src={`${API_BASE}/api/imgtools/thumb?path=${encodeURIComponent(f)}&size=160`} alt="" className="h-24 object-contain rounded" />
                    <div className="truncate w-full text-center text-[11px]">{nameOf(f)}</div>
                  </div>
                ))}
              </div>
            )}
          </main>

          <aside className="w-[250px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between">
            {fmtTab === 'convert' ? (
              <>
                <div className="space-y-3">
                  <div className="font-bold">转换参数</div>
                  <div><label className="text-slate-500 block mb-1">目标格式</label><select value={targetFmt} onChange={(e) => setTargetFmt(e.target.value as typeof targetFmt)} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950"><option value="jpg">JPG（通用）</option><option value="png">PNG（无损透明）</option><option value="webp">WebP（轻量高清）</option><option value="bmp">BMP</option><option value="tiff">TIFF</option></select></div>
                  <div><label className="text-slate-500 block mb-1">画质 ({quality})</label><input type="range" min={40} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="w-full" /></div>
                  <div><label className="text-slate-500 block mb-1">透明底填充色（转 JPG 时）</label><input type="color" value={fillBg} onChange={(e) => setFillBg(e.target.value)} className="w-full h-8 rounded border" /></div>
                </div>
                <button disabled={busy || convFiles.length === 0} onClick={() => run(async () => { const r = await apiFetch<{ output_files: string[]; count: number }>('/api/imgtools/convert-format', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: convFiles, target_format: targetFmt, quality, bg_color: fillBg }) }); if (r.output_files[0]) setLastOut(r.output_files[0]); setMsg(`批量转换完成（${r.count} 张）`); })} className="w-full py-2.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium">开始批量转换 ({convFiles.length})</button>
              </>
            ) : (
              <>
                <div className="space-y-2 text-slate-500">
                  <div className="font-bold text-slate-800 dark:text-slate-100">Windows 多尺寸图标打包</div>
                  <p>自动居中补齐正方形透明画布，一次打包 16/32/48/64/128/256px 全套高清图标尺寸。</p>
                </div>
                <button disabled={busy || !icoFile} onClick={() => run(async () => { const r = await apiFetch<{ output_path: string }>('/api/imgtools/make-ico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: icoFile }) }); setLastOut(r.output_path); setMsg(`ICO 图标已生成`); })} className="w-full py-2.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium">导出多尺寸 .ico</button>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
