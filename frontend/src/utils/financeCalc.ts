/**
 * 飞鸥办公助手 — 财税与办公即时速算引擎（纯本地零延迟计算）
 */

const CN_NUM = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_UNIT = ['', '拾', '佰', '仟'];
const CN_BIG = ['', '万', '亿', '兆'];

export function toRmbUpper(amount: number): string {
  if (!Number.isFinite(amount)) return '请输入有效金额';
  const neg = amount < 0;
  const centsTotal = Math.round(Math.abs(amount) * 100);
  if (centsTotal === 0) return '零元整';
  const integer = Math.floor(centsTotal / 100);
  const jiao = Math.floor(centsTotal / 10) % 10;
  const fen = centsTotal % 10;

  const parts: string[] = [];
  if (integer > 0) {
    const groups: number[] = [];
    let n = integer;
    while (n > 0) {
      groups.push(n % 10000);
      n = Math.floor(n / 10000);
    }
    let needZero = false;
    for (let gi = groups.length - 1; gi >= 0; gi--) {
      const g = groups[gi];
      if (g === 0) {
        needZero = true;
        continue;
      }
      if (needZero && parts.length > 0) parts.push('零');
      needZero = false;
      let gStr = '';
      let zf = false;
      for (let pos = 3; pos >= 0; pos--) {
        const d = Math.floor(g / 10 ** pos) % 10;
        if (d === 0) {
          if (gStr) zf = true;
        } else {
          if (zf) {
            gStr += '零';
            zf = false;
          }
          gStr += CN_NUM[d] + CN_UNIT[pos];
        }
      }
      if (g < 1000 && parts.length > 0 && !parts[parts.length - 1].endsWith('零')) parts.push('零');
      parts.push(gStr + CN_BIG[gi]);
    }
    parts.push('元');
  }
  if (jiao === 0 && fen === 0) {
    parts.push('整');
  } else {
    if (integer > 0 && jiao === 0) parts.push('零');
    if (jiao > 0) parts.push(CN_NUM[jiao] + '角');
    if (fen > 0) parts.push(CN_NUM[fen] + '分');
    else parts.push('整');
  }
  return (neg ? '负' : '') + parts.join('');
}

export function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/** 1. 增值税价税三向反推 */
export function calcVatTriple(mode: 'incl' | 'excl' | 'tax', value: number, ratePct: number) {
  const r = Math.max(0, ratePct) / 100;
  let incl = 0;
  let excl = 0;
  let tax = 0;
  if (mode === 'incl') {
    incl = value;
    excl = r > 0 ? value / (1 + r) : value;
    tax = incl - excl;
  } else if (mode === 'excl') {
    excl = value;
    tax = value * r;
    incl = excl + tax;
  } else {
    tax = value;
    excl = r > 0 ? value / r : 0;
    incl = excl + tax;
  }
  return { incl: round2(incl), excl: round2(excl), tax: round2(tax), upper: toRmbUpper(round2(incl)) };
}

/** 2. 开票加税点双算法对比（外加 vs 内扣） */
export function calcAddTaxPoint(baseAmount: number, pointPct: number) {
  const p = Math.max(0, Math.min(99, pointPct)) / 100;
  const outerTotal = round2(baseAmount * (1 + p));
  const outerFee = round2(outerTotal - baseAmount);
  const innerTotal = p < 1 ? round2(baseAmount / (1 - p)) : 0;
  const innerFee = round2(innerTotal - baseAmount);
  const diff = round2(innerTotal - outerTotal);
  return { outerTotal, outerFee, innerTotal, innerFee, diff };
}

/** 3. 专票 vs 普票采购真实净成本比价（一般纳税人视角） */
export function calcInvoiceCompare(
  priceA: number,
  typeA: 'special' | 'normal',
  rateA: number,
  priceB: number,
  typeB: 'special' | 'normal',
  rateB: number,
  surchargePct = 12, // 城建7%+教育3%+地教2% = 12%
) {
  const s = Math.max(0, surchargePct) / 100;
  const evalOne = (price: number, kind: 'special' | 'normal', ratePct: number) => {
    const r = Math.max(0, ratePct) / 100;
    const deductVat = kind === 'special' && r > 0 ? (price / (1 + r)) * r : 0;
    const saveSurcharge = deductVat * s;
    const netCost = price - deductVat - saveSurcharge;
    return {
      price: round2(price),
      deductVat: round2(deductVat),
      saveSurcharge: round2(saveSurcharge),
      netCost: round2(netCost),
    };
  };
  const a = evalOne(priceA, typeA, rateA);
  const b = evalOne(priceB, typeB, rateB);
  const save = round2(Math.abs(a.netCost - b.netCost));
  const winner = a.netCost < b.netCost ? 'A' : b.netCost < a.netCost ? 'B' : 'TIE';
  return { a, b, save, winner };
}

/** 4. 应交增值税与附加税速算 */
export function calcVatSurcharge(
  outIncl: number,
  outRatePct: number,
  inIncl: number,
  inRatePct: number,
  urbanPct: number,
  halfRelief: boolean,
) {
  const outVat = outRatePct > 0 ? (outIncl / (1 + outRatePct / 100)) * (outRatePct / 100) : 0;
  const inVat = inRatePct > 0 ? (inIncl / (1 + inRatePct / 100)) * (inRatePct / 100) : 0;
  const payableVat = Math.max(0, outVat - inVat);
  const factor = halfRelief ? 0.5 : 1;
  const urban = payableVat * (urbanPct / 100) * factor;
  const edu = payableVat * 0.03 * factor;
  const localEdu = payableVat * 0.02 * factor;
  const totalSurcharge = urban + edu + localEdu;
  const totalTax = payableVat + totalSurcharge;
  const burdenRate = outIncl > 0 ? (totalTax / outIncl) * 100 : 0;
  return {
    outVat: round2(outVat),
    inVat: round2(inVat),
    payableVat: round2(payableVat),
    urban: round2(urban),
    edu: round2(edu),
    localEdu: round2(localEdu),
    totalSurcharge: round2(totalSurcharge),
    totalTax: round2(totalTax),
    burdenRate: round2(burdenRate),
  };
}

/** 5. 开票防尾差限额拆分 & 高精度不含税单价反算 */
export function calcSplitInvoices(totalIncl: number, ratePct: number, maxExclPerInvoice: number) {
  const r = Math.max(0, ratePct) / 100;
  if (totalIncl <= 0 || maxExclPerInvoice <= 0) return [];
  const maxIncl = round2(maxExclPerInvoice * (1 + r));
  const count = Math.max(1, Math.ceil(totalIncl / maxIncl));
  const list: { index: number; incl: number; excl: number; tax: number }[] = [];
  let rem = round2(totalIncl);
  for (let i = 1; i <= count; i++) {
    const curIncl = i === count ? round2(rem) : Math.min(rem, maxIncl);
    const curExcl = r > 0 ? round2(curIncl / (1 + r)) : curIncl;
    const curTax = round2(curIncl - curExcl);
    list.push({ index: i, incl: curIncl, excl: curExcl, tax: curTax });
    rem = round2(rem - curIncl);
  }
  return list;
}

/** 6. 个人所得税（综合所得年度/月度）与年终奖对比 */
const TAX_BRACKETS = [
  { max: 36000, rate: 0.03, ded: 0 },
  { max: 144000, rate: 0.1, ded: 2520 },
  { max: 300000, rate: 0.2, ded: 16920 },
  { max: 420000, rate: 0.25, ded: 31920 },
  { max: 660000, rate: 0.3, ded: 52920 },
  { max: 960000, rate: 0.35, ded: 85920 },
  { max: Infinity, rate: 0.45, ded: 181920 },
];

export function calcAnnualTax(taxableAnnual: number): number {
  if (taxableAnnual <= 0) return 0;
  const b = TAX_BRACKETS.find((x) => taxableAnnual <= x.max) || TAX_BRACKETS[TAX_BRACKETS.length - 1];
  return round2(taxableAnnual * b.rate - b.ded);
}

export function calcBonusCompare(annualSalaryTaxable: number, bonus: number) {
  const monthlyAvg = bonus / 12;
  const mb = TAX_BRACKETS.find((x) => monthlyAvg * 12 <= x.max) || TAX_BRACKETS[TAX_BRACKETS.length - 1];
  const bonusAloneTax = bonus > 0 ? round2(bonus * mb.rate - mb.ded / 12) : 0;
  const salaryTax = calcAnnualTax(annualSalaryTaxable);
  const separateTotal = round2(salaryTax + bonusAloneTax);
  const mergedTotal = calcAnnualTax(Math.max(0, annualSalaryTaxable) + Math.max(0, bonus));
  const best = separateTotal <= mergedTotal ? 'separate' : 'merged';
  return {
    separateTotal,
    bonusAloneTax,
    mergedTotal,
    best,
    save: round2(Math.abs(separateTotal - mergedTotal)),
  };
}

/** 7. 等额本息 vs 等额本金分期对比 */
export function calcLoanCompare(principal: number, annualRatePct: number, months: number) {
  const m = Math.max(1, Math.round(months));
  const mr = Math.max(0, annualRatePct) / 100 / 12;
  const emiMonthly = mr > 0 ? (principal * mr * (1 + mr) ** m) / ((1 + mr) ** m - 1) : principal / m;
  const emiTotal = emiMonthly * m;
  const emiInterest = emiTotal - principal;

  const epPrincipal = principal / m;
  const epFirst = epPrincipal + principal * mr;
  const epLast = epPrincipal + epPrincipal * mr;
  const epInterest = ((m + 1) * principal * mr) / 2;
  return {
    emiMonthly: round2(emiMonthly),
    emiInterest: round2(emiInterest),
    epFirst: round2(epFirst),
    epLast: round2(epLast),
    epInterest: round2(epInterest),
    interestDiff: round2(emiInterest - epInterest),
  };
}

/** 8. 日期自然日与工作日计算 */
export function calcDateDiff(startStr: string, endStr: string) {
  const s = new Date(startStr);
  const e = new Date(endStr);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return { naturalDays: 0, workDays: 0 };
  const dir = e >= s ? 1 : -1;
  const a = dir > 0 ? s : e;
  const b = dir > 0 ? e : s;
  const naturalDays = Math.round((b.getTime() - a.getTime()) / 86400000);
  let workDays = 0;
  const cur = new Date(a.getTime());
  for (let i = 0; i < naturalDays; i++) {
    cur.setDate(cur.getDate() + 1);
    const wd = cur.getDay();
    if (wd !== 0 && wd !== 6) workDays++;
  }
  return { naturalDays: naturalDays * dir, workDays: workDays * dir };
}

export function addDaysOrWorkdays(startStr: string, count: number, workdaysOnly: boolean): string {
  const d = new Date(startStr);
  if (Number.isNaN(d.getTime())) return '';
  if (!workdaysOnly) {
    d.setDate(d.getDate() + count);
    return d.toISOString().slice(0, 10);
  }
  const step = count >= 0 ? 1 : -1;
  let left = Math.abs(Math.round(count));
  while (left > 0) {
    d.setDate(d.getDate() + step);
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}
