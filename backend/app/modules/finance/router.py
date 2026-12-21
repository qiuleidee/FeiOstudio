"""
FeiOStudio 财税速算后端支持路由 (/api/finance)
提供：
  - Excel 金额列一键批量生成规范人民币中文大写列
  - 身份证号批量合规校验与出生日期/性别/年龄提取
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from pydantic import BaseModel, Field


_CN_NUM = "零壹贰叁肆伍陆柒捌玖"
_CN_UNIT = ["", "拾", "佰", "仟"]
_CN_BIG = ["", "万", "亿", "兆"]


def number_to_rmb_upper(val: float | int | str | Decimal) -> str:
    """将金额精确转换为规范人民币中文大写（精确到分）。"""
    d = Decimal(str(val).replace(",", "").strip()).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    neg = d < 0
    if neg:
        d = -d
    cents_total = int(d * 100)
    if cents_total == 0:
        return "零元整"
    integer = cents_total // 100
    jiao = (cents_total // 10) % 10
    fen = cents_total % 10

    parts: list[str] = []
    if integer > 0:
        groups: list[int] = []
        n = integer
        while n > 0:
            groups.append(n % 10000)
            n //= 10000
        need_zero = False
        for g_idx in range(len(groups) - 1, -1, -1):
            g = groups[g_idx]
            if g == 0:
                need_zero = True
                continue
            if need_zero and parts:
                parts.append("零")
            need_zero = False
            g_str = ""
            zero_flag = False
            for pos in range(3, -1, -1):
                digit = (g // (10**pos)) % 10
                if digit == 0:
                    if g_str:
                        zero_flag = True
                else:
                    if zero_flag:
                        g_str += "零"
                        zero_flag = False
                    g_str += _CN_NUM[digit] + _CN_UNIT[pos]
            if g < 1000 and parts and not parts[-1].endswith("零"):
                parts.append("零")
            parts.append(g_str + _CN_BIG[g_idx])
        parts.append("元")

    if jiao == 0 and fen == 0:
        parts.append("整")
    else:
        if integer > 0 and jiao == 0:
            parts.append("零")
        if jiao > 0:
            parts.append(_CN_NUM[jiao] + "角")
        if fen > 0:
            parts.append(_CN_NUM[fen] + "分")
        else:
            parts.append("整")
    return ("负" if neg else "") + "".join(parts)


def validate_idcard(code: str) -> dict:
    s = (code or "").strip().upper()
    if len(s) != 18 or not s[:17].isdigit() or s[17] not in "0123456789X":
        return {"idcard": s, "valid": False, "reason": "长度或字符格式不符合 18 位身份证号"}
    weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
    check_map = "10X98765432"
    chk = check_map[sum(int(s[i]) * weights[i] for i in range(17)) % 11]
    if chk != s[17]:
        return {"idcard": s, "valid": False, "reason": f"校验码错误（应为 {chk}）"}
    try:
        birth = date(int(s[6:10]), int(s[10:12]), int(s[12:14]))
    except ValueError:
        return {"idcard": s, "valid": False, "reason": "出生日期非法"}
    today = date.today()
    age = today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))
    gender = "男" if int(s[16]) % 2 == 1 else "女"
    return {"idcard": s, "valid": True, "birth": birth.isoformat(), "age": age, "gender": gender, "reason": "校验通过"}


class ExcelColsReq(BaseModel):
    path: str


class ExcelRmbReq(BaseModel):
    path: str
    sheet_name: Optional[str] = None
    column_index: int = 1  # 1-based
    header_row: int = 1
    output_dir: str = ""


class IdCardBatchReq(BaseModel):
    codes: list[str]


class SplitInvoiceItem(BaseModel):
    index: int
    incl: float
    excl: float
    tax: float


class ExportSplitInvoicesReq(BaseModel):
    title: str = "开票指令单"
    rate_pct: float = 13.0
    total_incl: float
    items: list[SplitInvoiceItem]
    output_dir: str = ""


class QuoteLineItem(BaseModel):
    name: str
    qty: float = 1.0
    cost_unit: float = 0.0
    sale_unit_incl: float = 0.0
    rate_pct: float = 13.0


class ExportQuoteReq(BaseModel):
    title: str = "商务报价测算表"
    items: list[QuoteLineItem]
    output_dir: str = ""


class ExcelVatSplitReq(BaseModel):
    path: str
    sheet_name: Optional[str] = None
    column_index: int = 1
    header_row: int = 1
    rate_pct: float = 13.0
    source_is_incl: bool = True
    output_dir: str = ""


def _safe_xlsx(out_dir: Path, stem: str) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    p = out_dir / f"{stem}.xlsx"
    c = 1
    while p.exists():
        p = out_dir / f"{stem}({c}).xlsx"
        c += 1
    return p


def register_finance_routes() -> APIRouter:
    router = APIRouter(prefix="/api/finance", tags=["财税与办公速算"])

    @router.post("/excel-columns")
    def excel_columns(req: ExcelColsReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="Excel 文件不存在")
        wb = load_workbook(str(p), read_only=True, data_only=True)
        try:
            sheets = wb.sheetnames
            ws = wb[sheets[0]]
            first_row = next(ws.iter_rows(min_row=1, max_row=1, values_only=True), ())
            cols = [{"index": idx + 1, "name": str(val or f"第{idx + 1}列")} for idx, val in enumerate(first_row)]
            return {"ok": True, "sheets": sheets, "columns": cols}
        finally:
            wb.close()

    @router.post("/excel-rmb-upper")
    def excel_rmb_upper(req: ExcelRmbReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="Excel 文件不存在")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        out_dir.mkdir(parents=True, exist_ok=True)
        out_p = out_dir / f"{p.stem}_含大写.xlsx"
        c = 1
        while out_p.exists():
            out_p = out_dir / f"{p.stem}_含大写({c}).xlsx"
            c += 1

        wb = load_workbook(str(p))
        try:
            ws = wb[req.sheet_name] if (req.sheet_name and req.sheet_name in wb.sheetnames) else wb.active
            target_col = ws.max_column + 1
            ws.cell(row=req.header_row, column=target_col, value="人民币中文大写")
            converted = 0
            for r in range(req.header_row + 1, ws.max_row + 1):
                val = ws.cell(row=r, column=req.column_index).value
                if val is None or str(val).strip() == "":
                    continue
                try:
                    ws.cell(row=r, column=target_col, value=number_to_rmb_upper(val))
                    converted += 1
                except Exception:
                    ws.cell(row=r, column=target_col, value="（非有效数字）")
            wb.save(str(out_p))
        finally:
            wb.close()
        return {"ok": True, "output_path": str(out_p), "converted": converted}

    @router.post("/idcard-batch")
    def idcard_batch(req: IdCardBatchReq):
        items = [validate_idcard(c) for c in req.codes if c.strip()]
        valid_cnt = sum(1 for x in items if x["valid"])
        return {"ok": True, "total": len(items), "valid_count": valid_cnt, "items": items}

    @router.post("/export-split-invoices")
    def export_split_invoices(req: ExportSplitInvoicesReq):
        if not req.items:
            raise HTTPException(status_code=400, detail="拆票明细不能为空")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else (Path.home() / "Desktop")
        out_p = _safe_xlsx(out_dir, f"{req.title or '开票指令单'}_{date.today():%Y%m%d}")
        wb = Workbook()
        ws = wb.active
        ws.title = "开票指令单"
        ws.append([f"{req.title}（税率 {req.rate_pct}% · 合同含税总额 ¥{req.total_incl:,.2f} · 大写：{number_to_rmb_upper(req.total_incl)}）"])
        ws.merge_cells("A1:E1")
        ws["A1"].font = Font(bold=True, size=12)
        ws.append(["张次", "含税金额（元）", "不含税金额（元）", "税额（元）", "含税金额中文大写"])
        fill = PatternFill("solid", fgColor="DBEAFE")
        for cell in ws[2]:
            cell.font = Font(bold=True)
            cell.fill = fill
            cell.alignment = Alignment(horizontal="center")
        sum_incl = sum_excl = sum_tax = 0.0
        for it in req.items:
            sum_incl += it.incl
            sum_excl += it.excl
            sum_tax += it.tax
            ws.append([f"第 {it.index} 张", round(it.incl, 2), round(it.excl, 2), round(it.tax, 2), number_to_rmb_upper(it.incl)])
        ws.append(["合计", round(sum_incl, 2), round(sum_excl, 2), round(sum_tax, 2), number_to_rmb_upper(sum_incl)])
        for cell in ws[ws.max_row]:
            cell.font = Font(bold=True)
        for col, w in (("A", 12), ("B", 18), ("C", 18), ("D", 16), ("E", 34)):
            ws.column_dimensions[col].width = w
        wb.save(str(out_p))
        return {"ok": True, "output_path": str(out_p), "count": len(req.items)}

    @router.post("/export-quote-sheet")
    def export_quote_sheet(req: ExportQuoteReq):
        if not req.items:
            raise HTTPException(status_code=400, detail="报价条目不能为空")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else (Path.home() / "Desktop")
        out_p = _safe_xlsx(out_dir, f"{req.title or '商务报价测算表'}_{date.today():%Y%m%d}")
        wb = Workbook()
        ws = wb.active
        ws.title = "商务报价测算"
        ws.append(["序号", "品名/服务项", "数量", "成本单价", "成本小计", "含税单价", "税率%", "含税小计", "不含税小计", "税额", "毛利额", "毛利率%"])
        fill = PatternFill("solid", fgColor="E2E8F0")
        for cell in ws[1]:
            cell.font = Font(bold=True)
            cell.fill = fill
        tot_cost = tot_incl = tot_excl = tot_tax = 0.0
        for idx, it in enumerate(req.items, 1):
            c_sub = round(it.qty * it.cost_unit, 2)
            s_incl = round(it.qty * it.sale_unit_incl, 2)
            r = max(0.0, it.rate_pct) / 100.0
            s_excl = round(s_incl / (1.0 + r), 2) if r > 0 else s_incl
            tax = round(s_incl - s_excl, 2)
            profit = round(s_excl - c_sub, 2)
            margin = round((profit / s_excl) * 100, 2) if s_excl > 0 else 0.0
            tot_cost += c_sub
            tot_incl += s_incl
            tot_excl += s_excl
            tot_tax += tax
            ws.append([idx, it.name, it.qty, it.cost_unit, c_sub, it.sale_unit_incl, it.rate_pct, s_incl, s_excl, tax, profit, margin])
        tot_profit = round(tot_excl - tot_cost, 2)
        tot_margin = round((tot_profit / tot_excl) * 100, 2) if tot_excl > 0 else 0.0
        ws.append(["合计", number_to_rmb_upper(tot_incl), "", "", round(tot_cost, 2), "", "", round(tot_incl, 2), round(tot_excl, 2), round(tot_tax, 2), tot_profit, tot_margin])
        for cell in ws[ws.max_row]:
            cell.font = Font(bold=True)
        for col, w in (("A", 8), ("B", 24), ("C", 10), ("D", 12), ("E", 14), ("F", 12), ("G", 8), ("H", 14), ("I", 14), ("J", 12), ("K", 12), ("L", 10)):
            ws.column_dimensions[col].width = w
        wb.save(str(out_p))
        return {"ok": True, "output_path": str(out_p), "total_incl": round(tot_incl, 2), "total_profit": tot_profit}

    @router.post("/excel-vat-split")
    def excel_vat_split(req: ExcelVatSplitReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="Excel 文件不存在")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        out_p = _safe_xlsx(out_dir, f"{p.stem}_价税拆算")
        wb = load_workbook(str(p))
        try:
            ws = wb[req.sheet_name] if (req.sheet_name and req.sheet_name in wb.sheetnames) else wb.active
            c1, c2, c3 = ws.max_column + 1, ws.max_column + 2, ws.max_column + 3
            ws.cell(req.header_row, c1, "不含税金额" if req.source_is_incl else "含税金额")
            ws.cell(req.header_row, c2, f"税额({req.rate_pct}%)")
            ws.cell(req.header_row, c3, "含税中文大写")
            r = max(0.0, req.rate_pct) / 100.0
            converted = 0
            for row_i in range(req.header_row + 1, ws.max_row + 1):
                raw = ws.cell(row_i, req.column_index).value
                if raw is None or str(raw).strip() == "":
                    continue
                try:
                    v = float(str(raw).replace(",", "").strip())
                    if req.source_is_incl:
                        excl = round(v / (1 + r), 2) if r > 0 else round(v, 2)
                        tax = round(v - excl, 2)
                        incl = round(v, 2)
                        ws.cell(row_i, c1, excl)
                    else:
                        tax = round(v * r, 2)
                        incl = round(v + tax, 2)
                        ws.cell(row_i, c1, incl)
                    ws.cell(row_i, c2, tax)
                    ws.cell(row_i, c3, number_to_rmb_upper(incl))
                    converted += 1
                except Exception:
                    ws.cell(row_i, c1, "（非有效数字）")
            wb.save(str(out_p))
        finally:
            wb.close()
        return {"ok": True, "output_path": str(out_p), "converted": converted}

    return router
