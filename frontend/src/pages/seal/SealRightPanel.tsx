import React, { useState } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  FolderOpen,
  Plus,
  Trash2,
  Shield,
  Sliders,
  Layers,
  Scissors,
  Sparkles,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { api } from './sealApi';
import { RelayActionBar } from '../../components/CommonUI';
import type { GlobalTaskRecord, ModuleId } from '../../types/common';
import type {
  CrossPageConfig,
  EncryptionConfig,
  OutputConfig,
  SealAsset,
  SignatureConfig,
  StampJobConfig,
  StampLayerConfig,
  TextAnnotationConfig,
} from './sealTypes';

interface RightPanelProps {
  config: StampJobConfig;
  onChangeConfig: (updater: (prev: StampJobConfig) => StampJobConfig) => void;
  seals: SealAsset[];
  currentPage: number;
  selectedLayerId: string | null;
  onSelectLayer: (id: string | null) => void;
  fileCount: number;
  batchStatus: GlobalTaskRecord | null;
  isRunning: boolean;
  autoRelayTarget: ModuleId | '';
  onChangeAutoRelay: (t: ModuleId | '') => void;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
  onStartBatch: () => Promise<void>;
  onCancelBatch: () => Promise<void>;
  onRetryBatch: () => Promise<void>;
}

type TabKey = 'cross' | 'layers' | 'output';

export const RightPanel: React.FC<RightPanelProps> = ({
  config,
  onChangeConfig,
  seals,
  currentPage,
  selectedLayerId,
  onSelectLayer,
  fileCount,
  batchStatus,
  isRunning,
  autoRelayTarget,
  onChangeAutoRelay,
  onRelayFiles,
  onStartBatch,
  onCancelBatch,
  onRetryBatch,
}) => {
  const [tab, setTab] = useState<TabKey>('cross');
  const [certMsg, setCertMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const updateCross = (patch: Partial<CrossPageConfig>) =>
    onChangeConfig((prev) => ({ ...prev, cross_page: { ...prev.cross_page, ...patch } }));

  const updateOutput = (patch: Partial<OutputConfig>) =>
    onChangeConfig((prev) => ({ ...prev, output: { ...prev.output, ...patch } }));

  const updateSig = (patch: Partial<SignatureConfig>) =>
    onChangeConfig((prev) => ({ ...prev, signature: { ...prev.signature, ...patch } }));

  const updateEnc = (patch: Partial<EncryptionConfig>) =>
    onChangeConfig((prev) => ({ ...prev, encryption: { ...prev.encryption, ...patch } }));

  const updateTextAnn = (patch: Partial<TextAnnotationConfig>) =>
    onChangeConfig((prev) => ({ ...prev, text_annotation: { ...prev.text_annotation, ...patch } }));

  const updateLayer = (id: string, patch: Partial<StampLayerConfig>) =>
    onChangeConfig((prev) => ({
      ...prev,
      stamp_layers: prev.stamp_layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }));

  const removeLayer = (id: string) => {
    onChangeConfig((prev) => ({
      ...prev,
      stamp_layers: prev.stamp_layers.filter((l) => l.id !== id),
    }));
    if (selectedLayerId === id) onSelectLayer(null);
  };

  const addBlankLayer = () => {
    const newId = `layer-${Date.now().toString(36)}`;
    const defaultSeal = seals[0] || null;
    const layer: StampLayerConfig = {
      id: newId,
      name: `印章图层 ${config.stamp_layers.length + 1}`,
      enabled: true,
      seal_id: defaultSeal?.id || null,
      page_rule: 'last',
      custom_pages: '',
      position_mode: 'global',
      page_overrides: {},
      x_ratio: 0.75,
      y_ratio: 0.82,
      size_mm: defaultSeal?.default_size_mm || 40,
      rotation: 0,
      crop_after_rotate: false,
      opacity: 100,
      blend_mode: 'multiply',
      realism: { enabled: false, angle_jitter: 2.5, position_jitter_mm: 1.5, ink_texture: 0.2 },
    };
    onChangeConfig((prev) => ({ ...prev, stamp_layers: [...prev.stamp_layers, layer] }));
    onSelectLayer(newId);
  };

  const handleInspectCert = async () => {
    setCertMsg(null);
    try {
      const info = await api.inspectCert(config.signature.pfx_path, config.signature.pfx_password);
      setCertMsg({
        ok: true,
        text: `验证通过：${info.common_name || info.organization}（有效期至 ${info.not_after.slice(0, 10)}）`,
      });
    } catch (err: unknown) {
      setCertMsg({ ok: false, text: err instanceof Error ? err.message : '证书校验失败' });
    }
  };

  const sampleOutName = (config.output.naming_template || '{name}_已盖章')
    .replace('{name}', '采购合同')
    .replace('{date}', new Date().toISOString().slice(0, 10).replace(/-/g, ''))
    .replace('{time}', '143000')
    .replace('{index}', '001');

  const progressPct = batchStatus && batchStatus.total > 0
    ? Math.round((batchStatus.completed / batchStatus.total) * 100)
    : 0;

  const firstSuccessOutDir = batchStatus?.items.find((i) => i.output_path)?.output_path;

  return (
    <aside className="w-[320px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-hidden">
      {/* 顶部标签页切换 */}
      <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 shrink-0 text-xs font-medium">
        <button
          onClick={() => setTab('cross')}
          className={`py-2 flex items-center justify-center gap-1 border-b-2 transition-colors ${
            tab === 'cross'
              ? 'border-brand-600 text-brand-600'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Scissors className="w-3.5 h-3.5" /> 骑缝章
        </button>
        <button
          onClick={() => setTab('layers')}
          className={`py-2 flex items-center justify-center gap-1 border-b-2 transition-colors ${
            tab === 'layers'
              ? 'border-brand-600 text-brand-600'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Layers className="w-3.5 h-3.5" /> 普通章({config.stamp_layers.length})
        </button>
        <button
          onClick={() => setTab('output')}
          className={`py-2 flex items-center justify-center gap-1 border-b-2 transition-colors ${
            tab === 'output'
              ? 'border-brand-600 text-brand-600'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Shield className="w-3.5 h-3.5" /> 合成安全
        </button>
      </div>

      {/* 中间配置内容（紧凑一屏排版，窗口模式下无需滚动即可查看全部设置） */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
        {/* === Tab 1: 骑缝章配置 === */}
        {tab === 'cross' && (
          <>
            <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
              <span className="font-semibold text-xs">启用骑缝章</span>
              <input
                type="checkbox"
                checked={config.cross_page.enabled}
                onChange={(e) => updateCross({ enabled: e.target.checked })}
                className="w-4 h-4 accent-brand-600"
              />
            </label>

            {config.cross_page.enabled && (
              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">骑缝印章</label>
                  <select
                    value={config.cross_page.seal_id || ''}
                    onChange={(e) => {
                      const id = e.target.value || null;
                      const found = seals.find((s) => s.id === id);
                      updateCross({
                        seal_id: id,
                        ...(found ? { size_mm: found.default_size_mm } : {}),
                      });
                    }}
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">-- 请选择印章 --</option>
                    {seals.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.default_size_mm}mm)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">骑缝模式</label>
                    <select
                      value={config.cross_page.mode}
                      onChange={(e) => updateCross({ mode: e.target.value as CrossPageConfig['mode'] })}
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="normal">常规骑缝章</option>
                      <option value="odd">单页/奇数页骑缝</option>
                      <option value="even">双页/偶数页骑缝</option>
                      <option value="custom">自定义页码骑缝</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">盖章方位</label>
                    <select
                      value={config.cross_page.edge}
                      onChange={(e) => updateCross({ edge: e.target.value as CrossPageConfig['edge'] })}
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="right">右侧边缘</option>
                      <option value="left">左侧边缘</option>
                      <option value="top">顶部边缘</option>
                      <option value="bottom">底部边缘</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500 whitespace-nowrap">骑缝位置</span>
                  <input
                    type="range"
                    min={5}
                    max={95}
                    value={config.cross_page.position_percent}
                    onChange={(e) => updateCross({ position_percent: Number(e.target.value) })}
                    className="flex-1 accent-brand-600"
                  />
                  <span className="font-mono font-medium w-8 text-right">{config.cross_page.position_percent}%</span>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">尺寸(mm)</label>
                    <input
                      type="number"
                      min={10}
                      max={150}
                      step={1}
                      value={config.cross_page.size_mm}
                      onChange={(e) => updateCross({ size_mm: Number(e.target.value) || 40 })}
                      className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">最大分割</label>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={config.cross_page.max_slices}
                      onChange={(e) => updateCross({ max_slices: Number(e.target.value) || 20 })}
                      className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">旋转(°)</label>
                    <input
                      type="number"
                      value={config.cross_page.rotation}
                      onChange={(e) => updateCross({ rotation: Number(e.target.value) || 0 })}
                      className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">不透明%</label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={config.cross_page.opacity}
                      onChange={(e) => updateCross({ opacity: Number(e.target.value) || 100 })}
                      className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">页码范围（留空为全部，如 2-20, 25-end）</label>
                  <input
                    type="text"
                    value={config.cross_page.page_range}
                    onChange={(e) => updateCross({ page_range: e.target.value })}
                    placeholder="例如：2-20, 25-end"
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>

                <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.cross_page.skip_first_page}
                      onChange={(e) => updateCross({ skip_first_page: e.target.checked })}
                      className="accent-brand-600"
                    />
                    <span>跳过首页(封面)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.cross_page.skip_last_page}
                      onChange={(e) => updateCross({ skip_last_page: e.target.checked })}
                      className="accent-brand-600"
                    />
                    <span>跳过尾页(封底)</span>
                  </label>
                  <label className="col-span-2 flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.cross_page.alternate_duplex}
                      onChange={(e) => updateCross({ alternate_duplex: e.target.checked })}
                      className="accent-brand-600"
                    />
                    <span>双面打印交替边缘（偶数页自动翻转对侧）</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 items-end">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">混合模式</label>
                    <select
                      value={config.cross_page.blend_mode}
                      onChange={(e) => updateCross({ blend_mode: e.target.value as 'multiply' | 'normal' })}
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="multiply">正片叠底（透字推荐）</option>
                      <option value="normal">普通覆盖</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-1.5 pb-1 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={config.cross_page.crop_after_rotate}
                      onChange={(e) => updateCross({ crop_after_rotate: e.target.checked })}
                      className="accent-brand-600"
                    />
                    <span>旋转后切边</span>
                  </label>
                </div>

                {/* 仿真手工盖章效果 */}
                <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <label className="flex items-center justify-between cursor-pointer font-medium">
                    <span className="flex items-center gap-1 text-[11px]">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" /> 手工盖章真实感仿真
                    </span>
                    <input
                      type="checkbox"
                      checked={config.cross_page.realism.enabled}
                      onChange={(e) =>
                        updateCross({ realism: { ...config.cross_page.realism, enabled: e.target.checked } })
                      }
                      className="accent-brand-600"
                    />
                  </label>
                  {config.cross_page.realism.enabled && (
                    <div className="space-y-1 pt-0.5 text-[11px]">
                      <div className="flex justify-between items-center">
                        <span>角度偏移：±{config.cross_page.realism.angle_jitter}°</span>
                        <input
                          type="range"
                          min={0}
                          max={10}
                          step={0.5}
                          value={config.cross_page.realism.angle_jitter}
                          onChange={(e) =>
                            updateCross({
                              realism: { ...config.cross_page.realism, angle_jitter: Number(e.target.value) },
                            })
                          }
                          className="w-28 accent-brand-600"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span>油墨质感：{Math.round(config.cross_page.realism.ink_texture * 100)}%</span>
                        <input
                          type="range"
                          min={0}
                          max={0.6}
                          step={0.05}
                          value={config.cross_page.realism.ink_texture}
                          onChange={(e) =>
                            updateCross({
                              realism: { ...config.cross_page.realism, ink_texture: Number(e.target.value) },
                            })
                          }
                          className="w-28 accent-brand-600"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* === Tab 2: 普通印章多图层 + 辅助文字签注 === */}
        {tab === 'layers' && (
          <>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sm">多印章图层（互不冲突）</span>
              <button
                onClick={addBlankLayer}
                className="text-xs px-2 py-1 rounded bg-brand-600 text-white hover:bg-brand-700 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 新增图层
              </button>
            </div>

            {config.stamp_layers.length === 0 ? (
              <div className="p-4 text-center text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg">
                暂无普通印章图层，可点击上方“新增图层”或从左侧印章库点“+普通章”
              </div>
            ) : (
              <div className="space-y-2.5">
                {config.stamp_layers.map((layer) => {
                  const isSel = layer.id === selectedLayerId;
                  return (
                    <div
                      key={layer.id}
                      onClick={() => onSelectLayer(layer.id)}
                      className={`p-2.5 rounded-lg border space-y-2.5 transition-colors ${
                        isSel
                          ? 'border-brand-500 bg-red-50/30 dark:bg-red-950/20'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={layer.enabled}
                            onChange={(e) => updateLayer(layer.id, { enabled: e.target.checked })}
                            className="accent-brand-600"
                          />
                          <input
                            type="text"
                            value={layer.name}
                            onChange={(e) => updateLayer(layer.id, { name: e.target.value })}
                            className="font-medium bg-transparent border-b border-transparent focus:border-brand-500 focus:outline-none truncate flex-1"
                          />
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeLayer(layer.id);
                          }}
                          className="text-slate-400 hover:text-red-500 p-0.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-0.5">选用印章</label>
                          <select
                            value={layer.seal_id || ''}
                            onChange={(e) => {
                              const id = e.target.value || null;
                              const s = seals.find((x) => x.id === id);
                              updateLayer(layer.id, {
                                seal_id: id,
                                ...(s ? { size_mm: s.default_size_mm } : {}),
                              });
                            }}
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            <option value="">-- 未选择 --</option>
                            {seals.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-0.5">生效页码</label>
                          <select
                            value={layer.page_rule}
                            onChange={(e) => updateLayer(layer.id, { page_rule: e.target.value as StampLayerConfig['page_rule'] })}
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            <option value="last">尾页</option>
                            <option value="first">首页</option>
                            <option value="all">所有页</option>
                            <option value="odd">奇数页</option>
                            <option value="even">偶数页</option>
                            <option value="custom">自定义页码</option>
                          </select>
                        </div>
                      </div>

                      {layer.page_rule === 'custom' && (
                        <input
                          type="text"
                          value={layer.custom_pages}
                          onChange={(e) => updateLayer(layer.id, { custom_pages: e.target.value })}
                          placeholder="如：1, 3-5, end"
                          className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      )}

                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="block text-[10px] text-slate-500">尺寸(mm)</label>
                          <input
                            type="number"
                            value={layer.size_mm}
                            onChange={(e) => updateLayer(layer.id, { size_mm: Number(e.target.value) || 40 })}
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">角度(°)</label>
                          <input
                            type="number"
                            value={layer.rotation}
                            onChange={(e) => updateLayer(layer.id, { rotation: Number(e.target.value) || 0 })}
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">不透明(%)</label>
                          <input
                            type="number"
                            min={10}
                            max={100}
                            value={layer.opacity}
                            onChange={(e) => updateLayer(layer.id, { opacity: Number(e.target.value) || 100 })}
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          坐标：X{' '}
                          {(
                            ((layer.position_mode === 'per_page' && layer.page_overrides?.[String(currentPage)]?.x_ratio) ||
                              layer.x_ratio) * 100
                          ).toFixed(1)}
                          % / Y{' '}
                          {(
                            ((layer.position_mode === 'per_page' && layer.page_overrides?.[String(currentPage)]?.y_ratio) ||
                              layer.y_ratio) * 100
                          ).toFixed(1)}
                          %
                        </span>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={layer.realism.enabled}
                            onChange={(e) =>
                              updateLayer(layer.id, {
                                realism: { ...layer.realism, enabled: e.target.checked },
                              })
                            }
                            className="accent-brand-600"
                          />
                          <span>仿真微偏</span>
                        </label>
                      </div>

                      {/* 定位模式切换：同步所有页 vs 单页独立定位 */}
                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateLayer(layer.id, { position_mode: 'global' });
                            }}
                            className={`py-1 rounded text-[11px] border transition-colors ${
                              layer.position_mode !== 'per_page'
                                ? 'bg-brand-600 text-white border-brand-600 font-medium'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            同步所有页位置
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateLayer(layer.id, { position_mode: 'per_page' });
                            }}
                            className={`py-1 rounded text-[11px] border transition-colors ${
                              layer.position_mode === 'per_page'
                                ? 'bg-brand-600 text-white border-brand-600 font-medium'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            单页独立定位
                          </button>
                        </div>

                        {layer.position_mode === 'per_page' && (
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>
                              当前第 {currentPage + 1} 页
                              {layer.page_overrides?.[String(currentPage)] ? '（已独立微调）' : '（沿用默认）'}
                            </span>
                            <div className="flex items-center gap-2">
                              {layer.page_overrides?.[String(currentPage)] && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const next = { ...(layer.page_overrides || {}) };
                                    delete next[String(currentPage)];
                                    updateLayer(layer.id, { page_overrides: next });
                                  }}
                                  className="text-slate-500 hover:text-red-600 underline"
                                >
                                  重置本页
                                </button>
                              )}
                              {layer.page_overrides?.[String(currentPage)] && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const ov = layer.page_overrides[String(currentPage)];
                                    updateLayer(layer.id, {
                                      x_ratio: ov.x_ratio,
                                      y_ratio: ov.y_ratio,
                                      size_mm: ov.size_mm,
                                      rotation: ov.rotation,
                                      page_overrides: {},
                                    });
                                  }}
                                  className="text-brand-600 hover:underline"
                                >
                                  应用到全部页
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 辅助文字签注 / 水印 (F12) */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <label className="flex items-center justify-between font-semibold cursor-pointer">
                <span>辅助文字签注 / 日期水印</span>
                <input
                  type="checkbox"
                  checked={config.text_annotation.enabled}
                  onChange={(e) => updateTextAnn({ enabled: e.target.checked })}
                  className="accent-brand-600"
                />
              </label>
              {config.text_annotation.enabled && (
                <div className="space-y-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                  <input
                    type="text"
                    value={config.text_annotation.text}
                    onChange={(e) => updateTextAnn({ text: e.target.value })}
                    placeholder="支持 {date} 自动替换今日日期"
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={config.text_annotation.page_rule}
                      onChange={(e) => updateTextAnn({ page_rule: e.target.value as TextAnnotationConfig['page_rule'] })}
                      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="all">所有页</option>
                      <option value="first">首页</option>
                      <option value="last">尾页</option>
                    </select>
                    <input
                      type="number"
                      value={config.text_annotation.font_size_pt}
                      onChange={(e) => updateTextAnn({ font_size_pt: Number(e.target.value) || 11 })}
                      title="字号 (pt)"
                      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="color"
                      value={config.text_annotation.color}
                      onChange={(e) => updateTextAnn({ color: e.target.value })}
                      className="w-full h-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                    />
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* === Tab 3: 三级防篡改合成 + 输出命名 + 数字签名 + PDF 加密 === */}
        {tab === 'output' && (
          <div className="space-y-2">
            {/* 三级合成模式 */}
            <div className="space-y-1">
              <div className="font-semibold flex items-center gap-1 text-[11px]">
                <Sliders className="w-3.5 h-3.5 text-brand-600" /> 合成与防篡改策略
              </div>
              <select
                value={config.output.merge_mode}
                onChange={(e) => updateOutput({ merge_mode: e.target.value as OutputConfig['merge_mode'] })}
                className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="overlay">矢量叠加（体积最小、文字可复制）</option>
                <option value="flatten_stamped">仅盖章页防篡改合并（推荐平衡）</option>
                <option value="flatten_all">全页防篡改合并（整本转图防抠章）</option>
              </select>

              {config.output.merge_mode !== 'overlay' && (
                <div className="grid grid-cols-2 gap-2 p-1.5 rounded bg-slate-50 dark:bg-slate-800/60">
                  <div>
                    <label className="block text-[10px] text-slate-500">渲染 DPI</label>
                    <select
                      value={config.output.flatten_dpi}
                      onChange={(e) => updateOutput({ flatten_dpi: Number(e.target.value) })}
                      className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value={150}>150 DPI（轻巧）</option>
                      <option value={200}>200 DPI（标准高清）</option>
                      <option value={300}>300 DPI（印刷级）</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">压缩质量 ({config.output.flatten_quality}%)</label>
                    <input
                      type="range"
                      min={50}
                      max={98}
                      value={config.output.flatten_quality}
                      onChange={(e) => updateOutput({ flatten_quality: Number(e.target.value) })}
                      className="w-full accent-brand-600 mt-1"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 输出目录与命名模板 */}
            <div className="space-y-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[11px]">输出路径与命名模板</span>
                <label className="flex items-center gap-1 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.output.save_in_source_dir}
                    onChange={(e) => updateOutput({ save_in_source_dir: e.target.checked })}
                    className="accent-brand-600"
                  />
                  <span>保存至源目录</span>
                </label>
              </div>
              {!config.output.save_in_source_dir && (
                <input
                  type="text"
                  value={config.output.output_dir}
                  onChange={(e) => updateOutput({ output_dir: e.target.value })}
                  placeholder="请输入自定义输出文件夹路径"
                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              )}
              <div>
                <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                  <span>命名模板（{'{name} {date} {time} {index}'}）</span>
                  <span className="text-slate-400 truncate max-w-[110px]" title={`${sampleOutName}.pdf`}>{sampleOutName}.pdf</span>
                </div>
                <input
                  type="text"
                  value={config.output.naming_template}
                  onChange={(e) => updateOutput({ naming_template: e.target.value })}
                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">图片源文件导出格式</label>
                <select
                  value={config.output.image_output_format || 'pdf'}
                  onChange={(e) =>
                    updateOutput({ image_output_format: e.target.value as OutputConfig['image_output_format'] })
                  }
                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="pdf">统一导出为 PDF 文件（推荐）</option>
                  <option value="keep_image">单张图片保留为 PNG 图片输出</option>
                </select>
              </div>
            </div>

            {/* 数字签名配置 */}
            <div className="space-y-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-800">
              <div className="font-semibold text-[11px]">标准数字签名 (PKCS#7 / PAdES)</div>
              <select
                value={config.signature.mode}
                onChange={(e) => updateSig({ mode: e.target.value as SignatureConfig['mode'] })}
                className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="none">不使用数字签名</option>
                <option value="self_signed">自生成本地 X.509 证书签名</option>
                <option value="custom_pfx">导入自定义 .pfx/.p12 证书签名</option>
              </select>

              {config.signature.mode === 'self_signed' && (
                <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded bg-slate-50 dark:bg-slate-800/60">
                  <input
                    type="text"
                    value={config.signature.signer_name}
                    onChange={(e) => updateSig({ signer_name: e.target.value })}
                    placeholder="签名人姓名 (CN)"
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="text"
                    value={config.signature.organization}
                    onChange={(e) => updateSig({ organization: e.target.value })}
                    placeholder="签署单位 (O)"
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              )}

              {config.signature.mode === 'custom_pfx' && (
                <div className="space-y-1.5 p-1.5 rounded bg-slate-50 dark:bg-slate-800/60">
                  <input
                    type="text"
                    value={config.signature.pfx_path}
                    onChange={(e) => updateSig({ pfx_path: e.target.value })}
                    placeholder="本地 .pfx / .p12 证书绝对路径"
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="flex gap-1.5">
                    <input
                      type="password"
                      value={config.signature.pfx_password}
                      onChange={(e) => updateSig({ pfx_password: e.target.value })}
                      placeholder="证书密码"
                      className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <button
                      onClick={handleInspectCert}
                      className="px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-xs"
                    >
                      校验
                    </button>
                  </div>
                  {certMsg && (
                    <div
                      className={`text-[11px] flex items-center gap-1 ${
                        certMsg.ok ? 'text-emerald-600' : 'text-red-500'
                      }`}
                    >
                      {certMsg.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                      <span>{certMsg.text}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* PDF AES-256 密码加密 */}
            <div className="space-y-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-800">
              <label className="flex items-center justify-between font-semibold text-[11px] cursor-pointer">
                <span>PDF 密码与权限加密 (AES-256)</span>
                <input
                  type="checkbox"
                  checked={config.encryption.enabled}
                  onChange={(e) => updateEnc({ enabled: e.target.checked })}
                  className="accent-brand-600"
                />
              </label>
              {config.encryption.enabled && (
                <div className="space-y-1.5 p-2 rounded bg-slate-50 dark:bg-slate-800/60">
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="password"
                      value={config.encryption.user_password}
                      onChange={(e) => updateEnc({ user_password: e.target.value })}
                      placeholder="打开密码"
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="password"
                      value={config.encryption.owner_password}
                      onChange={(e) => updateEnc({ owner_password: e.target.value })}
                      placeholder="权限密码"
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={config.encryption.allow_print}
                        onChange={(e) => updateEnc({ allow_print: e.target.checked })}
                        className="accent-brand-600"
                      />
                      允许打印
                    </label>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={config.encryption.allow_copy}
                        onChange={(e) => updateEnc({ allow_copy: e.target.checked })}
                        className="accent-brand-600"
                      />
                      允许复制
                    </label>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={config.encryption.allow_modify}
                        onChange={(e) => updateEnc({ allow_modify: e.target.checked })}
                        className="accent-brand-600"
                      />
                      允许修改
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 底部统一流转操作区（含处理完自动发送到下一模块） */}
      <RelayActionBar
        currentModule="seal"
        actionLabel={`开始批量盖章${fileCount > 0 ? ` (${fileCount} 个文件)` : ''}`}
        disabled={fileCount === 0}
        task={batchStatus}
        autoRelayTarget={autoRelayTarget}
        onChangeAutoRelay={onChangeAutoRelay}
        onStart={onStartBatch}
        onCancel={onCancelBatch}
        onRelayFiles={onRelayFiles}
      />
    </aside>
  );
};
