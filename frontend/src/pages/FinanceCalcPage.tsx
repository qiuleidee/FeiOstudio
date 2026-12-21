import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgePercent,
  Calendar,
  Copy,
  FileSpreadsheet,
  FolderOpen,
  Landmark,
  Receipt,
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
  calcInvoiceCompare,
  calcLoanCompare,
  calcSplitInvoices,
  calcVatSurcharge,
  calcVatTriple,
  round2,
  toRmbUpper,
} from '../utils/financeCalc';

type FinTab = 'tax' | 'rmb' | 'quote' | 'interest' | 'salary' | 'date_unit';

const TABS: { id: FinTab; label: string; icon: React.ReactNode }[] = [
  { id: 'tax', label: '发票与税点 ★', icon: <Receipt className="w-3.5 h-3.5" /> },
  { id: 'rmb', label: '金额大写', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  { id: 'quote', label: '报价利润', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: 'interest', label: '违约与分期', icon: <Landmark className="w-3.5 h-3.5" /> },
  { id: 'salary', label: '个税薪酬', icon: <Wallet className="w-3.5 h-3.5" /> },
  { id: 'date_unit', label: '工期与换算', icon: <Calendar className="w-3.5 h-3.5" /> },
];

const QUICK_RATES = [1, 3, 5, 6, 9, 13];
const DOC_SYMBOLS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '〔', '〕', '【', '】', '——', '※', '㎡', '℃', '‰', '×', '÷', '±', '√', '★', '●', '▲', '￥', '§'];

export const FinanceCalcPage: React.FC<{ subTabReq?: SubTabRequest | null }> = ({ subTabReq }) => {
  const [tab, setTab] = useState<FinTab>('tax');
  const [toast, setToast] = useState('');

  const copy = (txt: string, label = '已复制到剪贴板') => {
    navigator.clipboard.writeText(txt).catch(() => {});
    setToast(`${label}：${txt.slice(0, 36)}`);
    window.setTimeout(() => setToast(''), 2500);
  };

  useEffect(() => {
    if (subTabReq?.tab && TABS.some((t) => t.id === subTabReq.tab)) {
      setTab(subTabReq.tab as FinTab);
    }
  }, [subTabReq]);

  // ========== 1. 发票与税点实战速算 ==========
  const [vatMode, setVatMode] = useState<'incl' | 'excl' | 'tax'>('incl');
  const [vatVal, setVatVal] = useState(11300);
  const [vatRate, setVatRate] = useState(13);
  const vatRes = useMemo(() => calcVatTriple(vatMode, vatVal || 0, vatRate || 0), [vatMode, vatVal, vatRate]);

  const [tpBase, setTpBase] = useState(10000);
  const [tpPct, setTpPct] = useState(6);
  const tpRes = useMemo(() => calcAddTaxPoint(tpBase || 0, tpPct || 0), [tpBase, tpPct]);

  const [cmpA, setCmpA] = useState({ price: 100000, type: 'special' as 'special' | 'normal', rate: 13 });
  const [cmpB, setCmpB] = useState({ price: 92000, type: 'normal' as 'special' | 'normal', rate: 3 });
  const [cmpSur, setCmpSur] = useState(12);
  const cmpRes = useMemo(
    () => calcInvoiceCompare(cmpA.price, cmpA.type, cmpA.rate, cmpB.price, cmpB.type, cmpB.rate, cmpSur),
    [cmpA, cmpB, cmpSur],
  );

  const [vsOutIncl, setVsOutIncl] = useState(113000);
  const [vsOutRate, setVsOutRate] = useState(13);
  const [vsInIncl, setVsInIncl] = useState(67800);
  const [vsInRate, setVsInRate] = useState(13);
  const [vsUrban, setVsUrban] = useState(7);
  const [vsHalf, setVsHalf] = useState(false);
  const vsRes = useMemo(
    () => calcVatSurcharge(vsOutIncl, vsOutRate, vsInIncl, vsInRate, vsUrban, vsHalf),
    [vsOutIncl, vsOutRate, vsInIncl, vsInRate, vsUrban, vsHalf],
  );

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
    const sur = vat * 0.06; // 个人小规模减半约 6%
    const incomeAfterDed = excl <= 4000 ? Math.max(0, excl - 800) : excl * 0.8;
    const rate = incomeAfterDed <= 20000 ? 0.2 : incomeAfterDed <= 50000 ? 0.3 : 0.4;
    const qd = incomeAfterDed <= 20000 ? 0 : incomeAfterDed <= 50000 ? 2000 : 7000;
    const iit = Math.max(0, incomeAfterDed * rate - qd);
    const net = laborAmt - vat - sur - iit;
    return { vat: round2(vat), sur: round2(sur), iit: round2(iit), net: round2(net) };
  }, [laborAmt, laborVatRate]);

  // ========== 2. 金额大写与 Excel 批量 ==========
  const [rmbNum, setRmbNum] = useState('128560.50');
  const rmbUpper = useMemo(() => toRmbUpper(Number(rmbNum.replace(/,/g, ''))), [rmbNum]);
  const [checkUpper, setCheckUpper] = useState('');
  const [xlsPath, setXlsPath] = useState('');
  const [xlsCols, setXlsCols] = useState<{ index: number; name: string }[]>([]);
  const [xlsColIdx, setXlsColIdx] = useState(1);
  const [xlsOut, setXlsOut] = useState('');

  // ========== 3. 报价、利润与招投标 ==========
  const [cost, setCost] = useState(8000);
  const [marginPct, setMarginPct] = useState(25);
  const quotePrice = useMemo(() => (marginPct < 100 ? round2(cost / (1 - marginPct / 100)) : 0), [cost, marginPct]);
  const [ctrlPrice, setCtrlPrice] = useState(500000);
  const [downPct, setDownPct] = useState(8.5);
  const [disc1, setDisc1] = useState(90);
  const [disc2, setDisc2] = useState(95);

  // ========== 4. 违约金与分期 ==========
  const [ovBase, setOvBase] = useState(200000);
  const [ovDays, setOvDays] = useState(30);
  const [ovDailyTenK, setOvDailyTenK] = useState(5); // 日万分之五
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

  // ========== 6. 工期、换算、身份证与符号 ==========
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
      {/* 顶部子标签 */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0 flex-wrap">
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
        {toast && <span className="text-xs text-emerald-600 font-medium">{toast}</span>}
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-5xl mx-auto space-y-4 text-xs">
          {/* ================= 1. 发票与税点实战速算 ================= */}
          {tab === 'tax' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* 卡片 1：增值税价税三向反推 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm flex items-center gap-1.5 text-ocean-700 dark:text-blue-300">
                  <BadgePercent className="w-4 h-4" /> 1. 增值税价税三向反推
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      ['incl', '已知含税总价'],
                      ['excl', '已知不含税价'],
                      ['tax', '已知税额'],
                    ] as const
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      onClick={() => setVatMode(m)}
                      className={`px-2.5 py-1 rounded-md border ${vatMode === m ? 'border-ocean-600 bg-ocean-50 dark:bg-ocean-600/20 text-ocean-700 font-medium' : 'border-slate-200 dark:border-slate-700'}`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-slate-500 block mb-1">输入金额（元）</label>
                    <input type="number" value={vatVal} onChange={(e) => setVatVal(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  </div>
                  <div>
                    <label className="text-slate-500 block mb-1">税率（%）</label>
                    <input type="number" step="0.5" value={vatRate} onChange={(e) => setVatRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {QUICK_RATES.map((r) => (
                    <button key={r} onClick={() => setVatRate(r)} className={`px-2 py-0.5 rounded text-[11px] border ${vatRate === r ? 'bg-ocean-600 text-white border-ocean-600' : 'border-slate-200 dark:border-slate-700'}`}>
                      {r}%
                    </button>
                  ))}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1.5">
                  <div className="flex justify-between"><span>价税合计（含税）：</span><b className="font-mono text-ocean-600 text-sm">¥ {vatRes.incl.toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>不含税金额：</span><b className="font-mono">¥ {vatRes.excl.toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>增值税额：</span><b className="font-mono text-amber-600">¥ {vatRes.tax.toLocaleString()}</b></div>
                  <div className="pt-1 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="truncate text-slate-600 dark:text-slate-300">大写：{vatRes.upper}</span>
                    <button onClick={() => copy(`含税 ${vatRes.incl} 元（不含税 ${vatRes.excl} 元，税率 ${vatRate}%，税额 ${vatRes.tax} 元，大写：${vatRes.upper}）`, '已复制价税明细')} className="text-ocean-600 hover:underline shrink-0 flex items-center gap-0.5"><Copy className="w-3 h-3" /> 复制</button>
                  </div>
                </div>
              </div>

              {/* 卡片 2：开票加税点双算法对比 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm text-ocean-700 dark:text-blue-300">2. 开票“加税点”与实收反推（防算错吃亏）</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-slate-500 block mb-1">未税底价 / 目标到手（元）</label>
                    <input type="number" value={tpBase} onChange={(e) => setTpBase(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  </div>
                  <div>
                    <label className="text-slate-500 block mb-1">约定税点（%）</label>
                    <input type="number" step="0.5" value={tpPct} onChange={(e) => setTpPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900 space-y-1">
                    <div className="font-semibold text-blue-700 dark:text-blue-300">方式 A：外加税点</div>
                    <div className="text-[11px] text-slate-500">底价 × (1 + {tpPct}%)</div>
                    <div className="font-mono text-sm font-bold">¥ {tpRes.outerTotal.toLocaleString()}</div>
                    <div className="text-[11px] text-slate-500">加收税费：¥ {tpRes.outerFee.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900 space-y-1">
                    <div className="font-semibold text-emerald-700 dark:text-emerald-300">方式 B：内扣保实收</div>
                    <div className="text-[11px] text-slate-500">底价 ÷ (1 - {tpPct}%)</div>
                    <div className="font-mono text-sm font-bold">¥ {tpRes.innerTotal.toLocaleString()}</div>
                    <div className="text-[11px] text-slate-500">加收税费：¥ {tpRes.innerFee.toLocaleString()}</div>
                  </div>
                </div>
                <div className="text-[11px] text-amber-600">
                  两种谈法差额：<b>¥ {tpRes.diff.toLocaleString()}</b>（若开票平台按含税总额扣点，需按“方式 B”报价才保住净到手 ¥{tpBase.toLocaleString()}）
                </div>
              </div>

              {/* 卡片 3：专票 vs 普票采购真实净成本比价 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm text-ocean-700 dark:text-blue-300">3. 专票 vs 普票采购比价决策器（一般纳税人）</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1.5">
                    <div className="font-semibold">供应商 A</div>
                    <input type="number" value={cmpA.price} onChange={(e) => setCmpA({ ...cmpA, price: Number(e.target.value) })} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" placeholder="含税报价" />
                    <div className="flex gap-1">
                      <select value={cmpA.type} onChange={(e) => setCmpA({ ...cmpA, type: e.target.value as 'special' | 'normal' })} className="flex-1 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                        <option value="special">专票（可抵扣）</option>
                        <option value="normal">普票（不可抵）</option>
                      </select>
                      <input type="number" value={cmpA.rate} onChange={(e) => setCmpA({ ...cmpA, rate: Number(e.target.value) })} className="w-16 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                      <span className="self-center">%</span>
                    </div>
                    <div className="text-[11px] text-slate-500">可抵税 ¥{cmpRes.a.deductVat} · 净成本 <b className="text-slate-900 dark:text-white">¥{cmpRes.a.netCost.toLocaleString()}</b></div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1.5">
                    <div className="font-semibold">供应商 B</div>
                    <input type="number" value={cmpB.price} onChange={(e) => setCmpB({ ...cmpB, price: Number(e.target.value) })} className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" placeholder="含税报价" />
                    <div className="flex gap-1">
                      <select value={cmpB.type} onChange={(e) => setCmpB({ ...cmpB, type: e.target.value as 'special' | 'normal' })} className="flex-1 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                        <option value="special">专票（可抵扣）</option>
                        <option value="normal">普票（不可抵）</option>
                      </select>
                      <input type="number" value={cmpB.rate} onChange={(e) => setCmpB({ ...cmpB, rate: Number(e.target.value) })} className="w-16 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                      <span className="self-center">%</span>
                    </div>
                    <div className="text-[11px] text-slate-500">可抵税 ¥{cmpRes.b.deductVat} · 净成本 <b className="text-slate-900 dark:text-white">¥{cmpRes.b.netCost.toLocaleString()}</b></div>
                  </div>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {cmpRes.winner === 'TIE' ? '两家真实采购净成本完全持平' : `结论：选「供应商 ${cmpRes.winner}」更划算，真实净省 ¥ ${cmpRes.save.toLocaleString()}`}
                  </span>
                  <label className="flex items-center gap-1 text-[11px] text-slate-500">
                    附加税
                    <input type="number" value={cmpSur} onChange={(e) => setCmpSur(Number(e.target.value))} className="w-12 px-1 py-0.5 rounded border bg-white dark:bg-slate-950 font-mono" />%
                  </label>
                </div>
              </div>

              {/* 卡片 4：应交增值税与附加税速算 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm text-ocean-700 dark:text-blue-300">4. 应交增值税与附加税速算</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-slate-500 block mb-1">销项含税额 / 税率%</label>
                    <div className="flex gap-1">
                      <input type="number" value={vsOutIncl} onChange={(e) => setVsOutIncl(Number(e.target.value))} className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                      <input type="number" value={vsOutRate} onChange={(e) => setVsOutRate(Number(e.target.value))} className="w-14 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                    </div>
                  </div>
                  <div>
                    <label className="text-slate-500 block mb-1">进项专票额 / 税率%</label>
                    <div className="flex gap-1">
                      <input type="number" value={vsInIncl} onChange={(e) => setVsInIncl(Number(e.target.value))} className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                      <input type="number" value={vsInRate} onChange={(e) => setVsInRate(Number(e.target.value))} className="w-14 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1">
                    城建税：
                    <select value={vsUrban} onChange={(e) => setVsUrban(Number(e.target.value))} className="px-1.5 py-0.5 rounded border bg-white dark:bg-slate-950">
                      <option value={7}>市区 7%</option>
                      <option value={5}>县城/镇 5%</option>
                      <option value={1}>其他 1%</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={vsHalf} onChange={(e) => setVsHalf(e.target.checked)} />
                    小规模“六税两费”减半优惠
                  </label>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 grid grid-cols-2 gap-1.5">
                  <div>销项税：<b>¥{vsRes.outVat}</b></div>
                  <div>进项税：<b>¥{vsRes.inVat}</b></div>
                  <div>应交增值税：<b className="text-ocean-600">¥{vsRes.payableVat}</b></div>
                  <div>附加税合计：<b>¥{vsRes.totalSurcharge}</b>（城{vsRes.urban}+教{vsRes.edu}+地{vsRes.localEdu}）</div>
                  <div className="col-span-2 pt-1 border-t border-slate-200 dark:border-slate-800 flex justify-between">
                    <span>税费总计：<b className="text-amber-600">¥ {vsRes.totalTax.toLocaleString()}</b></span>
                    <span>综合税负率：<b>{vsRes.burdenRate}%</b></span>
                  </div>
                </div>
              </div>

              {/* 卡片 5：开票防尾差拆分 & 不含税单价反算 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm text-ocean-700 dark:text-blue-300">5. 开票限额防尾差拆票 & 单价反算</div>
                <div className="grid grid-cols-4 gap-2">
                  <div><label className="text-slate-500 block mb-1">合同含税总额</label><input type="number" value={spTotal} onChange={(e) => setSpTotal(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">税率%</label><input type="number" value={spRate} onChange={(e) => setSpRate(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">单张未税限额</label><input type="number" value={spLimit} onChange={(e) => setSpLimit(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">商品数量</label><input type="number" value={spQty} onChange={(e) => setSpQty(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 flex items-center justify-between">
                  <span>高精度不含税单价：<b className="font-mono text-ocean-700 dark:text-blue-300">{unitExclPrecise}</b> 元（消除开票 1 分钱尾差）</span>
                  <button onClick={() => copy(String(unitExclPrecise), '已复制单价')} className="text-ocean-600 hover:underline">复制</button>
                </div>
                <div className="max-h-32 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/60"><tr><th className="p-1.5">张次</th><th className="p-1.5">含税金额</th><th className="p-1.5">不含税金额</th><th className="p-1.5">税额</th></tr></thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {splitList.map((row) => (
                        <tr key={row.index}><td className="p-1.5">第 {row.index} 张</td><td className="p-1.5">¥{row.incl}</td><td className="p-1.5">¥{row.excl}</td><td className="p-1.5">¥{row.tax}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 卡片 6：个人代开发票 / 劳务报酬税费 */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm text-ocean-700 dark:text-blue-300">6. 个人代开发票 / 劳务报酬税费速算</div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="text-slate-500 block mb-1">含税代开总额（元）</label><input type="number" value={laborAmt} onChange={(e) => setLaborAmt(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">代开增值税率（%）</label><input type="number" value={laborVatRate} onChange={(e) => setLaborVatRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1.5">
                  <div className="flex justify-between"><span>增值税（{laborVatRate}%）：</span><b className="font-mono">¥ {laborRes.vat}</b></div>
                  <div className="flex justify-between"><span>附加税（减半约 6%）：</span><b className="font-mono">¥ {laborRes.sur}</b></div>
                  <div className="flex justify-between"><span>预扣劳务报酬个税：</span><b className="font-mono text-amber-600">¥ {laborRes.iit}</b></div>
                  <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-800"><span>预计实际到手：</span><b className="font-mono text-emerald-600 text-sm">¥ {laborRes.net.toLocaleString()}</b></div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 2. 金额大写与 Excel 批量 ================= */}
          {tab === 'rmb' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">人民币数字 ↔ 规范中文大写 & 大小写一致性核对</div>
                <div className="flex items-center gap-2">
                  <input value={rmbNum} onChange={(e) => setRmbNum(e.target.value)} placeholder="输入数字金额，如 128560.50" className="w-64 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm" />
                  <div className="flex-1 p-2.5 rounded-lg bg-ocean-50 dark:bg-ocean-600/20 text-ocean-800 dark:text-blue-200 font-bold text-sm flex items-center justify-between">
                    <span>{rmbUpper}</span>
                    <button onClick={() => copy(rmbUpper, '已复制中文大写')} className="text-xs px-2.5 py-1 rounded bg-ocean-600 text-white font-normal flex items-center gap-1"><Copy className="w-3 h-3" /> 复制</button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input value={checkUpper} onChange={(e) => setCheckUpper(e.target.value)} placeholder="粘贴合同里的大写金额，实时核验是否一致..." className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                  {checkUpper.trim() && (
                    <span className={`px-3 py-1.5 rounded-lg font-medium ${checkUpper.trim() === rmbUpper ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                      {checkUpper.trim() === rmbUpper ? '核对一致 ✓' : '不一致 ✗'}
                    </span>
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">Excel 指定金额列一键批量生成「人民币中文大写」列</div>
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
                      {xlsCols.map((c) => (
                        <option key={c.index} value={c.index}>金额列：{c.name}（第 {c.index} 列）</option>
                      ))}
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
                      setXlsOut(r.output_path);
                      setToast(`批量转换成功（${r.converted} 行）`);
                    }}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-300 text-white font-medium"
                  >
                    一键生成含大写 Excel
                  </button>
                  {xlsOut && (
                    <button onClick={() => coreApi.openFolder(xlsOut)} className="text-ocean-600 hover:underline flex items-center gap-1"><FolderOpen className="w-3.5 h-3.5" /> 打开输出</button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= 3. 报价、利润与招投标 ================= */}
          {tab === 'quote' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">成本与目标毛利率反推报价</div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="text-slate-500 block mb-1">采购/项目成本（元）</label><input type="number" value={cost} onChange={(e) => setCost(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">目标毛利率（%）</label><input type="number" value={marginPct} onChange={(e) => setMarginPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>建议对外报价：</span><b className="font-mono text-ocean-600 text-sm">¥ {quotePrice.toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>毛利润额：</span><b className="font-mono text-emerald-600">¥ {round2(quotePrice - cost).toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>成本加成率：</span><b className="font-mono">{cost > 0 ? round2(((quotePrice - cost) / cost) * 100) : 0}%</b></div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">招投标下浮率 & 多级折上折速算</div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="text-slate-500 block mb-1">招标控制价（元）</label><input type="number" value={ctrlPrice} onChange={(e) => setCtrlPrice(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">下浮率（%）</label><input type="number" step="0.1" value={downPct} onChange={(e) => setDownPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 flex justify-between">
                  <span>下浮后投标价：</span>
                  <b className="font-mono text-ocean-600">¥ {round2(ctrlPrice * (1 - downPct / 100)).toLocaleString()}</b>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div><label className="text-slate-500 block mb-1">第一道折扣（如 90=9折）</label><input type="number" value={disc1} onChange={(e) => setDisc1(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">第二道折扣（如 95=95折）</label><input type="number" value={disc2} onChange={(e) => setDisc2(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="text-slate-600 dark:text-slate-300">折上折综合折扣：<b>{round2((disc1 * disc2) / 1000)} 折</b>（总让利 {round2(100 - (disc1 * disc2) / 100)}%）</div>
              </div>
            </div>
          )}

          {/* ================= 4. 违约金与分期 ================= */}
          {tab === 'interest' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">合同逾期违约金速算</div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className="text-slate-500 block mb-1">逾期本金（元）</label><input type="number" value={ovBase} onChange={(e) => setOvBase(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">逾期天数</label><input type="number" value={ovDays} onChange={(e) => setOvDays(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">日违约率（万分之）</label><input type="number" step="0.5" value={ovDailyTenK} onChange={(e) => setOvDailyTenK(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>违约金总额：</span><b className="font-mono text-amber-600 text-sm">¥ {round2(ovBase * (ovDailyTenK / 10000) * ovDays).toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>折合年化利率：</span><b className="font-mono">{round2((ovDailyTenK / 10000) * 365 * 100)}%</b></div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">等额本息 vs 等额本金分期对比</div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className="text-slate-500 block mb-1">本金（元）</label><input type="number" value={loanP} onChange={(e) => setLoanP(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">年利率（%）</label><input type="number" step="0.1" value={loanRate} onChange={(e) => setLoanRate(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">期数（月）</label><input type="number" value={loanMonths} onChange={(e) => setLoanMonths(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>等额本息（每月固定）：</span><b className="font-mono">¥{loanRes.emiMonthly} / 总息 ¥{loanRes.emiInterest.toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>等额本金（首月→末月）：</span><b className="font-mono">¥{loanRes.epFirst} → ¥{loanRes.epLast} / 总息 ¥{loanRes.epInterest.toLocaleString()}</b></div>
                  <div className="text-emerald-600 font-medium">等额本金比等额本息少付利息：¥ {loanRes.interestDiff.toLocaleString()}</div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 5. 个税与年终奖 ================= */}
          {tab === 'salary' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">月薪税后到手速算</div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className="text-slate-500 block mb-1">税前月薪</label><input type="number" value={monthGross} onChange={(e) => setMonthGross(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">五险一金个人</label><input type="number" value={socialDed} onChange={(e) => setSocialDed(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                  <div><label className="text-slate-500 block mb-1">专项附加扣除</label><input type="number" value={specialDed} onChange={(e) => setSpecialDed(Number(e.target.value))} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" /></div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>月均应缴个税：</span><b className="font-mono text-amber-600">¥ {monthTaxAvg}</b></div>
                  <div className="flex justify-between"><span>预计月均税后到手：</span><b className="font-mono text-emerald-600 text-sm">¥ {monthNet.toLocaleString()}</b></div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">年终奖计税最优方案对比</div>
                <div>
                  <label className="text-slate-500 block mb-1">年终奖总额（元，结合左侧年薪自动测算）</label>
                  <input type="number" value={bonusAmt} onChange={(e) => setBonusAmt(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded border bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
                  <div className="flex justify-between"><span>方案 1：单独计税（全年总税）：</span><b className="font-mono">¥ {bonusRes.separateTotal.toLocaleString()}</b></div>
                  <div className="flex justify-between"><span>方案 2：并入综合所得（全年总税）：</span><b className="font-mono">¥ {bonusRes.mergedTotal.toLocaleString()}</b></div>
                  <div className="text-emerald-600 font-semibold pt-1">
                    推荐：{bonusRes.best === 'separate' ? '单独计税' : '并入综合所得'}（预计节税 ¥ {bonusRes.save.toLocaleString()}）
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 6. 工期、换算、身份证与公文符号 ================= */}
          {tab === 'date_unit' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">日期相隔天数 & 合同账期推算</div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="text-slate-500 block mb-1">起始日期</label><input type="date" value={dStart} onChange={(e) => setDStart(e.target.value)} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950" /></div>
                  <div><label className="text-slate-500 block mb-1">结束日期</label><input type="date" value={dEnd} onChange={(e) => setDEnd(e.target.value)} className="w-full px-2 py-1 rounded border bg-white dark:bg-slate-950" /></div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 flex justify-between">
                  <span>自然日：<b>{dateDiff.naturalDays} 天</b></span>
                  <span>工作日（去周末）：<b className="text-ocean-600">{dateDiff.workDays} 天</b></span>
                </div>
                <div className="flex items-center gap-2">
                  <span>从起始日顺延</span>
                  <input type="number" value={dAdd} onChange={(e) => setDAdd(Number(e.target.value))} className="w-16 px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />
                  <label className="flex items-center gap-1"><input type="checkbox" checked={dWorkOnly} onChange={(e) => setDWorkOnly(e.target.checked)} /> 仅算工作日</label>
                  <span className="ml-auto font-mono font-bold text-emerald-600">→ {dateTarget}</span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="font-bold text-sm">常用面积换算 & 公文符号一键复制</div>
                <div className="flex items-center gap-2">
                  <input type="number" value={areaSqm} onChange={(e) => setAreaSqm(Number(e.target.value))} className="w-28 px-2 py-1 rounded border bg-white dark:bg-slate-950 font-mono" />
                  <span>㎡ = <b>{round2(areaSqm / 666.6667)}</b> 亩 = <b>{(areaSqm / 10000).toFixed(4)}</b> 公顷</span>
                </div>
                <div className="text-[11px] text-slate-400">纸张速查：A4 (210×297mm / 2480×3508px@300DPI) · A3 (297×420mm) · A5 (148×210mm)</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {DOC_SYMBOLS.map((s) => (
                    <button key={s} onClick={() => copy(s, '已复制符号')} className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-ocean-50 hover:border-ocean-500 font-medium">
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="col-span-2 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="font-bold text-sm">18 位身份证号批量合规校验与年龄/性别提取</div>
                <div className="flex gap-2">
                  <textarea rows={2} value={idInput} onChange={(e) => setIdInput(e.target.value)} placeholder="每行一个 18 位身份证号，点击右侧批量校验..." className="flex-1 p-2 rounded-lg border bg-white dark:bg-slate-950 font-mono" />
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
      </div>
    </div>
  );
};
