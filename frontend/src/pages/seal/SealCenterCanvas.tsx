import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Maximize2,
  RotateCw,
  ZoomIn,
  ZoomOut,
  FileWarning,
  Link2,
  FileEdit,
} from 'lucide-react';
import { api } from './sealApi';
import type {
  CrossPageConfig,
  PdfFileEntry,
  SealAsset,
  StampLayerConfig,
  TextAnnotationConfig,
} from './sealTypes';

interface CenterCanvasProps {
  file: PdfFileEntry | null;
  currentPage: number;
  onPageChange: (page: number) => void;
  seals: SealAsset[];
  crossPage: CrossPageConfig;
  layers: StampLayerConfig[];
  selectedLayerId: string | null;
  onSelectLayer: (id: string | null) => void;
  onUpdateLayer: (id: string, patch: Partial<StampLayerConfig>) => void;
  textAnnotation: TextAnnotationConfig;
  onOpenCrossVerify: () => void;
}

function pageMatchesRule(
  pageIndex: number,
  totalPages: number,
  rule: string,
  customExpr: string,
): boolean {
  if (totalPages <= 0) return false;
  if (rule === 'first') return pageIndex === 0;
  if (rule === 'last') return pageIndex === totalPages - 1;
  if (rule === 'all') return true;
  if (rule === 'odd') return (pageIndex + 1) % 2 === 1;
  if (rule === 'even') return (pageIndex + 1) % 2 === 0;
  if (rule === 'custom') {
    const p1 = pageIndex + 1;
    const parts = (customExpr || '').split(/[,，;；\s]+/).filter(Boolean);
    for (const part of parts) {
      const low = part.toLowerCase();
      if (low.includes('-')) {
        const [a, b] = low.split('-');
        const start = a === '' || a === 'start' ? 1 : parseInt(a, 10);
        const end = b === '' || b === 'end' || b === 'last' ? totalPages : parseInt(b, 10);
        if (!Number.isNaN(start) && !Number.isNaN(end) && p1 >= Math.min(start, end) && p1 <= Math.max(start, end)) {
          return true;
        }
      } else if (low === 'end' || low === 'last') {
        if (p1 === totalPages) return true;
      } else if (low === 'first') {
        if (p1 === 1) return true;
      } else if (parseInt(low, 10) === p1) {
        return true;
      }
    }
    return false;
  }
  return false;
}

export const CenterCanvas: React.FC<CenterCanvasProps> = ({
  file,
  currentPage,
  onPageChange,
  seals,
  crossPage,
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  textAnnotation,
  onOpenCrossVerify,
}) => {
  const [zoom, setZoom] = useState(1.0);
  const [pageInput, setPageInput] = useState('1');
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const [renderedSize, setRenderedSize] = useState({ width: 595, height: 842 });

  const sealMap = useMemo(() => new Map(seals.map((s) => [s.id, s])), [seals]);

  useEffect(() => {
    setPageInput(String(currentPage + 1));
  }, [currentPage]);

  const pageMeta = file?.pages?.[currentPage] || { width_mm: 210, height_mm: 297 };

  // 实时监听纸张容器实际像素尺寸（彻底修复缩放 zoom 时 renderedSize 停留在旧值导致骑缝红框偏移溢出）
  useEffect(() => {
    const el = pageBoxRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setRenderedSize((prev) =>
          Math.abs(prev.width - rect.width) > 0.5 || Math.abs(prev.height - rect.height) > 0.5
            ? { width: rect.width, height: rect.height }
            : prev,
        );
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [zoom, file?.path, currentPage, pageMeta.width_mm, pageMeta.height_mm]);

  const pxPerMm = renderedSize.width / Math.max(1, pageMeta.width_mm);
  const selectedLayer = useMemo(
    () => layers.find((l) => l.id === selectedLayerId) || null,
    [layers, selectedLayerId],
  );

  // 获取图层在当前页的有效定位参数（支持单页独立定位覆盖）
  const getEffectivePos = (layer: StampLayerConfig) => {
    const ov = layer.position_mode === 'per_page' ? layer.page_overrides?.[String(currentPage)] : undefined;
    return {
      x_ratio: ov ? ov.x_ratio : layer.x_ratio,
      y_ratio: ov ? ov.y_ratio : layer.y_ratio,
      size_mm: ov ? ov.size_mm : layer.size_mm,
      rotation: ov ? ov.rotation : layer.rotation,
      isOverridden: Boolean(ov),
    };
  };

  // 拖拽 / 缩放 / 旋转交互状态（根据 position_mode 决定同步所有页或仅修改当前页）
  const startDrag = (
    e: React.MouseEvent,
    layer: StampLayerConfig,
    mode: 'move' | 'resize' | 'rotate',
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectLayer(layer.id);
    const box = pageBoxRef.current?.getBoundingClientRect();
    if (!box) return;

    const eff = getEffectivePos(layer);
    const startX = e.clientX;
    const startY = e.clientY;
    const initXRatio = eff.x_ratio;
    const initYRatio = eff.y_ratio;
    const initSizeMm = eff.size_mm;
    const initRot = eff.rotation;
    const centerPxX = box.left + eff.x_ratio * box.width;
    const centerPxY = box.top + eff.y_ratio * box.height;
    const isPerPage = layer.position_mode === 'per_page';
    const pageKey = String(currentPage);

    const applyUpdate = (next: { x_ratio?: number; y_ratio?: number; size_mm?: number; rotation?: number }) => {
      if (isPerPage) {
        onUpdateLayer(layer.id, {
          page_overrides: {
            ...(layer.page_overrides || {}),
            [pageKey]: {
              x_ratio: next.x_ratio ?? initXRatio,
              y_ratio: next.y_ratio ?? initYRatio,
              size_mm: next.size_mm ?? initSizeMm,
              rotation: next.rotation ?? initRot,
            },
          },
        });
      } else {
        onUpdateLayer(layer.id, next);
      }
    };

    const onMouseMove = (ev: MouseEvent) => {
      if (mode === 'move') {
        const nx = Math.max(0, Math.min(1, initXRatio + (ev.clientX - startX) / box.width));
        const ny = Math.max(0, Math.min(1, initYRatio + (ev.clientY - startY) / box.height));
        applyUpdate({
          x_ratio: Number(nx.toFixed(4)),
          y_ratio: Number(ny.toFixed(4)),
        });
      } else if (mode === 'resize') {
        const dx = ev.clientX - startX;
        const deltaMm = (dx * 2) / Math.max(0.2, pxPerMm);
        const nextMm = Math.max(10, Math.min(160, initSizeMm + deltaMm));
        applyUpdate({ size_mm: Number(nextMm.toFixed(1)) });
      } else if (mode === 'rotate') {
        const angleRad = Math.atan2(ev.clientY - centerPxY, ev.clientX - centerPxX);
        const deg = Math.round((angleRad * 180) / Math.PI + 90);
        applyUpdate({ rotation: deg });
      }
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // 计算骑缝章在当前页上的边缘可视化提示条
  const crossPageOverlay = useMemo(() => {
    if (!file || !file.unlocked || !crossPage.enabled || crossPage.mode === 'none' || !crossPage.seal_id) {
      return null;
    }
    const total = file.page_count;
    if (total < 2) return null;
    if (crossPage.skip_first_page && currentPage === 0) return null;
    if (crossPage.skip_last_page && currentPage === total - 1) return null;
    if (crossPage.mode === 'odd' && (currentPage + 1) % 2 === 0) return null;
    if (crossPage.mode === 'even' && (currentPage + 1) % 2 === 1) return null;

    const seal = sealMap.get(crossPage.seal_id);
    const aspect = seal ? seal.height_px / Math.max(1, seal.width_px) : 1;
    const totalW = crossPage.size_mm * pxPerMm;
    const totalH = totalW * aspect;

    // 计算当前页有效边缘（双面打印偶数页翻转）
    let effEdge = crossPage.edge;
    if (crossPage.alternate_duplex && (currentPage + 1) % 2 === 0) {
      const opp: Record<string, typeof crossPage.edge> = {
        right: 'left',
        left: 'right',
        top: 'bottom',
        bottom: 'top',
      };
      effEdge = opp[crossPage.edge];
    }

    const sliceCount = Math.min(total, Math.max(2, crossPage.max_slices));
    const sliceThickness = Math.max(8, (effEdge === 'right' || effEdge === 'left' ? totalW : totalH) / sliceCount);

    let style: React.CSSProperties = {};
    if (effEdge === 'right' || effEdge === 'left') {
      const top = Math.max(0, Math.min(renderedSize.height - totalH, (renderedSize.height * crossPage.position_percent) / 100 - totalH / 2));
      style = {
        top,
        height: totalH,
        width: sliceThickness,
        [effEdge]: 0,
      };
    } else {
      const left = Math.max(0, Math.min(renderedSize.width - totalW, (renderedSize.width * crossPage.position_percent) / 100 - totalW / 2));
      style = {
        left,
        width: totalW,
        height: sliceThickness,
        [effEdge]: 0,
      };
    }
    return { style, effEdge };
  }, [file, crossPage, currentPage, sealMap, pxPerMm, renderedSize]);

  return (
    <main className="flex-1 min-w-0 flex flex-col bg-slate-100 dark:bg-slate-950 h-full overflow-hidden">
      {/* 顶部画布工具栏（全单行不折行，窗口模式下也保持精致对齐） */}
      <div className="h-10 px-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
        <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
          <button
            disabled={!file || currentPage <= 0}
            onClick={() => onPageChange(currentPage - 1)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 shrink-0"
            title="上一页"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-1 text-xs whitespace-nowrap shrink-0">
            <input
              type="text"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const n = parseInt(pageInput, 10);
                if (file && !Number.isNaN(n) && n >= 1 && n <= file.page_count) {
                  onPageChange(n - 1);
                } else {
                  setPageInput(String(currentPage + 1));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              className="w-9 text-center py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-transparent tabular-nums"
            />
            <span className="text-slate-400 tabular-nums whitespace-nowrap">
              / {file?.unlocked ? file.page_count : 0}
            </span>
          </div>
          <button
            disabled={!file || !file.unlocked || currentPage >= file.page_count - 1}
            onClick={() => onPageChange(currentPage + 1)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 shrink-0"
            title="下一页"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {file?.unlocked && (
            <span
              title={`页面精确物理尺寸：${pageMeta.width_mm} × ${pageMeta.height_mm} mm`}
              className="ml-1 text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 tabular-nums whitespace-nowrap shrink-0"
            >
              {Math.round(pageMeta.width_mm)}×{Math.round(pageMeta.height_mm)}mm
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          {/* 普通印章定位模式一键切换：同步全页 vs 仅当前页 */}
          {selectedLayer && file?.unlocked && (
            <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px] bg-slate-50 dark:bg-slate-800 shrink-0">
              <button
                onClick={() => onUpdateLayer(selectedLayer.id, { position_mode: 'global' })}
                title="调整印章时同步更新所有生效页位置"
                className={`px-2 py-1 flex items-center gap-1 whitespace-nowrap transition-colors ${
                  selectedLayer.position_mode !== 'per_page'
                    ? 'bg-brand-600 text-white font-medium'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                }`}
              >
                <Link2 className="w-3 h-3 shrink-0" /> 同步全页
              </button>
              <button
                onClick={() => onUpdateLayer(selectedLayer.id, { position_mode: 'per_page' })}
                title="拖动/缩放/旋转仅修改当前页位置，不影响其他页"
                className={`px-2 py-1 flex items-center gap-1 whitespace-nowrap transition-colors ${
                  selectedLayer.position_mode === 'per_page'
                    ? 'bg-brand-600 text-white font-medium'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                }`}
              >
                <FileEdit className="w-3 h-3 shrink-0" /> 仅当前页
              </button>
            </div>
          )}

          {crossPage.enabled && crossPage.seal_id && file?.unlocked && (
            <button
              onClick={onOpenCrossVerify}
              title="骑缝章切片与拼合防伪验证预览"
              className="text-[11px] px-2 py-1 rounded-md bg-red-50 dark:bg-red-950/40 text-brand-700 dark:text-red-300 border border-brand-500/30 hover:bg-red-100 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              骑缝校验
            </button>
          )}
          <div className="flex items-center gap-0.5 border-l border-slate-200 dark:border-slate-700 pl-1.5 shrink-0">
            <button
              onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="缩小"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] w-9 text-center tabular-nums whitespace-nowrap">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="放大"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoom(1.0)}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              title="重置缩放"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* 中央画布区 */}
      <div
        className="flex-1 overflow-auto flex items-start justify-center p-6"
        onClick={() => onSelectLayer(null)}
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            setZoom((z) => Math.max(0.4, Math.min(2.2, Number((z + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)))));
          }
        }}
      >
        {!file ? (
          <div className="my-auto text-center text-slate-400 space-y-2">
            <p className="text-sm font-medium">请在左侧导入或拖入 PDF 合同文件</p>
            <p className="text-xs">支持所见即所得直接拖拽印章、等比缩放、旋转，骑缝章与多枚普通印章互不冲突</p>
          </div>
        ) : !file.unlocked ? (
          <div className="my-auto text-center text-amber-600 space-y-2">
            <FileWarning className="w-10 h-10 mx-auto" />
            <p className="text-sm font-medium">当前 PDF 已加密</p>
            <p className="text-xs text-slate-500">请在左侧文件列表中输入正确的打开密码后预览</p>
          </div>
        ) : (
          <div
            ref={pageBoxRef}
            className="relative bg-white shadow-xl ring-1 ring-slate-900/10 select-none"
            style={{
              width: Math.round(560 * zoom),
              aspectRatio: `${pageMeta.width_mm} / ${pageMeta.height_mm}`,
            }}
          >
            {/* PDF 页面高清渲染底图 */}
            <img
              src={api.pdfRenderUrl(file.path, currentPage, 144, file.open_password)}
              alt={`第 ${currentPage + 1} 页`}
              draggable={false}
              onLoad={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setRenderedSize({ width: rect.width, height: rect.height });
              }}
              className="w-full h-full object-contain block pointer-events-none"
            />

            {/* 骑缝章边缘实时位置与切片提示区 */}
            {crossPageOverlay && (
              <div
                style={crossPageOverlay.style}
                className="absolute pointer-events-none border-2 border-dashed border-brand-600 bg-brand-600/20 flex items-center justify-center"
                title="骑缝章切片落位区（无冲突独立图层）"
              >
                <span className="text-[9px] font-bold text-brand-700 bg-white/85 px-0.5 rounded whitespace-nowrap">
                  骑缝
                </span>
              </div>
            )}

            {/* 辅助文字签注实时预览 */}
            {textAnnotation.enabled &&
              textAnnotation.text.trim() &&
              pageMatchesRule(currentPage, file.page_count, textAnnotation.page_rule, textAnnotation.custom_pages) && (
                <div
                  className="absolute pointer-events-none whitespace-nowrap font-medium"
                  style={{
                    left: `${textAnnotation.x_ratio * 100}%`,
                    top: `${textAnnotation.y_ratio * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${textAnnotation.rotation}deg)`,
                    color: textAnnotation.color,
                    opacity: textAnnotation.opacity / 100,
                    fontSize: `${Math.max(9, textAnnotation.font_size_pt * (renderedSize.width / 595))}px`,
                  }}
                >
                  {textAnnotation.text.replace('{date}', new Date().toISOString().slice(0, 10))}
                </div>
              )}

            {/* 普通印章所见即所得交互图层 */}
            {layers.map((layer) => {
              if (!layer.enabled || !layer.seal_id) return null;
              if (!pageMatchesRule(currentPage, file.page_count, layer.page_rule, layer.custom_pages)) {
                return null;
              }
              const seal = sealMap.get(layer.seal_id);
              const eff = getEffectivePos(layer);
              const aspect = seal ? seal.height_px / Math.max(1, seal.width_px) : 1;
              const widthPx = eff.size_mm * pxPerMm;
              const heightPx = widthPx * aspect;
              const isSelected = layer.id === selectedLayerId;

              return (
                <div
                  key={layer.id}
                  onMouseDown={(e) => startDrag(e, layer, 'move')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectLayer(layer.id);
                  }}
                  style={{
                    left: `${eff.x_ratio * 100}%`,
                    top: `${eff.y_ratio * 100}%`,
                    width: widthPx,
                    height: heightPx,
                    transform: `translate(-50%, -50%) rotate(${eff.rotation}deg)`,
                  }}
                  className={`absolute cursor-move group ${
                    isSelected
                      ? 'ring-2 ring-brand-600 ring-offset-1'
                      : 'hover:ring-1 hover:ring-brand-400'
                  }`}
                >
                  <img
                    src={api.sealImageUrl(layer.seal_id)}
                    alt={layer.name}
                    draggable={false}
                    style={{
                      opacity: layer.opacity / 100,
                      mixBlendMode: layer.blend_mode === 'multiply' ? 'multiply' : 'normal',
                    }}
                    className="w-full h-full object-contain pointer-events-none"
                  />

                  {isSelected && (
                    <>
                      {/* 顶部旋转手柄 */}
                      <div
                        onMouseDown={(e) => startDrag(e, layer, 'rotate')}
                        title="按住拖动旋转印章"
                        className="absolute -top-7 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-brand-600 text-white flex items-center justify-center cursor-grab shadow"
                      >
                        <RotateCw className="w-3 h-3" />
                      </div>
                      {/* 右下角等比缩放手柄 */}
                      <div
                        onMouseDown={(e) => startDrag(e, layer, 'resize')}
                        title="按住拖动调整物理毫米尺寸"
                        className="absolute -right-2 -bottom-2 w-4 h-4 rounded-sm bg-white border-2 border-brand-600 cursor-nwse-resize shadow"
                      />
                      {/* 实时物理尺寸与模式气泡 */}
                      <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-slate-900/85 text-white text-[10px] whitespace-nowrap pointer-events-none">
                        {eff.size_mm}mm · {eff.rotation}°
                        {layer.position_mode === 'per_page' ? (eff.isOverridden ? ' · 本页独立' : ' · 单页模式') : ''}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
};
