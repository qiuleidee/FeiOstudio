import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { WORK_MODULES, type ModuleId } from '../types/common';

interface SearchEntry {
  moduleId: ModuleId;
  moduleName: string;
  shortName: string;
  subTab?: string;
  title: string;
  desc: string;
  keywords: string;
}

export const QuickSearchModal: React.FC<{
  onClose: () => void;
  onJump: (mod: ModuleId, subTab?: string) => void;
}> = ({ onClose, onJump }) => {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const entries = useMemo<SearchEntry[]>(() => {
    const list: SearchEntry[] = [];
    for (const m of WORK_MODULES) {
      list.push({
        moduleId: m.id,
        moduleName: m.name,
        shortName: m.shortName,
        title: m.name,
        desc: m.desc,
        keywords: `${m.name} ${m.shortName} ${m.desc}`.toLowerCase(),
      });
      for (const s of m.subTools || []) {
        list.push({
          moduleId: m.id,
          moduleName: m.name,
          shortName: m.shortName,
          subTab: s.id,
          title: s.label,
          desc: s.desc || `${m.shortName} · ${s.label}`,
          keywords: `${m.name} ${m.shortName} ${s.label} ${s.desc || ''} ${(s.keywords || []).join(' ')}`.toLowerCase(),
        });
      }
    }
    return list;
  }, []);

  const filtered = useMemo(() => {
    const key = q.trim().toLowerCase();
    if (!key) return entries.slice(0, 14);
    const terms = key.split(/\s+/).filter(Boolean);
    return entries.filter((e) => terms.every((t) => e.keywords.includes(t))).slice(0, 16);
  }, [entries, q]);

  useEffect(() => {
    setSel(0);
  }, [q]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSel((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[sel]) {
        e.preventDefault();
        const hit = filtered[sel];
        onJump(hit.moduleId, hit.subTab);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, sel, onJump, onClose]);

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/60 backdrop-blur-xs flex items-start justify-center pt-[12vh] p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <Search className="w-4 h-4 text-ocean-600 shrink-0" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜任意功能：如 税点、专票比价、PDF合并、比对、身份证排版、重命名、解压..."
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
          />
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1 text-xs">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-slate-400">未找到匹配功能，换个关键词试试</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={`${item.moduleId}-${item.subTab || 'root'}-${idx}`}
                onMouseEnter={() => setSel(idx)}
                onClick={() => {
                  onJump(item.moduleId, item.subTab);
                  onClose();
                }}
                className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                  idx === sel
                    ? 'bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-200'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      {item.shortName}
                    </span>
                    <span className="font-semibold truncate">{item.title}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">{item.desc}</div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-between text-[11px] text-slate-400">
          <span>↑↓ 键选择 · Enter 直达 · Esc 关闭</span>
          <span>快捷键 Ctrl+K 随时唤出</span>
        </div>
      </div>
    </div>
  );
};
