import React, { useEffect, useState } from 'react';
import { Archive, FileEdit, FolderOpen, RotateCcw, ShieldAlert } from 'lucide-react';
import { apiFetch, coreApi, pickNativeFiles } from '../api/client';
import type { ModuleId, RelayPayload, SubTabRequest } from '../types/common';
import { MetadataPage } from './MetadataPage';

type FileSub = 'clean' | 'rename' | 'archive';

export const FileHubPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
  subTabReq?: SubTabRequest | null;
}> = ({ incomingRelay, onRelayFiles, subTabReq }) => {
  const [sub, setSub] = useState<FileSub>('clean');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [lastOut, setLastOut] = useState('');

  // N4: 批量重命名与目录整理
  const [renFiles, setRenFiles] = useState<string[]>([]);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [addIndex, setAddIndex] = useState(false);
  const [addDate, setAddDate] = useState(false);
  const [plan, setPlan] = useState<{ old_name: string; new_name: string; changed: boolean }[]>([]);
  const [canUndo, setCanUndo] = useState(false);

  const [orgDir, setOrgDir] = useState('');
  const [orgMode, setOrgMode] = useState<'classify' | 'flatten'>('classify');

  // N22: 压缩包批量解压与分卷打包
  const [extArchives, setExtArchives] = useState<string[]>([]);
  const [pwdsText, setPwdsText] = useState('');
  const [stripSingle, setStripSingle] = useState(true);

  const [packFiles, setPackFiles] = useState<string[]>([]);
  const [packName, setPackName] = useState('分卷归档');
  const [volMb, setVolMb] = useState(15);

  useEffect(() => {
    if (subTabReq?.tab === 'clean' || subTabReq?.tab === 'rename' || subTabReq?.tab === 'archive') {
      setSub(subTabReq.tab);
    }
  }, [subTabReq]);

  useEffect(() => {
    if (sub !== 'rename' || renFiles.length === 0) {
      setPlan([]);
      return;
    }
    apiFetch<{ plan: typeof plan; can_undo: boolean }>('/api/filetools/rename/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: renFiles,
        prefix,
        suffix,
        find_text: findText,
        replace_text: replaceText,
        add_index: addIndex,
        add_date: addDate,
      }),
    })
      .then((r) => {
        setPlan(r.plan);
        setCanUndo(r.can_undo);
      })
      .catch(() => {});
  }, [sub, renFiles, prefix, suffix, findText, replaceText, addIndex, addDate]);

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

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
      {/* 顶部轻量子页切换（默认直达属性脱敏，零侵入原有功能） */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['clean', '文件属性脱敏', <ShieldAlert className="w-3.5 h-3.5" key="c" />],
              ['rename', '批量重命名 & 目录归档', <FileEdit className="w-3.5 h-3.5" key="r" />],
              ['archive', '压缩包解压 & 分卷打包', <Archive className="w-3.5 h-3.5" key="a" />],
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
        {lastOut && sub !== 'clean' && (
          <button onClick={() => coreApi.openFolder(lastOut)} className="text-xs text-ocean-600 hover:underline flex items-center gap-1">
            <FolderOpen className="w-3.5 h-3.5" /> 打开输出目录
          </button>
        )}
      </div>

      {/* 子页 1：保持原 MetadataPage 完整挂载不丢状态 */}
      <div className={sub === 'clean' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
        <MetadataPage incomingRelay={incomingRelay} onRelayFiles={onRelayFiles} />
      </div>

      {/* 子页 2：批量重命名 & 目录归档 */}
      {sub === 'rename' && (
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-5xl mx-auto space-y-4 text-xs">
            {msg && <div className="p-2.5 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 text-ocean-800 dark:text-blue-200">{msg}</div>}

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm">1. 智能批量重命名（实时预览 · 一键撤销）</div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      const fs = await pickNativeFiles(undefined, false, '选择要批量重命名的文件');
                      if (fs?.length) setRenFiles(fs);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                  >
                    选择文件 ({renFiles.length})
                  </button>
                  {canUndo && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await apiFetch<{ restored_count: number }>('/api/filetools/rename/undo', { method: 'POST' });
                          setCanUndo(false);
                          setMsg(`已撤销最近一次重命名，恢复 ${r.restored_count} 个文件名`);
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-amber-500/50 text-amber-700 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> 撤销上次改名
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="添加前缀（如 2026_）" className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <input value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="添加后缀（如 _终稿）" className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <input value={findText} onChange={(e) => setFindText(e.target.value)} placeholder="查找文字" className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <input value={replaceText} onChange={(e) => setReplaceText(e.target.value)} placeholder="替换为" className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
              </div>

              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={addDate} onChange={(e) => setAddDate(e.target.checked)} /> 前置今日日期</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={addIndex} onChange={(e) => setAddIndex(e.target.checked)} /> 尾部自动补零序号 (_001)</label>
                <button
                  disabled={busy || renFiles.length === 0}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ renamed_count: number; can_undo: boolean }>('/api/filetools/rename/apply', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          files: renFiles,
                          prefix,
                          suffix,
                          find_text: findText,
                          replace_text: replaceText,
                          add_index: addIndex,
                          add_date: addDate,
                        }),
                      });
                      setCanUndo(r.can_undo);
                      setRenFiles([]);
                      setMsg(`批量重命名完成（共修改 ${r.renamed_count} 个文件，可随时点击「撤销上次改名」）`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  执行批量重命名
                </button>
              </div>

              {plan.length > 0 && (
                <div className="max-h-52 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/60">
                      <tr><th className="p-2">原文件名</th><th className="p-2">改名后预览</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {plan.map((p, i) => (
                        <tr key={i}>
                          <td className="p-2 text-slate-500">{p.old_name}</td>
                          <td className={`p-2 font-medium ${p.changed ? 'text-ocean-600' : 'text-slate-400'}`}>{p.new_name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm">2. 多级目录文件平铺提取 / 按类型自动归类（不改动原目录）</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const ds = await pickNativeFiles(undefined, true, '选择要整理的源文件夹');
                    if (ds?.[0]) setOrgDir(ds[0]);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择文件夹
                </button>
                <span className="truncate text-slate-500 max-w-md">{orgDir || '未选择源文件夹'}</span>
                <select value={orgMode} onChange={(e) => setOrgMode(e.target.value as 'classify' | 'flatten')} className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 ml-auto">
                  <option value="classify">按文档/图片/音视频/压缩包自动分类</option>
                  <option value="flatten">把所有子文件夹文件一键平铺提取</option>
                </select>
                <button
                  disabled={busy || !orgDir}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ output_dir: string; copied_count: number }>('/api/filetools/organize', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ source_dir: orgDir, mode: orgMode }),
                      });
                      setLastOut(r.output_dir);
                      setMsg(`整理完成（复制归档 ${r.copied_count} 个文件）：${r.output_dir}`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
                >
                  开始整理
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 子页 3：压缩包批量解压 & 分卷打包 */}
      {sub === 'archive' && (
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-4xl mx-auto space-y-4 text-xs">
            {msg && <div className="p-2.5 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 text-ocean-800 dark:text-blue-200">{msg}</div>}

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm">1. 批量解压（自动防中文乱码 · 去单层套娃 · 多密码试解）</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(['zip', '7z'], false, '选择多个压缩包');
                    if (fs?.length) setExtArchives(fs);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择压缩包 ({extArchives.length})
                </button>
                <input value={pwdsText} onChange={(e) => setPwdsText(e.target.value)} placeholder="可选：常用密码（多个用逗号隔开自动试解）" className="flex-1 px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <label className="flex items-center gap-1"><input type="checkbox" checked={stripSingle} onChange={(e) => setStripSingle(e.target.checked)} /> 去套娃层</label>
                <button
                  disabled={busy || extArchives.length === 0}
                  onClick={() =>
                    run(async () => {
                      const pwds = pwdsText.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean);
                      const r = await apiFetch<{ output_dirs: string[]; errors: string[] }>('/api/filetools/archive/extract', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: extArchives, passwords: pwds, strip_single_folder: stripSingle }),
                      });
                      if (r.output_dirs[0]) setLastOut(r.output_dirs[0]);
                      setMsg(`解压完成：成功 ${r.output_dirs.length} 个${r.errors.length ? `，失败 ${r.errors.length} 个（${r.errors[0]}）` : ''}`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
                >
                  一键批量解压
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="font-bold text-sm">2. 按目标体积自动分卷打包（发邮件不超限）</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    const fs = await pickNativeFiles(undefined, false, '选择要打包的文件');
                    if (fs?.length) setPackFiles(fs);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                >
                  选择文件 ({packFiles.length})
                </button>
                <input value={packName} onChange={(e) => setPackName(e.target.value)} placeholder="压缩包名称" className="w-40 px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <label className="flex items-center gap-1">每卷上限<input type="number" min={1} max={2000} value={volMb} onChange={(e) => setVolMb(Number(e.target.value) || 15)} className="w-16 px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /> MB</label>
                <button
                  disabled={busy || packFiles.length === 0}
                  onClick={() =>
                    run(async () => {
                      const r = await apiFetch<{ parts: string[]; part_count: number }>('/api/filetools/archive/split-pack', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ files: packFiles, archive_name: packName, volume_mb: volMb }),
                      });
                      if (r.parts[0]) setLastOut(r.parts[0]);
                      setMsg(`打包完成，共生成 ${r.part_count} 个卷文件`);
                    })
                  }
                  className="px-4 py-1.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium ml-auto"
                >
                  开始分卷打包
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
