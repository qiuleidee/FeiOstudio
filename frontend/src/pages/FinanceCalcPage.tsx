import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgePercent,
  BookmarkPlus,
  Calendar,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Landmark,
  Plus,
  Receipt,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { apiFetch, coreApi, pickNativeFiles } from '../api/client';
import type { SubTabRequest } from '../types/common';
import {
  addDaysOrWorkdays,
  calcAddTaxPoint,
  calcAnnualTax,
  calcBonusCompare,
  calcDateDiff,
  calcLoanCompare,
  calcSplitInvoices,
  calcVatSurcharge,
  calcVatTriple,
  round2,
  toRmbUpper,
} from '../utils/financeCalc';

type FinTab = 'tax' | 'rmb' | 'quote' | 'interest' | 'salary' | 'date_unit';

interface DraftNote {
  id: string;
  title: string;
  content: string;
  time: string;
}

interface VendorQuote {
  id: string;
  name: string;
  price: number;
  type: 'special' | 'normal';
  rate: number;
}

interface QuoteLine {
  id: string;
  name: string;
  qty: number;
  cost_unit: number;
  sale_unit_incl: number;
  rate_pct: number;
}

const DRAFT_KEY = 'feio_finance_drafts_v1';

const TABS: { id: FinTab; label: string; icon: React.ReactNode }[] = [
  { id: 'tax', label: '发票与税点 ★', icon: <Receipt className="w-3.5 h-3.5" /> },
  { id: 'rmb', label: '金额大写 & Excel批量', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  { id: 'quote', label: '商务报价与利润', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: 'interest', label: '违约金与分期', icon: <Landmark className="w-3.5 h-3.5" /> },
  { id: 'salary', label: '个税与年终奖', icon: <Wallet className="w-3.5 h-3.5" /> },
  { id: 'date_unit', label: '工期·换算·符号', icon: <Calendar className="w-3.5 h-3.5" /> },
];

const QUICK_RATES = [1, 3, 5, 6, 9, 13];
const DOC_SYMBOLS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '〔', '〕', '【', '】', '——', '※', '㎡', '℃', '‰', '×', '÷', '±', '√', '★', '●', '▲', '￥', '§'];

export const FinanceCalcPage: React.FC<{ subTabReq?: SubTabRequest | null }> = ({ subTabReq }) => {
  const [tab, setTab] = useState<FinTab>('tax');
  const [toast, setToast] = useState('');
  const [lastOut, setLastOut] = useState('');

  // 右侧常驻「测算草稿本」
  const [drafts, setDrafts] = useState<DraftNote[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts.slice(0, 30)));
    } catch {}
  }, [drafts]);

  const notify = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 3000);
  };

  const copy = (txt: string, label = '已复制') => {
    navigator.clipboard.writeText(txt).catch(() => {});
    notify(`${label}：${txt.slice(0, 34)}`);
  };

  const pinDraft = (title: string, content: string) => {
    const item: DraftNote = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      content,
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    };
    setDrafts((prev) => [item, ...prev].slice(0, 30));
    notify(`已记入右侧测算草稿本：${title}`);
  };

  useEffect(() => {
    if (subTabReq?.tab && TABS.some((t) => t.id === subTabReq.tab)) {
      setTab(subTabReq.tab as FinTab);
    }
  }, [subTabReq]);

  // ========== 1. 发票与税点实战速算 ==========
  const [vatMode, setVatMode] = useState<'incl' | 'excl' | 'tax'>('incl');
  const [vatVal, setVatVal] = useState(113000);
  const [vatRate, setVatRate] = useState(13);
  const vatRes = useMemo(() => calcVatTriple(vatMode, vatVal || 0, vatRate || 0), [vatMode, vatVal, vatRate]);

  const [tpBase, setTpBase] = useState(50000);
  const [tpPct, setTpPct] = useState(6);
  const tpRes = useMemo(() => calcAddTaxPoint(tpBase || 0, tpPct || 0), [tpBase, tpPct]);

  // 2–5 家供应商专普票 PK 比价表
  const [vendors, setVendors] = useState<VendorQuote[]>([
    { id: 'v1', name: '供应商 A（一般纳税人）', price: 100000, type: 'special', rate: 13 },
    { id: 'v2', name: '供应商 B（小规模）', price: 92000, type: 'normal', rate: 3 },
    { id: 'v3', name: '供应商 C（6% 专票）', price: 95000, type: 'special', rate: 6 },
  ]);
  const [cmpSur, setCmpSur] = useState(12);
  const vendorRanked = useMemo(() => {
    const s = Math.max(0, cmpSur) / 100;
    const rows = vendors.map((v) => {
      const r = Math.max(0, v.rate) / 100;
      const deductVat = v.type === 'special' && r > 0 ? (v.price / (1 + r)) * r : 0;
      const saveSur = deductVat * s;
      const netCost = round2(v.price - deductVat - saveSur);
      return { ...v, deductVat: round2(deductVat), saveSur: round2(saveSur), netCost };
    });
    const sorted = [...rows].sort((a, b) => a.netCost - b.netCost);
    const minCost = sorted[0]?.netCost || 0;
    const maxCost = Math.max(...rows.map((x) => x.netCost), 1);
    return { rows, bestId: sorted[0]?.id, minCost, maxCost, sorted };
  }, [vendors, cmpSur]);

  const [vsOutIncl, setVsOutIncl] = useState(113000);
  const [vsOutRate, setVsOutRate] = useState(13);
  const [vsInIncl, setVsInIncl] = useState(67800);
  const [vsInRate, setVsInRate] = useState(13);
  const [vsUrban, setVsUrban] = useState(7);
  const [vsHalf, setVsHalf] = useState(false);
  const vsRes = useMemo(() => calcVatSurcharge(vsOutIncl, vsOutRate, vsInIncl, vsInRate, vsUrban, vsHalf), [vsOutIncl, vsOutRate, vsInIncl, vsInRate, vsUrban, vsHalf]);

  const [spTotal, setSpTotal] = useState(35680);
  const [spRate, setSpRate] = useState(13);
  const [spLimit, setSpLimit] = useState(10000);
  const [spQty, setSpQty] = useState(7);
  const splitList = useMemo(() => calcSplitInvoices(spTotal, spRate, spLimit), [spTotal, spRate, spLimit]);
  const unitExclPrecise = useMemo(() => {
    if (spQty <= 0) return 0;
    const excl = spRate > 0 ? spTotal / (1 + spRate / 100) : spTotal;
    return Number((excl / spQty).toFixed(6));
  }, [spTotal, spRate, spQty]);

  const [laborAmt, setLaborAmt] = useState(10000);
  const [laborVatRate, setLaborVatRate] = useState(1);
  const laborRes = useMemo(() => {
    const excl = laborAmt / (1 + laborVatRate / 100);
    const vat = laborAmt - excl;
    const sur = vat * 0.06;
    const incomeAfterDed = excl <= 4000 ? Math.max(0, excl - 800) : excl * 0.8;
    const rate = incomeAfterDed <= 20000 ? 0.2 : incomeAfterDed <= 50000 ? 0.3 : 0.4;
    const qd = incomeAfterDed <= 20000 ? 0 : incomeAfterDed <= 50000 ? 2000 : 7000;
    const iit = Math.max(0, incomeAfterDed * rate - qd);
    const net = laborAmt - vat - sur - iit;
    return { vat: round2(vat), sur: round2(sur), iit: round2(iit), net: round2(net) };
  }, [laborAmt, laborVatRate]);

  // ========== 2. 金额大写 & Excel 批量 ==========
  const [rmbNum, setRmbNum] = useState('128560.50');
  const rmbUpper = useMemo(() => toRmbUpper(Number(rmbNum.replace(/,/g, ''))), [rmbNum]);
  const [checkUpper, setCheckUpper] = useState('');
  const [xlsPath, setXlsPath] = useState('');
  const [xlsCols, setXlsCols] = useState<{ index: number; name: string }[]>([]);
  const [xlsColIdx, setXlsColIdx] = useState(1);
  const [xlsVatRate, setXlsVatRate] = useState(13);
  const [xlsIsIncl, setXlsIsIncl] = useState(true);

  // ========== 3. 商务报价与利润（多行报价试算表） ==========
  const [cost, setCost] = useState(8000);
  const [marginPct, setMarginPct] = useState(25);
  const quotePrice = useMemo(() => (marginPct < 100 ? round2(cost / (1 - marginPct / 100)) : 0), [cost, marginPct]);
  const [ctrlPrice, setCtrlPrice] = useState(500000);
  const [downPct, setDownPct] = useState(8.5);
  const [quoteTitle, setQuoteTitle] = useState('项目商务报价测算表');
  const [quoteLines, setQuoteLines] = useState<QuoteLine[]>([
    { id: 'q1', name: '核心硬件设备', qty: 2, cost_unit: 18000, sale_unit_incl: 26500, rate_pct: 13 },
    { id: 'q2', name: '实施与运维服务', qty: 1, cost_unit: 8000, sale_unit_incl: 15000, rate_pct: 6 },
  ]);
  const quoteSummary = useMemo(() => {
    let totCost = 0, totIncl = 0, totExcl = 0, totTax = 0;
    for (const l of quoteLines) {
      totCost += l.qty * l.cost_unit;
      const incl = l.qty * l.sale_unit_incl;
      const r = Math.max(0, l.rate_pct) / 100;
      const excl = r > 0 ? incl / (1 + r) : incl;
      totIncl += incl;
      totExcl += excl;
      totTax += incl - excl;
    }
    const profit = totExcl - totCost;
    const margin = totExcl > 0 ? (profit / totExcl) * 100 : 0;
    return {
      totCost: round2(totCost),
      totIncl: round2(totIncl),
      totExcl: round2(totExcl),
      totTax: round2(totTax),
      profit: round2(profit),
      margin: round2(margin),
    };
  }, [quoteLines]);

  // ========== 4. 违约金与分期 ==========
  const [ovBase, setOvBase] = useState(200000);
  const [ovDays, setOvDays] = useState(30);
  const [ovDailyTenK, setOvDailyTenK] = useState(5);
  const [loanP, setLoanP] = useState(500000);
  const [loanRate, setLoanRate] = useState(3.5);
  const [loanMonths, setLoanMonths] = useState(120);
  const loanRes = useMemo(() => calcLoanCompare(loanP, loanRate, loanMonths), [loanP, loanRate, loanMonths]);

  // ========== 5. 个税与年终奖 ==========
  const [monthGross, setMonthGross] = useState(15000);
  const [socialDed, setSocialDed] = useState(2600);
  const [specialDed, setSpecialDed] = useState(2000);
  const [bonusAmt, setBonusAmt] = useState(36000);
  const annualTaxable = Math.max(0, (monthGross - socialDed - specialDed - 5000) * 12);
  const monthTaxAvg = round2(calcAnnualTax(annualTaxable) / 12);
  const monthNet = round2(monthGross - socialDed - monthTaxAvg);
  const bonusRes = useMemo(() => calcBonusCompare(annualTaxable, bonusAmt), [annualTaxable, bonusAmt]);

  // ========== 6. 工期、换算、身份证与公文符号 ==========
  const todayStr = new Date().toISOString().slice(0, 10);
  const [dStart, setDStart] = useState(todayStr);
  const [dEnd, setDEnd] = useState(addDaysOrWorkdays(todayStr, 30, false));
  const [dAdd, setDAdd] = useState(45);
  const [dWorkOnly, setDWorkOnly] = useState(true);
  const dateDiff = useMemo(() => calcDateDiff(dStart, dEnd), [dStart, dEnd]);
  const dateTarget = useMemo(() => addDaysOrWorkdays(dStart, dAdd, dWorkOnly), [dStart, dAdd, dWorkOnly]);
  const [areaSqm, setAreaSqm] = useState(1000);
  const [idInput, setIdInput] = useState('');
  const [idResults, setIdResults] = useState<{ idcard: string; valid: boolean; birth?: string; age?: number; gender?: string; reason: string }[]>([]);

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* 顶部子标签栏 */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === t.id
                  ? 'bg-ocean-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          {toast && <span className="text-emerald-600 font-medium">{toast}</span>}
          {lastOut && (
            <button onClick={() => coreApi.openFolder(lastOut)} className="text-ocean-600 hover:underline flex items-center gap-1">
              <FolderOpen className="w-3.5 h-3.5" /> 打开最近导出
            </button>
          )}
        </div>
      </div>

      {/* 主体：满屏双栏（左侧核心测算工作区 + 右侧常驻测算草稿本） */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 text-xs">
          {/* ================= 1. 发票与税点实战速算 ================= */}
          {tab === 'tax' && (
            <>
              {/* 顶部全宽：多供应商专票 vs 普票 PK 决策看板 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="font-bold text-sm text-ocean-700 dark:text-blue-300 flex items-center gap-1.5">
                    <BadgePercent className="w-4 h-4" /> 多供应商专票 vs 普票采购净成本 PK 决策器（支持 2–5 家同屏比价）
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-[11px] text-slate-500">
                      附加税率
                      <input type="number" value={cmpSur} onChange={(e) => setCmpSur(Number(e.target.value))} className="w-12 px-1 py-0.5 rounded border bg-white dark:bg-slate-950 font-mono" />%
                    </label>
                    {vendors.length < 5 && (
                      <button
                        onClick={() =>
                          setVendors((prev) => [...prev, { id: `v_${Date.now()}`, name: `供应商 ${String.fromCharCode(65 + prev.length)}`, price: 96000, type: 'special', rate: 13 }])
                        }
                        className="px-2 py-1 rounded bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-300 flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" /> 添加对比家
                      </button>
                    )}
                    <button
                      onClick={() => {
                        const best = vendorRanked.sorted[0];
                        const second = vendorRanked.sorted[1];
                        const diff = second ? round2(second.netCost - best.netCost) : 0;
                        pinDraft(
                          '专普票采购比价结论',
                          `最优：${best.name}（含税 ¥${best.price.toLocaleString()}，${best.type === 'special' ? '专票' : '普票'}${best.rate}%，税后净成本 ¥${best.netCost.toLocaleString()}），较次优省 ¥${diff.toLocaleString()}`,
                        );
                      }}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                    >
                      <BookmarkPlus className="w-3 h-3" /> 记入草稿
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                  {vendorRanked.rows.map((v) => {
                    const isBest = v.id === vendorRanked.bestId;
                    const barW = Math.max(15, Math.round((v.netCost / vendorRanked.maxCost) * 100));
                    return (
                      <div
                        key={v.id}
                        className={`p-2.5 rounded-lg border space-y-2 min-w-0 overflow-hidden ${
                          isBest
                            ? 'border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 min-w-0">
                          <input
                            value={v.name}
                            onChange={(e) => setVendors((arr) => arr.map((x) => (x.id === v.id ? { ...x, name: e.target.value } : x)))}
                            className="font-semibold bg-transparent outline-none flex-1 min-w-0 truncate"
                          />
                          {isBest && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-600 text-white shrink-0">最优推荐</span>}
                          {vendors.length > 2 && (
                            <button onClick={() => setVendors((arr) => arr.filter((x) => x.id !== v.id))} className="text-slate-400 hover:text-red-500 shrink-0">
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] text-slate-400 shrink-0">含税报价</span>
                            <input
                              type="number"
                              value={v.price}
                              onChange={(e) => setVendors((arr) => arr.map((x) => (x.id === v.id ? { ...x, price: Number(e.target.value) } : x)))}
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={v.type}
                              onChange={(e) => setVendors((arr) => arr.map((x) => (x.id === v.id ? { ...x, type: e.target.value as 'special' | 'normal' } : x)))}
                              className="flex-1 min-w-0 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="special">专票（可抵扣）</option>
                              <option value="normal">普票（不可抵）</option>
                            </select>
                            <div className="flex items-center gap-1 shrink-0">
                              <input
                                type="number"
                                value={v.rate}
                                onChange={(e) => setVendors((arr) => arr.map((x) => (x.id === v.id ? { ...x, rate: Number(e.target.value) } : x)))}
                                className="w-14 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-center"
                              />
                              <span className="text-slate-500">%</span>
                            </div>
                          </div>
                        </div>
                        <div className="space-y-1 pt-0.5 border-t border-slate-200/70 dark:border-slate-800">
                          <div className="flex items-center justify-between text-[11px] gap-1">
                            <span className="text-slate-500 truncate">可抵 ¥{v.deductVat} · 附加 ¥{v.saveSur}</span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-500">税后净成本</span>
                            <b className="font-mono text-slate-900 dark:text-white">¥ {v.netCost.toLocaleString()}</b>
                          </div>
                          <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div className={`h-full ${isBest ? 'bg-emerald-500' : 'bg-ocean-500/70'}`} style={{ width: `${barW}%` }} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 中下双列专业测算卡片 */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {/* 增值税三向反推 */}
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-ocean-700 dark:text-blue-300">增值税价税三向反推</span>
                    <button onClick={() => pinDraft('增值税价税反推', `税率 ${vatRate}%｜含税 ¥${vatRes.incl}｜不含税 ¥${vatRes.excl}｜税额 ¥${vatRes.tax}（${vatRes.upper}）`)} className="text-[11px] text-ocean-600 hover:underline flex items-center gap-0.5"><BookmarkPlus className="w-3 h-3" /> 记入草稿</button>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {([['incl', '已知含税总价'], ['excl', '已知不含税价'], ['tax', '已知税额']] as const).map(([m, lbl]) => (
                      <button key={m} onClick={() => setVatMode(m)} className={`px-2 py-1 rounded border ${vatMode === m ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 font-medium' : 'border-slate-200 dark:border-slate-700'}`}>{lbl}</button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="number" value={vatVal} onChange={(e) => setVatVal(Number(e.target.value))} className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" placeholder="输入金额" />
                    <div className="flex items-center gap-1">
                      <input type="number" step="0.5" value={vatRate} onChange={(e) => setVatRate(Number(e.target.value))} className="w-16 px-2 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" />
                      <div className="flex gap-1 flex-wrap">
                        {QUICK_RATES.map((r) => (
                          <button key={r} onClick={() => setVatRate(r)} className={`px-1.5 py-0.5 rounded text-[10px] border ${vatRate === r ? 'bg-ocean-600 text-white border-ocean-600' : 'border-slate-200 dark:border-slate-700'}`}>{r}%</button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                    <div className="flex justify-between"><span>含税价税合计：</span><b className="font-mono text-ocean-600 text-sm">¥ {vatRes.incl.toLocaleString()}</b></div>
                    <div className="flex justify-between"><span>不含税金额 / 税额：</span><b className="font-mono">¥ {vatRes.excl.toLocaleString()} / <span className="text-amber-600">¥ {vatRes.tax.toLocaleString()}</span></b></div>
                    <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-800">
                      <span className="truncate text-slate-500">大写：{vatRes.upper}</span>
                      <button onClick={() => copy(`含税 ¥${vatRes.incl}（未税 ¥${vatRes.excl}，税率 ${vatRate}%，税额 ¥${vatRes.tax}，大写：${vatRes.upper}）`)} className="text-ocean-600 hover:underline shrink-0">复制</button>
                    </div>
                  </div>
                </div>

                {/* 开票加税点双算法对比 */}
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-ocean-700 dark:text-blue-300">开票“加税点”与实收反推（双算法对比）</span>
                    <button onClick={() => pinDraft('开票加税点测算', `底价 ¥${tpBase} + ${tpPct}%税点｜外加 ¥${tpRes.outerTotal}｜内扣保实收 ¥${tpRes.innerTotal}（差额 ¥${tpRes.diff}）`)} className="text-[11px] text-ocean-600 hover:underline flex items-center gap-0.5"><BookmarkPlus className="w-3 h-3" /> 记入草稿</button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-slate-500 block mb-0.5">底价 / 目标净到手（元）</label><input type="number" value={tpBase} onChange={(e) => setTpBase(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                    <div><label className="text-slate-500 block mb-0.5">约定税点（%）</label><input type="number" step="0.5" value={tpPct} onChange={(e) => setTpPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900">
                      <div className="font-semibold text-blue-700 dark:text-blue-300">外加：底价×(1+{tpPct}%)</div>
                      <div className="font-mono text-sm font-bold mt-0.5">¥ {tpRes.outerTotal.toLocaleString()}</div>
                      <div className="text-[11px] text-slate-500">加收：¥ {tpRes.outerFee.toLocaleString()}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-300">内扣：底价÷(1-{tpPct}%)</div>
                      <div className="font-mono text-sm font-bold mt-0.5">¥ {tpRes.innerTotal.toLocaleString()}</div>
                      <div className="text-[11px] text-slate-500">加收：¥ {tpRes.innerFee.toLocaleString()}</div>
                    </div>
                  </div>
                  <div className="text-[11px] text-amber-600">两种算法差额 <b>¥ {tpRes.diff.toLocaleString()}</b>（按含税总额扣点时必须选右侧内扣价才不亏本）</div>
                </div>

                {/* 开票防尾差拆分 + 一键导出《开票指令单.xlsx》 */}
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-ocean-700 dark:text-blue-300">开票限额防尾差拆票 & 单价反算</span>
                    <button
                      onClick={async () => {
                        const r = await apiFetch<{ output_path: string }>('/api/finance/export-split-invoices', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ title: '开票指令单', rate_pct: spRate, total_incl: spTotal, items: splitList }),
                        });
                        setLastOut(r.output_path);
                        notify(`已导出《开票指令单.xlsx》：${r.output_path}`);
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> 导出开票指令单 Excel
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div><label className="text-slate-500 block">含税总额</label><input type="number" value={spTotal} onChange={(e) => setSpTotal(Number(e.target.value))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                    <div><label className="text-slate-500 block">税率%</label><input type="number" value={spRate} onChange={(e) => setSpRate(Number(e.target.value))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                    <div><label className="text-slate-500 block">单张未税限额</label><input type="number" value={spLimit} onChange={(e) => setSpLimit(Number(e.target.value))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                    <div><label className="text-slate-500 block">数量</label><input type="number" value={spQty} onChange={(e) => setSpQty(Number(e.target.value))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-blue-50/70 dark:bg-blue-950/30 flex items-center justify-between">
                    <span>防尾差 6 位不含税单价：<b className="font-mono text-ocean-700 dark:text-blue-300">{unitExclPrecise}</b> 元</span>
                    <button onClick={() => copy(String(unitExclPrecise), '已复制单价')} className="text-ocean-600 hover:underline">复制</button>
                  </div>
                  <div className="max-h-32 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 dark:bg-slate-800/60"><tr><th className="p-1.5">张次</th><th className="p-1.5">含税</th><th className="p-1.5">不含税</th><th className="p-1.5">税额</th></tr></thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                        {splitList.map((row) => (
                          <tr key={row.index}><td className="p-1.5">第{row.index}张</td><td className="p-1.5">¥{row.incl}</td><td className="p-1.5">¥{row.excl}</td><td className="p-1.5">¥{row.tax}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 应交增值税与附加税 + 个人代开税费 */}
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="font-bold text-sm text-ocean-700 dark:text-blue-300">应交增值税·附加税 & 个人代开税费</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1 min-w-0">
                      <label className="text-[11px] text-slate-500 block">销项含税额 / 税率%</label>
                      <div className="flex items-center gap-1">
                        <input type="number" value={vsOutIncl} onChange={(e) => setVsOutIncl(Number(e.target.value))} className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                        <input type="number" value={vsOutRate} onChange={(e) => setVsOutRate(Number(e.target.value))} className="w-12 px-1 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-center shrink-0" />
                        <span className="shrink-0">%</span>
                      </div>
                    </div>
                    <div className="space-y-1 min-w-0">
                      <label className="text-[11px] text-slate-500 block">进项专票额 / 税率%</label>
                      <div className="flex items-center gap-1">
                        <input type="number" value={vsInIncl} onChange={(e) => setVsInIncl(Number(e.target.value))} className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                        <input type="number" value={vsInRate} onChange={(e) => setVsInRate(Number(e.target.value))} className="w-12 px-1 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-center shrink-0" />
                        <span className="shrink-0">%</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <select value={vsUrban} onChange={(e) => setVsUrban(Number(e.target.value))} className="px-1.5 py-0.5 rounded border bg-white dark:bg-slate-950">
                      <option value={7}>市区城建 7%</option><option value={5}>县镇 5%</option><option value={1}>其他 1%</option>
                    </select>
                    <label className="flex items-center gap-1"><input type="checkbox" checked={vsHalf} onChange={(e) => setVsHalf(e.target.checked)} /> 六税两费减半</label>
                    <span className="ml-auto font-mono">总税 <b className="text-amber-600">¥{vsRes.totalTax}</b>（税负 {vsRes.burdenRate}%）</span>
                  </div>
                  <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                    <div className="bg-ocean-600" style={{ width: `${vsRes.totalTax > 0 ? Math.round((vsRes.payableVat / vsRes.totalTax) * 100) : 0}%` }} title="应交增值税" />
                    <div className="bg-amber-500" style={{ width: `${vsRes.totalTax > 0 ? Math.round((vsRes.totalSurcharge / vsRes.totalTax) * 100) : 0}%` }} title="附加税" />
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 flex-wrap">
                    <span className="font-medium">个人代开劳务：</span>
                    <input type="number" value={laborAmt} onChange={(e) => setLaborAmt(Number(e.target.value))} className="w-24 px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />
                    <input type="number" value={laborVatRate} onChange={(e) => setLaborVatRate(Number(e.target.value))} className="w-12 px-1 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />%
                    <span className="ml-auto">个税 ¥{laborRes.iit} · 预计到手 <b className="text-emerald-600 font-mono">¥{laborRes.net.toLocaleString()}</b></span>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ================= 2. 金额大写 & Excel 批量 ================= */}
          {tab === 'rmb' && (
            <div className="space-y-3.5">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">人民币数字 ↔ 规范中文大写 & 大小写一致性核验</div>
                <div className="flex items-center gap-2">
                  <input value={rmbNum} onChange={(e) => setRmbNum(e.target.value)} className="w-60 px-3 py-2 rounded-lg border bg-white dark:bg-slate-950 font-mono text-sm" />
                  <div className="flex-1 p-2.5 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 text-ocean-800 dark:text-blue-200 font-bold text-sm flex items-center justify-between">
                    <span>{rmbUpper}</span>
                    <div className="flex gap-1.5">
                      <button onClick={() => copy(rmbUpper, '已复制大写')} className="text-xs px-2.5 py-1 rounded bg-ocean-600 text-white font-normal flex items-center gap-1"><Copy className="w-3 h-3" /> 复制</button>
                      <button onClick={() => pinDraft('中文大写', `¥${rmbNum} = ${rmbUpper}`)} className="text-xs px-2 py-1 rounded border border-ocean-500/40 font-normal">记草稿</button>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input value={checkUpper} onChange={(e) => setCheckUpper(e.target.value)} placeholder="粘贴合同/发票上的大写金额，实时核验是否与上方数字完全匹配..." className="flex-1 px-3 py-1.5 rounded-lg border bg-white dark:bg-slate-950" />
                  {checkUpper.trim() && (
                    <span className={`px-3 py-1.5 rounded-lg font-medium ${checkUpper.trim() === rmbUpper ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                      {checkUpper.trim() === rmbUpper ? '完全一致 ✓' : '存在差异 ✗'}
                    </span>
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">Excel 整列批量处理（批量生成中文大写 / 批量价税拆算）</div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={async () => {
                      const fs = await pickNativeFiles(['xlsx'], false, '选择 Excel 文件');
                      if (!fs?.[0]) return;
                      setXlsPath(fs[0]);
                      const info = await apiFetch<{ columns: { index: number; name: string }[] }>('/api/finance/excel-columns', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: fs[0] }),
                      });
                      setXlsCols(info.columns);
                      if (info.columns[0]) setXlsColIdx(info.columns[0].index);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-ocean-600 text-white"
                  >
                    选择 Excel (.xlsx)
                  </button>
                  {xlsCols.length > 0 && (
                    <select value={xlsColIdx} onChange={(e) => setXlsColIdx(Number(e.target.value))} className="px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950">
                      {xlsCols.map((c) => <option key={c.index} value={c.index}>金额列：{c.name}（第 {c.index} 列）</option>)}
                    </select>
                  )}
                  <button
                    disabled={!xlsPath}
                    onClick={async () => {
                      const r = await apiFetch<{ output_path: string; converted: number }>('/api/finance/excel-rmb-upper', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: xlsPath, column_index: xlsColIdx }),
                      });
                      setLastOut(r.output_path);
                      notify(`批量转大写完成（${r.converted} 行）`);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
                  >
                    整列生成中文大写
                  </button>
                </div>
                <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500">批量价税拆算：</span>
                  <select value={xlsIsIncl ? 'incl' : 'excl'} onChange={(e) => setXlsIsIncl(e.target.value === 'incl')} className="px-2 py-1 rounded border bg-white dark:bg-slate-950">
                    <option value="incl">原列为含税金额（拆出未税+税额+大写）</option>
                    <option value="excl">原列为未税金额（算出含税+税额+大写）</option>
                  </select>
                  <label className="flex items-center gap-1">税率<input type="number" value={xlsVatRate} onChange={(e) => setXlsVatRate(Number(e.target.value))} className="w-14 px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />%</label>
                  <button
                    disabled={!xlsPath}
                    onClick={async () => {
                      const r = await apiFetch<{ output_path: string; converted: number }>('/api/finance/excel-vat-split', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: xlsPath, column_index: xlsColIdx, rate_pct: xlsVatRate, source_is_incl: xlsIsIncl }),
                      });
                      setLastOut(r.output_path);
                      notify(`批量价税拆算完成（${r.converted} 行）`);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-ocean-600 disabled:bg-slate-300 text-white font-medium ml-auto"
                  >
                    整列批量价税拆算并导出
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================= 3. 商务报价与利润（含多行报价试算表） ================= */}
          {tab === 'quote' && (
            <div className="space-y-3.5">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-ocean-700 dark:text-blue-300">多行商务报价试算表</span>
                    <input value={quoteTitle} onChange={(e) => setQuoteTitle(e.target.value)} className="px-2 py-0.5 rounded border bg-white dark:bg-slate-950 text-xs w-44" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setQuoteLines((arr) => [...arr, { id: `q_${Date.now()}`, name: `新增项目 ${arr.length + 1}`, qty: 1, cost_unit: 1000, sale_unit_incl: 1500, rate_pct: 13 }])}
                      className="px-2.5 py-1 rounded bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 dark:text-blue-300 flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> 添加行
                    </button>
                    <button
                      onClick={async () => {
                        const r = await apiFetch<{ output_path: string }>('/api/finance/export-quote-sheet', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ title: quoteTitle, items: quoteLines }),
                        });
                        setLastOut(r.output_path);
                        notify(`已导出《${quoteTitle}.xlsx》`);
                      }}
                      className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> 导出规范报价 Excel
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/60">
                      <tr><th className="p-2">品名/服务项</th><th className="p-2 w-16">数量</th><th className="p-2 w-24">成本单价</th><th className="p-2 w-24">含税单价</th><th className="p-2 w-16">税率%</th><th className="p-2 w-24">含税小计</th><th className="p-2 w-8"></th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {quoteLines.map((l) => (
                        <tr key={l.id}>
                          <td className="p-1.5"><input value={l.name} onChange={(e) => setQuoteLines((a) => a.map((x) => (x.id === l.id ? { ...x, name: e.target.value } : x)))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950" /></td>
                          <td className="p-1.5"><input type="number" value={l.qty} onChange={(e) => setQuoteLines((a) => a.map((x) => (x.id === l.id ? { ...x, qty: Number(e.target.value) } : x)))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></td>
                          <td className="p-1.5"><input type="number" value={l.cost_unit} onChange={(e) => setQuoteLines((a) => a.map((x) => (x.id === l.id ? { ...x, cost_unit: Number(e.target.value) } : x)))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></td>
                          <td className="p-1.5"><input type="number" value={l.sale_unit_incl} onChange={(e) => setQuoteLines((a) => a.map((x) => (x.id === l.id ? { ...x, sale_unit_incl: Number(e.target.value) } : x)))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></td>
                          <td className="p-1.5"><input type="number" value={l.rate_pct} onChange={(e) => setQuoteLines((a) => a.map((x) => (x.id === l.id ? { ...x, rate_pct: Number(e.target.value) } : x)))} className="w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></td>
                          <td className="p-1.5 font-mono font-semibold">¥{round2(l.qty * l.sale_unit_incl).toLocaleString()}</td>
                          <td className="p-1.5">{quoteLines.length > 1 && <button onClick={() => setQuoteLines((a) => a.filter((x) => x.id !== l.id))} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 flex items-center justify-between flex-wrap gap-2">
                  <span>含税总报价：<b className="font-mono text-ocean-600 text-sm">¥{quoteSummary.totIncl.toLocaleString()}</b>（{toRmbUpper(quoteSummary.totIncl)}）</span>
                  <span>总成本 ¥{quoteSummary.totCost.toLocaleString()} · 税额 ¥{quoteSummary.totTax.toLocaleString()} · 净毛利 <b className="text-emerald-600">¥{quoteSummary.profit.toLocaleString()} ({quoteSummary.margin}%)</b></span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                  <div className="font-bold text-sm">单品成本与目标毛利率反推</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-slate-500 block">成本（元）</label><input type="number" value={cost} onChange={(e) => setCost(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                    <div><label className="text-slate-500 block">目标毛利率%</label><input type="number" value={marginPct} onChange={(e) => setMarginPct(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 flex justify-between">
                    <span>建议报价：<b className="text-ocean-600 font-mono">¥{quotePrice.toLocaleString()}</b></span>
                    <span>毛利：<b className="text-emerald-600 font-mono">¥{round2(quotePrice - cost).toLocaleString()}</b></span>
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                  <div className="font-bold text-sm">招投标控制价下浮速算</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-slate-500 block">最高限价（元）</label><input type="number" value={ctrlPrice} onChange={(e) => setCtrlPrice(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                    <div><label className="text-slate-500 block">下浮率%</label><input type="number" step="0.1" value={downPct} onChange={(e) => setDownPct(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 flex justify-between">
                    <span>下浮投标价：</span>
                    <b className="text-ocean-600 font-mono">¥{round2(ctrlPrice * (1 - downPct / 100)).toLocaleString()}</b>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 4. 违约金与分期 ================= */}
          {tab === 'interest' && (
            <div className="grid grid-cols-2 gap-3.5">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">合同逾期违约金速算</div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className="text-slate-500 block">逾期本金</label><input type="number" value={ovBase} onChange={(e) => setOvBase(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block">逾期天数</label><input type="number" value={ovDays} onChange={(e) => setOvDays(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block">日万分之</label><input type="number" step="0.5" value={ovDailyTenK} onChange={(e) => setOvDailyTenK(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>违约金总额：</span><b className="font-mono text-amber-600 text-sm">¥ {round2(ovBase * (ovDailyTenK / 10000) * ovDays).toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>折合年化利率：</span><b className="font-mono">{round2((ovDailyTenK / 10000) * 365 * 100)}%</b></div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">等额本息 vs 等额本金分期对比</div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className="text-slate-500 block">本金</label><input type="number" value={loanP} onChange={(e) => setLoanP(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block">年利率%</label><input type="number" step="0.1" value={loanRate} onChange={(e) => setLoanRate(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block">期数(月)</label><input type="number" value={loanMonths} onChange={(e) => setLoanMonths(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-2">
                  <div className="space-y-1">
                    <div className="flex justify-between"><span>等额本息（月供 ¥{loanRes.emiMonthly}）</span><b className="font-mono">总息 ¥{loanRes.emiInterest.toLocaleString()}</b></div>
                    <div className="h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden"><div className="h-full bg-ocean-500" style={{ width: '100%' }} /></div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between"><span>等额本金（首¥{loanRes.epFirst}→末¥{loanRes.epLast}）</span><b className="font-mono text-emerald-600">总息 ¥{loanRes.epInterest.toLocaleString()}</b></div>
                    <div className="h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${loanRes.emiInterest > 0 ? Math.round((loanRes.epInterest / loanRes.emiInterest) * 100) : 0}%` }} /></div>
                  </div>
                  <div className="text-emerald-600 font-medium">等额本金少付利息：¥ {loanRes.interestDiff.toLocaleString()}</div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 5. 个税与年终奖 ================= */}
          {tab === 'salary' && (
            <div className="grid grid-cols-2 gap-3.5">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">月薪税后到手速算</div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className="text-slate-500 block">税前月薪</label><input type="number" value={monthGross} onChange={(e) => setMonthGross(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block">五险一金</label><input type="number" value={socialDed} onChange={(e) => setSocialDed(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block">专项扣除</label><input type="number" value={specialDed} onChange={(e) => setSpecialDed(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>月均应缴个税：</span><b className="font-mono text-amber-600">¥ {monthTaxAvg}</b></div>
                  <div className="flex justify-between"><span>预计月均税后到手：</span><b className="font-mono text-emerald-600 text-sm">¥ {monthNet.toLocaleString()}</b></div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">年终奖计税最优对比</div>
                <input type="number" value={bonusAmt} onChange={(e) => setBonusAmt(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" placeholder="年终奖总额" />
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-2">
                  <div>
                    <div className="flex justify-between"><span>单独计税（全年总税）</span><b className="font-mono">¥ {bonusRes.separateTotal.toLocaleString()}</b></div>
                    <div className="h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full mt-0.5"><div className="h-full bg-ocean-500 rounded-full" style={{ width: `${Math.max(10, Math.round((bonusRes.separateTotal / Math.max(bonusRes.separateTotal, bonusRes.mergedTotal, 1)) * 100))}%` }} /></div>
                  </div>
                  <div>
                    <div className="flex justify-between"><span>并入综合所得（全年总税）</span><b className="font-mono">¥ {bonusRes.mergedTotal.toLocaleString()}</b></div>
                    <div className="h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full mt-0.5"><div className="h-full bg-amber-500 rounded-full" style={{ width: `${Math.max(10, Math.round((bonusRes.mergedTotal / Math.max(bonusRes.separateTotal, bonusRes.mergedTotal, 1)) * 100))}%` }} /></div>
                  </div>
                  <div className="text-emerald-600 font-semibold">最优方案：{bonusRes.best === 'separate' ? '单独计税' : '并入综合所得'}（节税 ¥ {bonusRes.save.toLocaleString()}）</div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 6. 工期、换算、身份证与公文符号 ================= */}
          {tab === 'date_unit' && (
            <div className="grid grid-cols-2 gap-3.5">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">日期相隔天数 & 合同账期推算</div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="text-slate-500 block">起始日期</label><input type="date" value={dStart} onChange={(e) => setDStart(e.target.value)} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950" /></div>
                  <div><label className="text-slate-500 block">结束日期</label><input type="date" value={dEnd} onChange={(e) => setDEnd(e.target.value)} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950" /></div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 flex justify-between">
                  <span>自然日：<b>{dateDiff.naturalDays} 天</b></span>
                  <span>工作日（去周末）：<b className="text-ocean-600">{dateDiff.workDays} 天</b></span>
                </div>
                <div className="flex items-center gap-2">
                  <span>顺延</span><input type="number" value={dAdd} onChange={(e) => setDAdd(Number(e.target.value))} className="w-16 px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />
                  <label className="flex items-center gap-1"><input type="checkbox" checked={dWorkOnly} onChange={(e) => setDWorkOnly(e.target.checked)} /> 仅工作日</label>
                  <span className="ml-auto font-mono font-bold text-emerald-600">→ {dateTarget}</span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">常用面积换算 & 公文符号一键复制</div>
                <div className="flex items-center gap-2">
                  <input type="number" value={areaSqm} onChange={(e) => setAreaSqm(Number(e.target.value))} className="w-24 px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />
                  <span>㎡ = <b>{round2(areaSqm / 666.6667)}</b> 亩 = <b>{(areaSqm / 10000).toFixed(4)}</b> 公顷</span>
                </div>
                <div className="text-[11px] text-slate-400">纸张：A4 (210×297mm / 2480×3508px@300DPI) · A3 (297×420mm)</div>
                <div className="flex flex-wrap gap-1">
                  {DOC_SYMBOLS.map((s) => (
                    <button key={s} onClick={() => copy(s, '已复制符号')} className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-ocean-50 hover:border-ocean-500 font-medium">{s}</button>
                  ))}
                </div>
              </div>

              <div className="col-span-2 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="font-bold text-sm">18 位身份证号批量合规校验与年龄/性别提取</div>
                <div className="flex gap-2">
                  <textarea rows={2} value={idInput} onChange={(e) => setIdInput(e.target.value)} placeholder="每行一个 18 位身份证号..." className="flex-1 p-2 rounded-lg border bg-white dark:bg-slate-950 font-mono" />
                  <button
                    onClick={async () => {
                      const codes = idInput.split(/[\r\n,，\s]+/).filter(Boolean);
                      if (!codes.length) return;
                      const r = await apiFetch<{ items: typeof idResults }>('/api/finance/idcard-batch', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ codes }),
                      });
                      setIdResults(r.items);
                    }}
                    className="px-4 py-1.5 rounded-lg bg-ocean-600 text-white font-medium shrink-0"
                  >
                    批量校验
                  </button>
                </div>
                {idResults.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {idResults.map((x, i) => (
                      <div key={i} className={`px-2.5 py-1.5 rounded border flex justify-between ${x.valid ? 'border-emerald-200 bg-emerald-50/50 dark:bg-emerald-950/20' : 'border-red-200 bg-red-50/50 dark:bg-red-950/20'}`}>
                        <span className="font-mono">{x.idcard}</span>
                        <span>{x.valid ? `${x.gender} · ${x.birth} · ${x.age}岁` : x.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 右侧常驻：测算草稿本与汇报话术汇总栏 */}
        <aside className="w-[260px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
          <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="font-semibold text-xs flex items-center gap-1.5">
              <ClipboardList className="w-3.5 h-3.5 text-ocean-600" /> 测算草稿本 ({drafts.length})
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              {drafts.length > 0 && (
                <>
                  <button
                    onClick={() => copy(drafts.map((d, i) => `${i + 1}. 【${d.title}】${d.content}`).join('\n'), '已复制全部测算纪要')}
                    className="text-ocean-600 hover:underline"
                  >
                    全部复制
                  </button>
                  <button onClick={() => setDrafts([])} className="text-slate-400 hover:text-red-500">清空</button>
                </>
              )}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
            {drafts.length === 0 ? (
              <div className="py-12 px-3 text-center text-slate-400 space-y-1.5">
                <p>暂无留存测算记录</p>
                <p className="text-[11px]">点击任意卡片右上角「记入草稿」，可将多笔测算结论汇总在此，方便直接复制汇报或对账。</p>
              </div>
            ) : (
              drafts.map((d) => (
                <div key={d.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-ocean-700 dark:text-blue-300 truncate">{d.title}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] text-slate-400">{d.time}</span>
                      <button onClick={() => copy(d.content, '已复制')} className="text-slate-400 hover:text-ocean-600"><Copy className="w-3 h-3" /></button>
                      <button onClick={() => setDrafts((arr) => arr.filter((x) => x.id !== d.id))} className="text-slate-400 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed break-all">{d.content}</div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
