import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Eye, Filter, FolderOpen, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiFetch, coreApi, pickNativeFiles } from '../api/client';
import { RelayActionBar } from '../components/CommonUI';
import type { GlobalTaskRecord, ModuleId, RelayPayload } from '../types/common';

interface MetaItem {
  path: string;
  filename: string;
  ext: string;
  size: number;
  risk_level: 'high' | 'medium' | 'low';
  protected_reason: string;
  layers: {
    filesystem: Record<string, string>;
    standard: Record<string, string>;
    extended: Record<string, string>;
    risks: string[];
  };
}

interface SimCluster {
  feature_type: string;
  feature_value: string;
  count: number;
  files: string[];
}

type TriState = 'keep' | 'clear' | 'set';

export const MetadataPage: React.FC<{
  incomingRelay: RelayPayload | null;
  onRelayFiles: (target: ModuleId, files: string[]) => void;
}> = ({ incomingRelay, onRelayFiles }) => {
  const [items, setItems] = useState<MetaItem[]>([]);
  const [clusters, setClusters] = useState<SimCluster[]>([]);
  const [filterSet, setFilterSet] = useState<Set<string> | null>(null);
  const [selPath, setSelPath] = useState<string>('');
  const [showRawKeys, setShowRawKeys] = useState(false);
  const [showDryRun, setShowDryRun] = useState(false);

  const [mode, setMode] = useState<'privacy_fast' | 'deep_clean' | 'custom_modify'>('privacy_fast');
  const [authorMode, setAuthorMode] = useState<TriState>('clear');
  const [authorVal, setAuthorVal] = useState('');
  const [companyMode, setCompanyMode] = useState<TriState>('clear');
  const [companyVal, setCompanyVal] = useState('');
  const [titleMode, setTitleMode] = useState<TriState>('keep');
  const [titleVal, setTitleVal] = useState('');

  const [timeRule, setTimeRule] = useState<'keep' | 'fixed' | 'offset' | 'random_range'>('keep');
  const [fixedCreated, setFixedCreated] = useState('2026-01-01 09:00:00');
  const [fixedModified, setFixedModified] = useState('2026-01-01 10:00:00');
  const [offsetDays, setOffsetDays] = useState(0);
  const [rangeStart, setRangeStart] = useState('2026-01-01 09:00:00');
  const [rangeEnd, setRangeEnd] = useState('2026-01-10 18:00:00');
  const [reportFmt, setReportFmt] = useState<'xlsx' | 'csv' | 'html' | 'json'>('xlsx');

  const [autoRelay, setAutoRelay] = useState<ModuleId | ''>('');
  const [task, setTask] = useState<GlobalTaskRecord | null>(null);
  const pollRef = useRef<number | null>(null);

  const inspectPaths = async (paths: string[]) => {
    const all = Array.from(new Set([...items.map((x) => x.path), ...paths]));
    const res = await apiFetch<{ items: MetaItem[]; similarity_clusters: SimCluster[] }>('/api/meta/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: all }),
    });
    setItems(res.items);
    setClusters(res.similarity_clusters);
    if (!selPath && res.items.length > 0) setSelPath(res.items[0].path);
  };

  useEffect(() => {
    if (incomingRelay && incomingRelay.target === 'metadata' && incomingRelay.files.length > 0) {
      inspectPaths(incomingRelay.files);
    }
  }, [incomingRelay]);

  const visibleItems = useMemo(
    () => (filterSet ? items.filter((x) => filterSet.has(x.path)) : items),
    [items, filterSet],
  );

  const cur = items.find((x) => x.path === selPath) || visibleItems[0] || null;

  const startClean = async (targetFiles: string[]) => {
    if (targetFiles.length === 0) return;
    setShowDryRun(false);
    const st = await apiFetch<GlobalTaskRecord>('/api/meta/clean-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: targetFiles,
        config: {
          mode,
          author_mode: authorMode,
          author_value: authorVal,
          company_mode: companyMode,
          company_value: companyVal,
          title_mode: titleMode,
          title_value: titleVal,
          time_spec: {
            rule: timeRule,
            fixed_created: fixedCreated,
            fixed_modified: fixedModified,
            offset_days: offsetDays,
            range_start: rangeStart,
            range_end: rangeEnd,
          },
        },
      }),
    });
    setTask(st);
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const curT = await coreApi.getTask(st.task_id);
      setTask(curT);
      if (curT.status !== 'running' && curT.status !== 'paused') {
        if (pollRef.current) window.clearInterval(pollRef.current);
        if (autoRelay && curT.output_files.length > 0) onRelayFiles(autoRelay, curT.output_files);
      }
    }, 350);
  };

  const STD_LABELS: Record<string, string> = {
    author: '作者',
    last_modified_by: '最后修改者',
    company: '公司/组织',
    title: '文档标题',
    subject: '主题',
    comments: '备注',
    creator: '创建工具',
    producer: 'PDF 生成器',
    local_path: '本机路径',
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* 左侧主表 + 同源雷同聚类 */}
      <main className="flex-1 min-w-0 flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
        <div className="h-10 px-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 font-semibold whitespace-nowrap">
            <ShieldAlert className="w-4 h-4 text-emerald-600" /> 文件属性核查 ({visibleItems.length}/{items.length})
            {filterSet && (
              <button onClick={() => setFilterSet(null)} className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 flex items-center gap-0.5">
                <Filter className="w-3 h-3" /> 清除同源筛选 ×
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <button
              onClick={async () => {
                const res = await pickNativeFiles(undefined, false, '选择需要核查脱敏的文件');
                if (res) inspectPaths(res);
              }}
              className="px-2 py-1 rounded bg-ocean-600 text-white flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 文件
            </button>
            <button
              onClick={async () => {
                const dir = await pickNativeFiles(undefined, true, '递归扫描文件夹属性');
                if (dir?.[0]) {
                  const sc = await apiFetch<{ files: string[] }>('/api/meta/scan-dir', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dir_path: dir[0], recursive: true }),
                  });
                  inspectPaths(sc.files);
                }
              }}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 flex items-center gap-1"
            >
              <FolderOpen className="w-3.5 h-3.5" /> 目录
            </button>
            {items.length > 0 && (
              <>
                <select value={reportFmt} onChange={(e) => setReportFmt(e.target.value as typeof reportFmt)} className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]">
                  <option value="xlsx">Excel</option><option value="csv">CSV</option><option value="html">HTML</option><option value="json">JSON</option>
                </select>
                <button
                  onClick={async () => {
                    const outDir = items[0].path.replace(/[\\/][^\\/]+$/, '');
                    const r = await apiFetch<{ report_path: string }>('/api/meta/export-report', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ items, format: reportFmt, output_dir: outDir }),
                    });
                    alert(`核查报告已导出：${r.report_path}`);
                  }}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> 导出
                </button>
                <button onClick={() => { setItems([]); setClusters([]); setFilterSet(null); }} className="p-1 text-slate-400 hover:text-red-500">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* 同源雷同特征聚类条（支持高亮筛选 + 一键脱敏本组） */}
        {clusters.length > 0 && (
          <div className="px-3 py-2 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900 flex items-center gap-2 flex-wrap text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="font-semibold text-amber-700 dark:text-amber-300">同源雷同预警：</span>
            {clusters.map((c, idx) => (
              <div key={idx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-300 text-[11px]">
                <span>{c.feature_type}「{c.feature_value}」({c.count}份)</span>
                <button onClick={() => setFilterSet(new Set(c.files))} className="text-ocean-600 hover:underline ml-1">筛选</button>
                <button onClick={() => startClean(c.files)} className="text-red-600 hover:underline ml-1">脱敏本组</button>
              </div>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-auto p-3">
          {visibleItems.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              点击上方“文件 / 目录”导入 Office、PDF、图片、.lnk 或 ZIP 压缩包进行四层隐私核查
            </div>
          ) : (
            <table className="w-full text-xs bg-white dark:bg-slate-900 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                <tr>
                  <th className="text-left p-2">文件名</th>
                  <th className="text-left p-2">风险</th>
                  <th className="text-left p-2">作者 / 公司</th>
                  <th className="text-left p-2">风险线索 / 保护提示</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((it) => (
                  <tr
                    key={it.path}
                    onClick={() => setSelPath(it.path)}
                    className={`border-t border-slate-100 dark:border-slate-800 cursor-pointer ${
                      cur?.path === it.path ? 'bg-ocean-50/70 dark:bg-ocean-600/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <td className="p-2 font-medium max-w-[170px] truncate">{it.filename}</td>
                    <td className="p-2">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        it.risk_level === 'high' ? 'bg-red-100 text-red-700' : it.risk_level === 'medium' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                      }`}>
                        {it.risk_level === 'high' ? '高危' : it.risk_level === 'medium' ? '中危' : '安全'}
                      </span>
                    </td>
                    <td className="p-2 text-slate-500 truncate max-w-[110px]">{it.layers.standard.author || it.layers.standard.company || '-'}</td>
                    <td className="p-2 text-slate-500 max-w-[240px] truncate">{it.protected_reason || it.layers.risks.join('；') || '未检出敏感线索'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>

      {/* 右侧四层详情抽屉 + 三态脱敏与时间引擎 */}
      <aside className="w-[325px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
          {cur && (
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold truncate">{cur.filename}</span>
                <label className="text-[10px] text-slate-500 flex items-center gap-1 shrink-0 cursor-pointer">
                  <input type="checkbox" checked={showRawKeys} onChange={(e) => setShowRawKeys(e.target.checked)} className="accent-ocean-600" />原始键名
                </label>
              </div>
              <div className="text-[10px] text-slate-500 grid grid-cols-2 gap-1">
                <span>创建：{cur.layers.filesystem['创建时间']?.slice(0, 16)}</span>
                <span>修改：{cur.layers.filesystem['修改时间']?.slice(0, 16)}</span>
              </div>
              {Object.keys(cur.layers.standard).length > 0 && (
                <div className="text-[11px] space-y-0.5 pt-1 border-t border-slate-200 dark:border-slate-700">
                  {Object.entries(cur.layers.standard).slice(0, 5).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">{showRawKeys ? k : STD_LABELS[k] || k}</span>
                      <span className="truncate font-mono">{v}</span>
                    </div>
                  ))}
                </div>
              )}
              {Object.keys(cur.layers.extended).length > 0 && (
                <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700">
                  扩展属性：{Object.keys(cur.layers.extended).slice(0, 4).join(' / ')}
                </div>
              )}
            </div>
          )}

          {/* 脱敏策略 + 三态文本 */}
          <div className="space-y-1.5">
            <label className="font-semibold text-[11px]">脱敏与属性修改策略</label>
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="privacy_fast">隐私快速脱敏（清作者/公司/GPS）</option>
              <option value="deep_clean">深度彻底清除（含全部 XMP/扩展）</option>
              <option value="custom_modify">自定义三态规范化修改</option>
            </select>

            {mode === 'custom_modify' && (
              <div className="p-2 rounded bg-slate-50 dark:bg-slate-800/50 space-y-1.5 text-[11px]">
                {[
                  { label: '作者', m: authorMode, setM: setAuthorMode, v: authorVal, setV: setAuthorVal },
                  { label: '公司', m: companyMode, setM: setCompanyMode, v: companyVal, setV: setCompanyVal },
                  { label: '标题', m: titleMode, setM: setTitleMode, v: titleVal, setV: setTitleVal },
                ].map((f) => (
                  <div key={f.label} className="flex items-center gap-1">
                    <span className="w-8 shrink-0 text-slate-500">{f.label}</span>
                    <select value={f.m} onChange={(e) => f.setM(e.target.value as TriState)} className="px-1 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                      <option value="keep">保持</option><option value="clear">清空</option><option value="set">改为</option>
                    </select>
                    {f.m === 'set' && (
                      <input type="text" value={f.v} onChange={(e) => f.setV(e.target.value)} placeholder="新值" className="flex-1 min-w-0 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 专业时间引擎（4 种规则） */}
          <div className="space-y-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-800">
            <label className="font-semibold text-[11px]">时间戳规范化引擎</label>
            <select value={timeRule} onChange={(e) => setTimeRule(e.target.value as typeof timeRule)} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="keep">保留原文件时间戳</option>
              <option value="fixed">指定固定创建/修改时间</option>
              <option value="offset">相对偏移（按天）</option>
              <option value="random_range">区间错落随机分布（防同源时间雷同）</option>
            </select>
            {timeRule === 'fixed' && (
              <div className="grid grid-cols-1 gap-1">
                <input type="text" value={fixedCreated} onChange={(e) => setFixedCreated(e.target.value)} placeholder="创建时间 YYYY-MM-DD HH:MM:SS" className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <input type="text" value={fixedModified} onChange={(e) => setFixedModified(e.target.value)} placeholder="修改时间 YYYY-MM-DD HH:MM:SS" className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            )}
            {timeRule === 'offset' && (
              <div className="flex items-center gap-2">
                <span>偏移天数（可负）</span>
                <input type="number" value={offsetDays} onChange={(e) => setOffsetDays(Number(e.target.value) || 0)} className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            )}
            {timeRule === 'random_range' && (
              <div className="grid grid-cols-1 gap-1">
                <input type="text" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} placeholder="起始时间" className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <input type="text" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} placeholder="结束时间" className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            )}
          </div>

          {visibleItems.length > 0 && (
            <button onClick={() => setShowDryRun(true)} className="w-full py-1.5 rounded border border-ocean-500/40 text-ocean-600 hover:bg-ocean-50 dark:hover:bg-ocean-600/20 flex items-center justify-center gap-1 font-medium">
              <Eye className="w-3.5 h-3.5" /> 执行前差异预览 (Dry-Run)
            </button>
          )}
        </div>

        <RelayActionBar
          currentModule="metadata"
          actionLabel={`输出干净副本并复核 (${visibleItems.length} 个)`}
          disabled={visibleItems.length === 0}
          task={task}
          autoRelayTarget={autoRelay}
          onChangeAutoRelay={setAutoRelay}
          onStart={() => startClean(visibleItems.map((x) => x.path))}
          onCancel={() => task && coreApi.cancelTask(task.task_id)}
          onRelayFiles={onRelayFiles}
        />
      </aside>

      {/* Dry-Run 差异预览弹窗 */}
      {showDryRun && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" onClick={() => setShowDryRun(false)}>
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-sm font-semibold">
              <span>执行前差异预览 (Dry-Run) — 绝不覆盖源文件</span>
              <button onClick={() => setShowDryRun(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 max-h-[55vh] overflow-y-auto space-y-2 text-xs">
              <div className="p-2 rounded bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300">
                策略：{mode} | 时间规则：{timeRule} | 共 {visibleItems.length} 个文件将输出至同级「已脱敏输出_时间戳」目录并自动二次复核。
              </div>
              {visibleItems.map((it) => (
                <div key={it.path} className="p-2 rounded border border-slate-200 dark:border-slate-800 flex justify-between gap-2">
                  <span className="font-medium truncate">{it.filename}</span>
                  <span className="text-slate-500 shrink-0">
                    {it.protected_reason ? `跳过（${it.protected_reason}）` : `将清除 ${it.layers.risks.length} 项风险线索`}
                  </span>
                </div>
              ))}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 text-xs">
              <button onClick={() => setShowDryRun(false)} className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700">取消</button>
              <button onClick={() => startClean(visibleItems.map((x) => x.path))} className="px-4 py-1.5 rounded bg-ocean-600 text-white font-medium">确认开始输出干净副本</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
