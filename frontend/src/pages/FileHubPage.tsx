import React, { useEffect, useState } from 'react';
import { Archive, Eye, FileEdit, FolderOpen, Lock, RotateCcw, ShieldAlert } from 'lucide-react';
import { apiFetch, coreApi, pickNativeFiles } from '../api/client';
import type { ModuleId, RelayPayload, SubTabRequest } from '../types/common';
import { MetadataPage } from './MetadataPage';

type FileSub = 'clean' | 'rename' | 'archive';

const PWD_BOOK_KEY = 'feio_archive_pwds_v1';

export const FileHubPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
  subTabReq?: SubTabRequest | null;
}> = ({ incomingRelay, onRelayFiles, subTabReq }) => {
  const [sub, setSub] = useState<FileSub>('clean');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [lastOut, setLastOut] = useState('');

  // N4: 批量重命名与目录归档
  const [renFiles, setRenFiles] = useState<string[]>([]);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [addIndex, setAddIndex] = useState(false);
  const [addDate, setAddDate] = useState(false);
  const [caseMode, setCaseMode] = useState<'keep' | 'lower' | 'upper'>('keep');
  const [plan, setPlan] = useState<{ old_name: string; new_name: string; changed: boolean; conflict?: boolean }[]>([]);
  const [undoDepth, setUndoDepth] = useState(0);

  const [orgDir, setOrgDir] = useState('');
  const [orgMode, setOrgMode] = useState<'classify' | 'flatten'>('classify');

  // N22: 压缩包透视目录树 + 解压 + 分卷打包 + 常用密码本
  const [extArchives, setExtArchives] = useState<string[]>([]);
  const [activeArchive, setActiveArchive] = useState('');
  const [treeEntries, setTreeEntries] = useState<{ name: string; size_bytes: number; is_dir: boolean; encrypted: boolean }[]>([]);
  const [pwdsText, setPwdsText] = useState(() => {
    try { return localStorage.getItem(PWD_BOOK_KEY) || ''; } catch { return ''; }
  });
  const [stripSingle, setStripSingle] = useState(true);

  const [packFiles, setPackFiles] = useState<string[]>([]);
  const [packName, setPackName] = useState('分卷归档');
  const [volMb, setVolMb] = useState(15);

  useEffect(() => {
    try { localStorage.setItem(PWD_BOOK_KEY, pwdsText); } catch {}
  }, [pwdsText]);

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
    apiFetch<{ plan: typeof plan; undo_depth?: number }>('/api/filetools/rename/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: renFiles, prefix, suffix, find_text: findText, replace_text: replaceText, add_index: addIndex, add_date: addDate, case_mode: caseMode }),
    })
      .then((r) => {
        setPlan(r.plan);
        setUndoDepth(r.undo_depth || 0);
      })
      .catch(() => {});
  }, [sub, renFiles, prefix, suffix, findText, replaceText, addIndex, addDate, caseMode]);

  const inspectArchive = async (p: string) => {
    setActiveArchive(p);
    try {
      const r = await apiFetch<{ entries: typeof treeEntries; count: number }>('/api/filetools/archive/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: p }),
      });
      setTreeEntries(r.entries);
    } catch (e) {
      setTreeEntries([]);
      setMsg(`透视失败：${(e as Error).message}`);
    }
  };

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
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['clean', '文件属性脱敏', <ShieldAlert className="w-3.5 h-3.5" key="c" />],
              ['rename', '批量重命名 & 目录归档', <FileEdit className="w-3.5 h-3.5" key="r" />],
              ['archive', '压缩包透视 & 解压分卷', <Archive className="w-3.5 h-3.5" key="a" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              onClick={() => { setSub(id); setMsg(''); }}
              className={`px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
                sub === id ? 'bg-ocean-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {icon} {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          {msg && sub !== 'clean' && <span className="text-ocean-600 truncate max-w-md">{msg}</span>}
          {lastOut && sub !== 'clean' && (
            <button onClick={() => coreApi.openFolder(lastOut)} className="text-ocean-600 hover:underline flex items-center gap-1 shrink-0">
              <FolderOpen className="w-3.5 h-3.5" /> 打开输出目录
            </button>
          )}
        </div>
      </div>

      {/* 子页 1：保持原 MetadataPage 完整挂载 */}
      <div className={sub === 'clean' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
        <MetadataPage incomingRelay={incomingRelay} onRelayFiles={onRelayFiles} />
      </div>

      {/* 子页 2：满屏双栏重命名工作台 + 多步撤销栈 */}
      {sub === 'rename' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <main className="flex-1 flex flex-col min-w-0 p-3 space-y-2.5 overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button onClick={async () => { const fs = await pickNativeFiles(undefined, false, '选择待重命名文件'); if (fs?.length) setRenFiles(fs); }} className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white font-medium">
                  选择待重命名文件 ({renFiles.length})
                </button>
                {undoDepth > 0 && (
                  <button
                    disabled={busy}
                    onClick={() => run(async () => { const r = await apiFetch<{ restored_count: number; undo_depth: number }>('/api/filetools/rename/undo', { method: 'POST' }); setUndoDepth(r.undo_depth); setMsg(`已撤回最近一次重命名（恢复 ${r.restored_count} 个文件）`); })}
                    className="px-3 py-1.5 rounded-lg border border-amber-500/50 text-amber-700 dark:text-amber-300 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> 撤销上次改名（余 {undoDepth} 步）
                  </button>
                )}
              </div>
              <span className="text-slate-400">修改 {plan.filter((x) => x.changed).length} 项 · 冲突 {plan.filter((x) => x.conflict).length} 项</span>
            </div>

            <div className="flex-1 overflow-auto bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 sticky top-0">
                  <tr><th className="p-2 w-10">#</th><th className="p-2">原文件名</th><th className="p-2">改名后实时预览</th><th className="p-2 w-20">状态</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {plan.length === 0 ? (
                    <tr><td colSpan={4} className="py-16 text-center text-slate-400">请在左上角选择文件，右侧配置规则后此处将实时呈现对照预览</td></tr>
                  ) : (
                    plan.map((p, i) => (
                      <tr key={i} className={p.conflict ? 'bg-red-50/70 dark:bg-red-950/30' : ''}>
                        <td className="p-2 text-slate-400 font-mono">{i + 1}</td>
                        <td className="p-2 text-slate-500">{p.old_name}</td>
                        <td className={`p-2 font-medium ${p.conflict ? 'text-red-600' : p.changed ? 'text-ocean-600' : 'text-slate-400'}`}>{p.new_name}</td>
                        <td className="p-2 text-[11px]">{p.conflict ? <span className="text-red-600 font-semibold">重名自动避让</span> : p.changed ? <span className="text-emerald-600">将修改</span> : <span className="text-slate-400">不变</span>}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </main>

          <aside className="w-[280px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between overflow-y-auto gap-4">
            <div className="space-y-2.5">
              <div className="font-bold">重命名规则流水线</div>
              <input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="添加前缀（如 2026_）" className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
              <input value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="添加后缀（如 _终稿）" className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950" />
              <div className="grid grid-cols-2 gap-1.5">
                <input value={findText} onChange={(e) => setFindText(e.target.value)} placeholder="查找文字" className="px-2 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <input value={replaceText} onChange={(e) => setReplaceText(e.target.value)} placeholder="替换为" className="px-2 py-1.5 rounded border bg-white dark:bg-slate-950" />
              </div>
              <select value={caseMode} onChange={(e) => setCaseMode(e.target.value as typeof caseMode)} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950">
                <option value="keep">字母大小写：保持不变</option>
                <option value="lower">全部转为小写</option>
                <option value="upper">全部转为大写</option>
              </select>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={addDate} onChange={(e) => setAddDate(e.target.checked)} /> 前置今日日期 (YYYYMMDD_)</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={addIndex} onChange={(e) => setAddIndex(e.target.checked)} /> 尾部补零序号 (_001)</label>
              <button
                disabled={busy || renFiles.length === 0}
                onClick={() => run(async () => { const r = await apiFetch<{ renamed_count: number; undo_depth: number }>('/api/filetools/rename/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: renFiles, prefix, suffix, find_text: findText, replace_text: replaceText, add_index: addIndex, add_date: addDate, case_mode: caseMode }) }); setUndoDepth(r.undo_depth); setRenFiles([]); setMsg(`重命名完成（共 ${r.renamed_count} 个文件，支持随时撤回）`); })}
                className="w-full py-2 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
              >
                执行批量重命名
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-bold">目录平铺提取 / 分类归档</div>
              <button onClick={async () => { const ds = await pickNativeFiles(undefined, true, '选择源目录'); if (ds?.[0]) setOrgDir(ds[0]); }} className="w-full py-1.5 rounded border hover:bg-slate-50 dark:hover:bg-slate-800 truncate px-2">
                {orgDir ? nameOf(orgDir) : '选择待整理文件夹'}
              </button>
              <select value={orgMode} onChange={(e) => setOrgMode(e.target.value as 'classify' | 'flatten')} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950">
                <option value="classify">按文档/图片/音视频/压缩包分类</option>
                <option value="flatten">多级目录文件一键平铺提取</option>
              </select>
              <button
                disabled={busy || !orgDir}
                onClick={() => run(async () => { const r = await apiFetch<{ output_dir: string; copied_count: number }>('/api/filetools/organize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_dir: orgDir, mode: orgMode }) }); setLastOut(r.output_dir); setMsg(`已安全复制整理 ${r.copied_count} 个文件`); })}
                className="w-full py-2 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium"
              >
                执行安全归档（不改原目录）
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* 子页 3：满屏三栏压缩包工作台（左列表 + 中不解压目录透视 + 右解压分卷与密码本） */}
      {sub === 'archive' && (
        <div className="flex-1 min-h-0 flex overflow-hidden text-xs">
          <aside className="w-[235px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 flex flex-col gap-2">
            <button
              onClick={async () => {
                const fs = await pickNativeFiles(['zip', '7z'], false, '选择压缩包');
                if (fs?.length) {
                  setExtArchives(fs);
                  inspectArchive(fs[0]);
                }
              }}
              className="w-full py-1.5 rounded-lg bg-ocean-600 text-white font-medium"
            >
              添加压缩包 ({extArchives.length})
            </button>
            <div className="flex-1 overflow-y-auto space-y-1">
              {extArchives.map((f, i) => (
                <button
                  key={`${f}-${i}`}
                  onClick={() => inspectArchive(f)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border flex items-center justify-between gap-1 ${f === activeArchive ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 font-medium' : 'border-slate-200 dark:border-slate-800'}`}
                >
                  <span className="truncate">{nameOf(f)}</span>
                  <Eye className="w-3 h-3 shrink-0 opacity-60" />
                </button>
              ))}
            </div>
          </aside>

          <main className="flex-1 overflow-auto p-3">
            {!activeArchive ? (
              <div className="h-full flex items-center justify-center text-slate-400">在左侧选择压缩包后，无需解压即可直接透视内部文件列表、大小与中文乱码修复效果</div>
            ) : (
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3 py-2 border-b bg-slate-50 dark:bg-slate-800/60 font-semibold flex justify-between">
                  <span>内部文件透视：{nameOf(activeArchive)}</span>
                  <span className="text-slate-400">共 {treeEntries.length} 项</span>
                </div>
                <table className="w-full text-left">
                  <thead className="bg-slate-50/70 dark:bg-slate-800/40">
                    <tr><th className="p-2">路径（已自动修复中文编码）</th><th className="p-2 w-24">大小</th><th className="p-2 w-20">状态</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {treeEntries.map((en, i) => (
                      <tr key={i}>
                        <td className="p-2 font-mono">{en.is_dir ? `📁 ${en.name}` : en.name}</td>
                        <td className="p-2 text-slate-500 font-mono">{en.is_dir ? '-' : `${(en.size_bytes / 1024).toFixed(1)} KB`}</td>
                        <td className="p-2">{en.encrypted ? <span className="text-amber-600 inline-flex items-center gap-0.5"><Lock className="w-3 h-3" /> 加密</span> : <span className="text-slate-400">明文</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </main>

          <aside className="w-[270px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between gap-4 overflow-y-auto">
            <div className="space-y-2.5">
              <div className="font-bold">批量解压 & 常用密码本</div>
              <textarea rows={3} value={pwdsText} onChange={(e) => setPwdsText(e.target.value)} placeholder="常用密码本（逗号或换行隔开，自动持久化保存并依次试解）" className="w-full p-2 rounded border bg-white dark:bg-slate-950 font-mono" />
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={stripSingle} onChange={(e) => setStripSingle(e.target.checked)} /> 自动剔除多余单层套娃文件夹</label>
              <button
                disabled={busy || extArchives.length === 0}
                onClick={() => run(async () => { const pwds = pwdsText.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean); const r = await apiFetch<{ output_dirs: string[]; errors: string[] }>('/api/filetools/archive/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: extArchives, passwords: pwds, strip_single_folder: stripSingle }) }); if (r.output_dirs[0]) setLastOut(r.output_dirs[0]); setMsg(`解压完成：成功 ${r.output_dirs.length} 个${r.errors.length ? `，失败 ${r.errors.length} 个` : ''}`); })}
                className="w-full py-2 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
              >
                一键批量解压 ({extArchives.length})
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-bold">按目标体积分卷打包</div>
              <button onClick={async () => { const fs = await pickNativeFiles(undefined, false, '选择要分卷打包的文件'); if (fs?.length) setPackFiles(fs); }} className="w-full py-1.5 rounded border hover:bg-slate-50 dark:hover:bg-slate-800">选择待打包文件 ({packFiles.length})</button>
              <div className="grid grid-cols-2 gap-1.5">
                <input value={packName} onChange={(e) => setPackName(e.target.value)} placeholder="压缩包名" className="px-2 py-1.5 rounded border bg-white dark:bg-slate-950" />
                <div className="flex items-center gap-1"><input type="number" min={1} max={2000} value={volMb} onChange={(e) => setVolMb(Number(e.target.value) || 15)} className="w-full px-2 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /><span>MB</span></div>
              </div>
              <button
                disabled={busy || packFiles.length === 0}
                onClick={() => run(async () => { const r = await apiFetch<{ parts: string[]; part_count: number }>('/api/filetools/archive/split-pack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: packFiles, archive_name: packName, volume_mb: volMb }) }); if (r.parts[0]) setLastOut(r.parts[0]); setMsg(`打包完成（共 ${r.part_count} 卷）`); })}
                className="w-full py-2 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium"
              >
                开始分卷打包
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
