import React, { useEffect, useState } from 'react';
import { X, FolderOpen, Trash2, Sparkles, Loader2, Lock, ShieldCheck, KeyRound } from 'lucide-react';
import { api } from './sealApi';
import { APP_AUTHOR } from '../../types/common';
import {
  APP_VERSION,
  type AppLockStatus,
  type AuditLogItem,
  CrossPageConfig,
  CrossPageVerifyResponse,
  ExtractMode,
  SealAsset,
  SealCategory,
  SimpleSealRequest,
} from './sealTypes';

/* ==========================================
   1. 智能印章抠图编辑器弹窗 (F05)
   ========================================== */
export const SealExtractorModal: React.FC<{
  file: File;
  onClose: () => void;
  onImported: (asset: SealAsset) => void;
}> = ({ file, onClose, onImported }) => {
  const [name, setName] = useState(file.name.replace(/\.[^.]+$/, ''));
  const [category, setCategory] = useState<SealCategory>('official');
  const [sizeMm, setSizeMm] = useState(40);
  const [mode, setMode] = useState<ExtractMode>('smart_red');
  const [threshold, setThreshold] = useState(50);
  const [autoCrop, setAutoCrop] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [origUrl] = useState(() => URL.createObjectURL(file));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const url = await api.extractPreviewBlob(file, mode, threshold, autoCrop);
        if (active) {
          setPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
        }
      } catch {
        // 忽略预览临时异常
      } finally {
        if (active) setLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [file, mode, threshold, autoCrop]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const asset = await api.importSeal(file, name, category, sizeMm, mode, threshold, autoCrop);
      onImported(asset);
      onClose();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : '导入印章失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm">智能印章抠图与入库</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-slate-500 mb-1.5">原图</div>
              <div className="h-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center p-2">
                <img src={origUrl} alt="原图" className="max-h-full max-w-full object-contain" />
              </div>
            </div>
            <div>
              <div className="text-slate-500 mb-1.5 flex items-center justify-between">
                <span>透明抠图实时效果</span>
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600" />}
              </div>
              <div className="h-48 rounded-lg border border-slate-200 dark:border-slate-700 checkerboard-bg flex items-center justify-center p-2">
                {previewUrl && (
                  <img src={previewUrl} alt="抠图结果" className="max-h-full max-w-full object-contain" />
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-500 mb-1">抠图模式</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as ExtractMode)}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="smart_red">智能红章提取（推荐）</option>
                <option value="smart_blue">智能蓝章提取</option>
                <option value="smart_black">智能黑章提取</option>
                <option value="white_to_transparent">平滑去白底</option>
                <option value="none">不抠图（已是透明 PNG）</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">去底灵敏度 ({threshold})</label>
              <input
                type="range"
                min={5}
                max={95}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="w-full accent-brand-600 mt-1.5"
              />
            </div>
            <div className="flex items-end pb-1.5">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCrop}
                  onChange={(e) => setAutoCrop(e.target.checked)}
                  className="accent-brand-600"
                />
                <span>自动裁切四周留白</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-slate-500 mb-1">印章名称</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">分类标签</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SealCategory)}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="official">公章</option>
                <option value="contract">合同章</option>
                <option value="finance">财务章</option>
                <option value="personal">法人私章</option>
                <option value="date">日期章</option>
                <option value="other">其他</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">默认物理直径 (mm)</label>
              <input
                type="number"
                value={sizeMm}
                onChange={(e) => setSizeMm(Number(e.target.value) || 40)}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs border border-slate-300 dark:border-slate-700"
          >
            取消
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-1.5 rounded text-xs bg-brand-600 hover:bg-brand-700 text-white font-medium"
          >
            {saving ? '保存中...' : '确认保存到印章库'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   2. 内置简易印章生成器弹窗 (F12)
   ========================================== */
export const SimpleSealModal: React.FC<{
  onClose: () => void;
  onSaved: (asset: SealAsset) => void;
}> = ({ onClose, onSaved }) => {
  const [req, setReq] = useState<SimpleSealRequest>({
    style: 'round',
    top_text: '星辰科技测试有限公司',
    center_text: '合同专用章',
    sub_text: '',
    color: '#D92121',
    size_px: 480,
    save_to_library: false,
    default_size_mm: 40,
  });
  const [preview, setPreview] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await api.generateSimpleSeal({ ...req, save_to_library: false });
        setPreview(res.preview_base64);
      } catch {
        // 忽略临时异常
      }
    }, 200);
    return () => clearTimeout(t);
  }, [req]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.generateSimpleSeal({
        ...req,
        save_to_library: true,
        asset_name: req.center_text || req.top_text || '简易印章',
      });
      if (res.asset) onSaved(res.asset);
      onClose();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : '生成保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-brand-600" /> 内置简易印章生成器
          </h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-2 gap-4 text-xs">
          <div className="checkerboard-bg rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center p-4 min-h-[220px]">
            {preview ? (
              <img src={preview} alt="印章预览" className="max-h-48 max-w-full object-contain" />
            ) : (
              <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
            )}
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-slate-500 mb-1">印章样式</label>
              <select
                value={req.style}
                onChange={(e) => setReq({ ...req, style: e.target.value as SimpleSealRequest['style'] })}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="round">标准圆形章</option>
                <option value="square">方形私章</option>
                <option value="oval">椭圆业务章</option>
                <option value="date">日期审阅章</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">主文字（弧形/姓名/标题）</label>
              <input
                type="text"
                value={req.top_text}
                onChange={(e) => setReq({ ...req, top_text: e.target.value })}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">副文字（如：合同专用章）</label>
              <input
                type="text"
                value={req.center_text}
                onChange={(e) => setReq({ ...req, center_text: e.target.value })}
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">编号 / 日期</label>
              <input
                type="text"
                value={req.sub_text}
                onChange={(e) => setReq({ ...req, sub_text: e.target.value })}
                placeholder="如：2026.12.16"
                className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-500 mb-1">印泥颜色</label>
                <input
                  type="color"
                  value={req.color}
                  onChange={(e) => setReq({ ...req, color: e.target.value })}
                  className="w-full h-8 rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">默认尺寸(mm)</label>
                <input
                  type="number"
                  value={req.default_size_mm}
                  onChange={(e) => setReq({ ...req, default_size_mm: Number(e.target.value) || 40 })}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-700 dark:text-amber-300 border-t border-amber-200/60 dark:border-amber-900/50">
          合规提示：本功能仅用于内部审阅章、日期章、个人签章及排版测试，请勿伪造他人或未经授权的单位公章。
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded text-xs border border-slate-300 dark:border-slate-700">
            取消
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-1.5 rounded text-xs bg-brand-600 hover:bg-brand-700 text-white font-medium"
          >
            {saving ? '保存中...' : '生成并存入印章库'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   3. 骑缝拼接防伪验证弹窗 (F02)
   ========================================== */
export const CrossPageVerifyModal: React.FC<{
  totalPages: number;
  config: CrossPageConfig;
  onClose: () => void;
}> = ({ totalPages, config, onClose }) => {
  const [data, setData] = useState<CrossPageVerifyResponse | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    api
      .verifyCrossPage(totalPages, config)
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : '加载失败'));
  }, [totalPages, config]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-3xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm">骑缝章切片与拼合防伪验证预览</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
          {err ? (
            <div className="text-red-500 py-8 text-center">{err}</div>
          ) : !data ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
            </div>
          ) : !data.valid ? (
            <div className="text-amber-600 py-8 text-center">{data.message}</div>
          ) : (
            <>
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300">
                {data.message}
              </div>
              <div>
                <div className="font-medium mb-1.5">1. 分页切片展开视图（每页边缘实际落位切片）</div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 overflow-x-auto flex justify-center">
                  <img src={data.exploded_base64} alt="分页切片" className="max-h-56 object-contain" />
                </div>
              </div>
              <div>
                <div className="font-medium mb-1.5">2. 物理拼合还原验证（将所有页边对齐拼合后的防伪完整度）</div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 checkerboard-bg flex justify-center">
                  <img src={data.stitched_base64} alt="拼合还原" className="max-h-48 object-contain" />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   4. 本地操作审计日志弹窗 (F13)
   ========================================== */
export const AuditLogsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);

  const load = () => api.listLogs(50).then(setLogs).catch(() => {});

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm">本地盖章操作审计日志</h3>
          <div className="flex items-center gap-2">
            {logs.length > 0 && (
              <button
                onClick={async () => {
                  await api.clearLogs();
                  load();
                }}
                className="text-xs text-slate-400 hover:text-red-500 flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> 清空
              </button>
            )}
            <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 max-h-[65vh] overflow-y-auto space-y-2 text-xs">
          {logs.length === 0 ? (
            <div className="py-10 text-center text-slate-400">暂无历史操作记录</div>
          ) : (
            logs.map((item) => (
              <div
                key={item.id}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
              >
                <div className="space-y-0.5">
                  <div className="font-medium">
                    {item.timestamp} · 共 {item.total} 个文件（成功 {item.success_count}，失败 {item.failed_count}）
                  </div>
                  <div className="text-[11px] text-slate-400">
                    合成模式：{item.merge_mode} | 骑缝章：{item.cross_page_enabled ? '开启' : '关闭'} | 普通章图层：{item.layer_count}
                  </div>
                </div>
                {item.output_dir && (
                  <button
                    onClick={() => api.openFolder(item.output_dir)}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> 打开目录
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   5. 应用访问锁定密码设置弹窗 (v2.1)
   ========================================== */
export const AppLockSettingsModal: React.FC<{
  status: AppLockStatus;
  onClose: () => void;
  onUpdated: (next: AppLockStatus) => void;
}> = ({ status, onClose, onUpdated }) => {
  const [enabled, setEnabled] = useState(status.enabled);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [autoMin, setAutoMin] = useState(status.auto_lock_minutes || 0);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setErr('');
    if (enabled && (!status.enabled || newPwd)) {
      if (newPwd.length < 4) {
        setErr('锁定密码至少需要 4 位字符');
        return;
      }
      if (newPwd !== confirmPwd) {
        setErr('两次输入的新密码不一致');
        return;
      }
    }
    setSaving(true);
    try {
      const next = await api.setLockConfig({
        enabled,
        new_password: newPwd,
        current_password: currentPwd,
        auto_lock_minutes: autoMin,
      });
      onUpdated(next);
      onClose();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-brand-600" /> 应用访问锁定密码设置
          </h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <label className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <div>
              <div className="font-semibold text-sm">启用应用访问密码锁</div>
              <div className="text-[11px] text-slate-400">保护本机电子印章库，每次启动软件需输入密码解锁</div>
            </div>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-brand-600"
            />
          </label>

          {status.enabled && (
            <div>
              <label className="block text-slate-500 mb-1">当前原密码（修改或关闭时必填）</label>
              <input
                type="password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                placeholder="请输入原锁定密码"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          )}

          {enabled && (
            <>
              <div>
                <label className="block text-slate-500 mb-1">
                  {status.enabled ? '新锁定密码（留空则保持原密码不变）' : '设置锁定密码（至少 4 位）'}
                </label>
                <input
                  type="password"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="请输入锁定密码"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">确认新密码</label>
                <input
                  type="password"
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder="请再次输入新密码"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">无操作自动锁屏</label>
                <select
                  value={autoMin}
                  onChange={(e) => setAutoMin(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value={0}>关闭（仅启动或手动锁定）</option>
                  <option value={5}>5 分钟无操作自动锁定</option>
                  <option value={15}>15 分钟无操作自动锁定</option>
                  <option value={30}>30 分钟无操作自动锁定</option>
                </select>
              </div>
            </>
          )}

          {err && <div className="text-red-500 text-[11px]">{err}</div>}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded text-xs border border-slate-300 dark:border-slate-700">
            取消
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-1.5 rounded text-xs bg-brand-600 hover:bg-brand-700 text-white font-medium"
          >
            {saving ? '保存中...' : '保存安全设置'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   6. 全屏应用锁屏解锁层 (v2.1)
   ========================================== */
export const LockScreenOverlay: React.FC<{
  onUnlocked: () => void;
}> = ({ onUnlocked }) => {
  const [pwd, setPwd] = useState('');
  const [msg, setMsg] = useState('');
  const [checking, setChecking] = useState(false);

  const handleUnlock = async () => {
    if (!pwd) {
      setMsg('请输入解锁密码');
      return;
    }
    setChecking(true);
    setMsg('');
    try {
      const res = await api.verifyLockPassword(pwd);
      if (res.ok) {
        onUnlocked();
      } else {
        setMsg(res.message || '密码错误');
        setPwd('');
      }
    } catch {
      setMsg('引擎暂未就绪，请稍候重试');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-sm p-6 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-brand-600 text-white mx-auto flex items-center justify-center shadow-lg">
          <Lock className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-bold">Seal Studio 已安全锁定</h2>
          <p className="text-xs text-slate-400 mt-1">
            {APP_VERSION}{APP_AUTHOR ? ` · ${APP_AUTHOR}` : ''} · 请输入访问密码以保护电子印章库
          </p>
        </div>

        <div className="space-y-2.5 text-left">
          <div className="relative">
            <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              autoFocus
              value={pwd}
              onChange={(e) => setPwd(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleUnlock()}
              placeholder="输入访问锁定密码..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {msg && <p className="text-xs text-red-500 text-center">{msg}</p>}
          <button
            disabled={checking}
            onClick={handleUnlock}
            className="w-full py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium transition-colors"
          >
            {checking ? '验证中...' : '解锁进入工作台'}
          </button>
        </div>
      </div>
    </div>
  );
};
