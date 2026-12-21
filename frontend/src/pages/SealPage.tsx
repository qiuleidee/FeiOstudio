import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, Save, Sparkles } from 'lucide-react';
import type { GlobalTaskRecord, ModuleId, RelayPayload } from '../types/common';
import { api } from './seal/sealApi';
import { CenterCanvas } from './seal/SealCenterCanvas';
import { LeftPanel } from './seal/SealLeftPanel';
import { CrossPageVerifyModal, SealExtractorModal, SimpleSealModal } from './seal/SealModals';
import { RightPanel } from './seal/SealRightPanel';
import {
  DEFAULT_JOB_CONFIG,
  isSupportedDocumentPath,
  type PdfFileEntry,
  type PresetTemplate,
  type SealAsset,
  type StampJobConfig,
  type StampLayerConfig,
} from './seal/sealTypes';

export const SealPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({ incomingRelay, onRelayFiles }) => {
  const [files, setFiles] = useState<PdfFileEntry[]>([]);
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const [seals, setSeals] = useState<SealAsset[]>([]);
  const [presets, setPresets] = useState<PresetTemplate[]>([]);
  const [activePresetId, setActivePresetId] = useState('');
  const [config, setConfig] = useState<StampJobConfig>(() => structuredClone(DEFAULT_JOB_CONFIG));
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>('layer-default-tail');

  const [extractFile, setExtractFile] = useState<File | null>(null);
  const [showSimpleSeal, setShowSimpleSeal] = useState(false);
  const [showCrossVerify, setShowCrossVerify] = useState(false);

  const [autoRelay, setAutoRelay] = useState<ModuleId | ''>('');
  const [batchStatus, setBatchStatus] = useState<GlobalTaskRecord | null>(null);
  const pollRef = useRef<number | null>(null);

  const refreshData = useCallback(async () => {
    try {
      const [sealList, presetList] = await Promise.all([api.listSeals(), api.listPresets()]);
      setSeals(sealList);
      setPresets(presetList);
      if (sealList.length > 0) {
        setConfig((prev) => ({
          ...prev,
          cross_page: { ...prev.cross_page, seal_id: prev.cross_page.seal_id || sealList[0].id },
          stamp_layers: prev.stamp_layers.map((l) => (l.seal_id ? l : { ...l, seal_id: sealList[0].id })),
        }));
      }
    } catch {}
  }, []);

  useEffect(() => {
    refreshData();
    const retry = window.setTimeout(refreshData, 2000);
    return () => window.clearTimeout(retry);
  }, [refreshData]);

  const handleAddFilePaths = useCallback(async (paths: string[]) => {
    const valid = paths.filter((p) => isSupportedDocumentPath(p));
    if (valid.length === 0) return;
    const loaded: PdfFileEntry[] = [];
    const errs: string[] = [];
    for (const p of valid) {
      try {
        const info = await api.pdfInfo(p, '');
        loaded.push({ ...info, open_password: '', status: 'idle' });
      } catch (e) {
        errs.push(`${p}: ${e instanceof Error ? e.message : '读取失败'}`);
      }
    }
    if (loaded.length > 0) {
      setFiles((prev) => {
        const set = new Set(prev.map((x) => x.path));
        return [...prev, ...loaded.filter((x) => !set.has(x.path))];
      });
    }
    if (errs.length > 0) alert(`部分文件导入失败：\n${errs.slice(0, 3).join('\n')}`);
  }, []);

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'seal' && incomingRelay.files.length > 0) {
      handleAddFilePaths(incomingRelay.files);
    }
  }, [incomingRelay, handleAddFilePaths]);

  const handleScanDirectory = useCallback(
    async (dirPath: string) => {
      try {
        const res = await api.scanDir(dirPath, false);
        if (res.files.length === 0) {
          alert('该目录下未找到受支持的文档或图片');
          return;
        }
        await handleAddFilePaths(res.files);
      } catch (e) {
        alert(e instanceof Error ? e.message : '扫描目录失败');
      }
    },
    [handleAddFilePaths],
  );

  const handleUnlockFile = async (idx: number, password: string) => {
    const target = files[idx];
    if (!target) return;
    const info = await api.pdfInfo(target.path, password);
    if (!info.unlocked) {
      alert('密码不正确，请重试');
      return;
    }
    setFiles((prev) => prev.map((f, i) => (i === idx ? { ...info, open_password: password, status: 'idle' } : f)));
  };

  const handleSelectPreset = (pid: string) => {
    setActivePresetId(pid);
    const found = presets.find((p) => p.id === pid);
    if (!found) return;
    const defId = seals[0]?.id || null;
    const cloned = structuredClone(found.config);
    if (!cloned.cross_page.seal_id) cloned.cross_page.seal_id = defId;
    cloned.stamp_layers = cloned.stamp_layers.map((l) => ({ ...l, seal_id: l.seal_id || defId }));
    setConfig(cloned);
    setSelectedLayerId(cloned.stamp_layers[0]?.id || null);
  };

  const handleSavePreset = async () => {
    const name = window.prompt('请输入场景预设方案名称：', '我的商务合同方案');
    if (!name?.trim()) return;
    const saved = await api.savePreset(name.trim(), '用户自定义保存', config);
    const list = await api.listPresets();
    setPresets(list);
    setActivePresetId(saved.id);
  };

  const startPolling = (taskId: string) => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      try {
        const st = await api.getBatchStatus(taskId);
        setBatchStatus(st);
        const map = new Map(st.items.map((it) => [it.source_path, it]));
        setFiles((prev) =>
          prev.map((f) => {
            const r = map.get(f.path);
            return r ? { ...f, status: r.status, message: r.message, output_path: r.output_path } : f;
          }),
        );
        if (st.status !== 'running' && st.status !== 'paused') {
          if (pollRef.current) window.clearInterval(pollRef.current);
          if (autoRelay && st.output_files.length > 0) {
            onRelayFiles(autoRelay, st.output_files);
          }
        }
      } catch {
        if (pollRef.current) window.clearInterval(pollRef.current);
      }
    }, 350);
  };

  const handleStartBatch = async () => {
    if (files.length === 0) return;
    try {
      const st = await api.startBatch(
        files.map((f) => ({ path: f.path, open_password: f.open_password })),
        config,
        4,
      );
      setBatchStatus(st);
      startPolling(st.task_id);
    } catch (e) {
      alert(e instanceof Error ? e.message : '启动盖章失败');
    }
  };

  const currentFile = files[selectedFileIndex] || null;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* 模块专属快捷预设条 */}
      <div className="h-9 px-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2">
          <Bookmark className="w-3.5 h-3.5 text-slate-400" />
          <select
            value={activePresetId}
            onChange={(e) => handleSelectPreset(e.target.value)}
            className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 max-w-[260px]"
          >
            <option value="">-- 选择签章场景预设方案 --</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            onClick={handleSavePreset}
            className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Save className="w-3 h-3" /> 存为预设
          </button>
        </div>
        <button
          onClick={() => setShowSimpleSeal(true)}
          className="px-2.5 py-0.5 rounded bg-red-50 dark:bg-red-950/40 text-brand-700 dark:text-red-300 border border-brand-500/30 hover:bg-red-100 flex items-center gap-1"
        >
          <Sparkles className="w-3.5 h-3.5" /> 简易制章器
        </button>
      </div>

      {/* 三栏完整主体 */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <LeftPanel
          files={files}
          selectedFileIndex={selectedFileIndex}
          onSelectFile={(idx) => {
            setSelectedFileIndex(idx);
            setCurrentPage(0);
          }}
          onAddFilePaths={handleAddFilePaths}
          onScanDirectory={handleScanDirectory}
          onRemoveFile={(idx) => {
            setFiles((p) => p.filter((_, i) => i !== idx));
            if (selectedFileIndex >= idx && selectedFileIndex > 0) setSelectedFileIndex(selectedFileIndex - 1);
          }}
          onClearFiles={() => {
            setFiles([]);
            setSelectedFileIndex(0);
            setCurrentPage(0);
          }}
          onUnlockFile={handleUnlockFile}
          seals={seals}
          activeCrossSealId={config.cross_page.seal_id}
          onOpenExtractor={(f) => setExtractFile(f)}
          onOpenGenerator={() => setShowSimpleSeal(true)}
          onSetCrossSeal={(seal) =>
            setConfig((prev) => ({
              ...prev,
              cross_page: { ...prev.cross_page, enabled: true, seal_id: seal.id, size_mm: seal.default_size_mm },
            }))
          }
          onAddStampLayer={(seal) => {
            const nid = `layer-${Date.now().toString(36)}`;
            const layer: StampLayerConfig = {
              id: nid,
              name: seal.name,
              enabled: true,
              seal_id: seal.id,
              page_rule: 'last',
              custom_pages: '',
              position_mode: 'global',
              page_overrides: {},
              x_ratio: 0.72,
              y_ratio: 0.82,
              size_mm: seal.default_size_mm,
              rotation: 0,
              crop_after_rotate: false,
              opacity: 100,
              blend_mode: 'multiply',
              realism: { enabled: false, angle_jitter: 2.5, position_jitter_mm: 1.5, ink_texture: 0.2 },
            };
            setConfig((prev) => ({ ...prev, stamp_layers: [...prev.stamp_layers, layer] }));
            setSelectedLayerId(nid);
          }}
          onDeleteSeal={async (id) => {
            await api.deleteSeal(id);
            setSeals((p) => p.filter((s) => s.id !== id));
          }}
          onRefreshSeals={refreshData}
        />

        <CenterCanvas
          file={currentFile}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          seals={seals}
          crossPage={config.cross_page}
          layers={config.stamp_layers}
          selectedLayerId={selectedLayerId}
          onSelectLayer={setSelectedLayerId}
          onUpdateLayer={(id, patch) =>
            setConfig((prev) => ({
              ...prev,
              stamp_layers: prev.stamp_layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
            }))
          }
          textAnnotation={config.text_annotation}
          onOpenCrossVerify={() => setShowCrossVerify(true)}
        />

        <RightPanel
          config={config}
          onChangeConfig={setConfig}
          seals={seals}
          currentPage={currentPage}
          selectedLayerId={selectedLayerId}
          onSelectLayer={setSelectedLayerId}
          fileCount={files.length}
          batchStatus={batchStatus}
          isRunning={batchStatus?.status === 'running' || batchStatus?.status === 'paused'}
          autoRelayTarget={autoRelay}
          onChangeAutoRelay={setAutoRelay}
          onRelayFiles={onRelayFiles}
          onStartBatch={handleStartBatch}
          onCancelBatch={async () => {
            if (batchStatus) setBatchStatus(await api.cancelBatch(batchStatus.task_id));
          }}
          onRetryBatch={handleStartBatch}
        />
      </div>

      {/* 完整专业弹窗（智能抠图对比编辑器 / 4样式简易制章器 / 骑缝防伪验证） */}
      {extractFile && (
        <SealExtractorModal
          file={extractFile}
          onClose={() => setExtractFile(null)}
          onImported={(asset) => setSeals((p) => [asset, ...p])}
        />
      )}
      {showSimpleSeal && (
        <SimpleSealModal
          onClose={() => setShowSimpleSeal(false)}
          onSaved={(asset) => setSeals((p) => [asset, ...p])}
        />
      )}
      {showCrossVerify && currentFile && (
        <CrossPageVerifyModal
          totalPages={currentFile.page_count}
          config={config.cross_page}
          onClose={() => setShowCrossVerify(false)}
        />
      )}
    </div>
  );
};
