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
from openpyxl import load_workbook
from pydantic import BaseModel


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

    return router
