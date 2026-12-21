import type { AppLockStatus, GlobalTaskRecord, UpdateCheckResult } from '../types/common';

export const API_BASE = 'http://127.0.0.1:19800';

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // 忽略
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function apiFetchBlobUrl(path: string, init?: RequestInit): Promise<string> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    let msg = `渲染失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {}
    throw new Error(msg);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export const coreApi = {
  health: () =>
    apiFetch<{
      status: string;
      app: string;
      version: string;
      author: string;
      data_dir: string;
      ffmpeg: { available: boolean; ffmpeg_path: string };
      active_tasks: number;
      active_progress?: number;
    }>('/api/health'),

  listTasks: (limit = 30, module?: string) =>
    apiFetch<{ active_count: number; tasks: GlobalTaskRecord[] }>(
      `/api/tasks?limit=${limit}${module ? `&module=${encodeURIComponent(module)}` : ''}`,
    ),

  getTask: (taskId: string) => apiFetch<GlobalTaskRecord>(`/api/tasks/${taskId}`),

  cancelTask: (taskId: string) =>
    apiFetch<GlobalTaskRecord>(`/api/tasks/${taskId}/cancel`, { method: 'POST' }),

  pauseTask: (taskId: string) =>
    apiFetch<GlobalTaskRecord>(`/api/tasks/${taskId}/pause`, { method: 'POST' }),

  resumeTask: (taskId: string) =>
    apiFetch<GlobalTaskRecord>(`/api/tasks/${taskId}/resume`, { method: 'POST' }),

  retryFailedTask: (taskId: string) =>
    apiFetch<GlobalTaskRecord>(`/api/tasks/${taskId}/retry-failed`, { method: 'POST' }),

  getLockStatus: () => apiFetch<AppLockStatus>('/api/security/lock-status'),

  verifyLock: (password: string) =>
    apiFetch<{ ok: boolean; message: string }>('/api/security/lock-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }),

  setLockConfig: (payload: {
    enabled: boolean;
    new_password?: string;
    current_password?: string;
    auto_lock_minutes?: number;
  }) =>
    apiFetch<AppLockStatus>('/api/security/lock-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  systemStats: () =>
    apiFetch<{
      data_dir: string;
      cache_bytes: number;
      total_bytes: number;
      seal_count: number;
      preset_count: number;
      preferences: { default_module: string; theme: string };
      ffmpeg: { available: boolean };
    }>('/api/system/stats'),

  savePrefs: (patch: { default_module?: string; theme?: string; update_server_url?: string }) =>
    apiFetch<{ default_module: string; theme: string; update_server_url: string }>('/api/system/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  clearCache: () => apiFetch<{ ok: boolean; freed_bytes: number }>('/api/system/clear-cache', { method: 'POST' }),

  backupExportUrl: () => `${API_BASE}/api/system/backup/export`,

  exportDiagnostics: () =>
    apiFetch<{ ok: boolean; path: string; size_bytes: number }>('/api/system/diagnostics/export', { method: 'POST' }),

  clientLog: (level: 'error' | 'warning' | 'info', message: string, context?: Record<string, unknown>) =>
    fetch(`${API_BASE}/api/system/client-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level, message, context }),
    }).catch(() => undefined),

  importBackup: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch<{ restored_files: number; seal_count: number }>('/api/system/backup/import', {
      method: 'POST',
      body: fd,
    });
  },

  openFolder: (path: string) =>
    apiFetch<{ ok: boolean }>('/api/system/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }),

  checkUpdate: (serverUrl?: string) =>
    apiFetch<UpdateCheckResult>(
      serverUrl && serverUrl.trim()
        ? `/api/update/check?server_url=${encodeURIComponent(serverUrl.trim())}`
        : '/api/update/check',
    ),

  downloadUpdate: (url: string, sha256: string) =>
    apiFetch<{ ok: boolean; saved_path: string }>('/api/update/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, sha256 }),
    }),

  applyUpdate: (url: string, sha256: string) =>
    apiFetch<{ ok: boolean; auto_restarted: boolean; message: string; saved_path: string }>('/api/update/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, sha256 }),
    }),

  startUpdate: (url: string, sha256: string) =>
    apiFetch<{
      phase: string;
      downloaded_bytes: number;
      total_bytes: number;
      percent: number;
      speed_mb_s: number;
      message: string;
      saved_path: string;
      error: string;
    }>('/api/update/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, sha256 }),
    }),

  getUpdateStatus: () =>
    apiFetch<{
      phase: string;
      downloaded_bytes: number;
      total_bytes: number;
      percent: number;
      speed_mb_s: number;
      message: string;
      saved_path: string;
      error: string;
    }>('/api/update/status'),
};

export async function pickNativeFiles(
  extensions?: string[],
  directory = false,
  title = '选择文件',
): Promise<string[] | null> {
  try {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const res = await open({
        directory,
        multiple: !directory,
        filters: directory || !extensions ? undefined : [{ name: '支持的文件', extensions }],
        title,
      });
      if (!res) return null;
      return Array.isArray(res) ? res : [res];
    }
  } catch {
    // 浏览器模式降级
  }
  return null;
}
