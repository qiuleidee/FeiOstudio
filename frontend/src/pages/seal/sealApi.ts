import { API_BASE, apiFetch, coreApi } from '../../api/client';
import type {
  CrossPageConfig,
  CrossPageVerifyResponse,
  ExtractMode,
  PdfFileEntry,
  PresetTemplate,
  SealAsset,
  SealCategory,
  SimpleSealRequest,
  StampJobConfig,
} from './sealTypes';
import type { GlobalTaskRecord } from '../../types/common';

export const api = {
  scanDir: (dir_path: string, recursive = false) =>
    apiFetch<{ count: number; files: string[] }>('/api/seal/scan-dir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir_path, recursive }),
    }),

  pdfInfo: (path: string, open_password = '') =>
    apiFetch<Omit<PdfFileEntry, 'open_password'>>('/api/seal/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, open_password }),
    }),

  pdfRenderUrl: (path: string, page: number, dpi = 120, password = '') => {
    const params = new URLSearchParams({ path, page: String(page), dpi: String(dpi), password });
    return `${API_BASE}/api/seal/render?${params.toString()}`;
  },

  listSeals: () => apiFetch<SealAsset[]>('/api/seal/seals'),

  sealImageUrl: (sealId: string) => `${API_BASE}/api/seal/seals/${sealId}/image`,

  extractPreviewBlob: async (file: File, mode: ExtractMode, threshold: number, autoCrop: boolean): Promise<string> => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', mode);
    fd.append('threshold', String(threshold));
    fd.append('auto_crop', String(autoCrop));
    const res = await fetch(`${API_BASE}/api/seal/seals/extract-preview`, { method: 'POST', body: fd });
    if (!res.ok) throw new Error('抠图预览失败');
    return URL.createObjectURL(await res.blob());
  },

  importSeal: async (
    file: File,
    name: string,
    category: SealCategory,
    defaultSizeMm: number,
    mode: ExtractMode,
    threshold: number,
    autoCrop: boolean,
  ): Promise<SealAsset> => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('name', name);
    fd.append('category', category);
    fd.append('default_size_mm', String(defaultSizeMm));
    fd.append('mode', mode);
    fd.append('threshold', String(threshold));
    fd.append('auto_crop', String(autoCrop));
    return apiFetch<SealAsset>('/api/seal/seals/import', { method: 'POST', body: fd });
  },

  deleteSeal: (sealId: string) => apiFetch<{ ok: boolean }>(`/api/seal/seals/${sealId}`, { method: 'DELETE' }),

  generateSimpleSeal: (req: SimpleSealRequest) =>
    apiFetch<{ preview_base64: string; width_px: number; height_px: number; asset: SealAsset | null }>('/api/seal/seals/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }),

  verifyCrossPage: (total_pages: number, config: CrossPageConfig) =>
    apiFetch<CrossPageVerifyResponse>('/api/seal/cross-page/verify-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ total_pages, config }),
    }),

  inspectCert: (pfx_path: string, password: string) =>
    apiFetch<{ common_name: string; organization: string; not_after: string }>('/api/seal/cert/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pfx_path, password }),
    }),

  startBatch: (files: { path: string; open_password: string }[], config: StampJobConfig, max_workers = 4) =>
    apiFetch<GlobalTaskRecord>('/api/seal/batch-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files, config, max_workers }),
    }),

  getBatchStatus: (taskId: string) => coreApi.getTask(taskId),
  cancelBatch: (taskId: string) => coreApi.cancelTask(taskId),

  listPresets: () => apiFetch<PresetTemplate[]>('/api/presets?module=seal'),
  savePreset: (name: string, description: string, config: StampJobConfig) =>
    apiFetch<PresetTemplate>('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: 'seal', name, description, config }),
    }),

  listLogs: (limit = 50) => apiFetch<never[]>(`/api/logs?limit=${limit}`),
  clearLogs: () => apiFetch<{ ok: boolean }>('/api/logs', { method: 'DELETE' }),
  openFolder: (path: string) => coreApi.openFolder(path),
  verifyLockPassword: (password: string) => coreApi.verifyLock(password),
  setLockConfig: (payload: { enabled: boolean; new_password?: string; current_password?: string; auto_lock_minutes?: number }) =>
    coreApi.setLockConfig(payload),
};
