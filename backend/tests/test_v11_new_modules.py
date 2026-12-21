"""
FeiOStudio v1.1.0 全量新增模块自动化回归测试：
覆盖 D1 任务历史持久化、文档工具 (C1/C2/N11/N1/N20/N21)、
财税速算 (N15)、图像工具 (N7/N13)、文件与压缩包工具 (N4/N22)。
"""
import time
import zipfile
from pathlib import Path

import fitz
from fastapi.testclient import TestClient
from openpyxl import Workbook
from PIL import Image

from app.main import create_app
from app.modules.finance.router import number_to_rmb_upper


def _make_sample_pdf(path: Path, pages: int = 2, prefix: str = "Page") -> None:
    doc = fitz.open()
    for i in range(pages):
        pg = doc.new_page(width=595, height=842)
        pg.insert_text((60, 80), f"{prefix} {i + 1} - 联系人 13812345678 金额 12500.00元", fontsize=14)
    doc.save(str(path))
    doc.close()


def _make_table_pdf(path: Path) -> None:
    doc = fitz.open()
    pg = doc.new_page(width=595, height=842)
    # 绘制 3x3 清晰网格线 + 单元格文字，确保 find_tables 准确识别
    x0, y0, cw, ch = 60, 100, 140, 32
    rows = [["品名", "数量", "金额"], ["打印机", "2", "3600"], ["碳粉盒", "5", "1250"]]
    for r in range(4):
        pg.draw_line((x0, y0 + r * ch), (x0 + 3 * cw, y0 + r * ch))
    for c in range(4):
        pg.draw_line((x0 + c * cw, y0), (x0 + c * cw, y0 + 3 * ch))
    for r, row in enumerate(rows):
        for c, val in enumerate(row):
            pg.insert_text((x0 + c * cw + 10, y0 + r * ch + 20), val, fontsize=11, fontname="china-s")
    doc.save(str(path))
    doc.close()


def test_d1_task_history_persistence(tmp_path: Path):
    data_dir = tmp_path / "persist_data"
    img = tmp_path / "p.png"
    Image.new("RGB", (300, 200), (200, 210, 220)).save(img)

    # 实例 1 跑完一个压缩任务
    c1 = TestClient(create_app(data_dir=data_dir))
    t = c1.post("/api/compress/image/start", json={"files": [str(img)], "format": "jpg", "output_dir": str(tmp_path / "o")}).json()
    for _ in range(50):
        st = c1.get(f"/api/tasks/{t['task_id']}").json()
        if st["status"] != "running":
            break
        time.sleep(0.1)
    assert st["status"] == "completed"

    # 实例 2 模拟重启软件后，仍可查到历史记录且支持按模块筛选
    c2 = TestClient(create_app(data_dir=data_dir))
    all_tasks = c2.get("/api/tasks").json()["tasks"]
    assert any(x["task_id"] == t["task_id"] for x in all_tasks)
    only_comp = c2.get("/api/tasks", params={"module": "compressor"}).json()["tasks"]
    assert len(only_comp) >= 1 and all(x["module"] == "compressor" for x in only_comp)


def test_doctools_full_suite(tmp_path: Path):
    client = TestClient(create_app(data_dir=tmp_path / "d1"))
    p1 = tmp_path / "a.pdf"
    p2 = tmp_path / "b.pdf"
    _make_sample_pdf(p1, pages=2, prefix="OldDoc")
    _make_sample_pdf(p2, pages=2, prefix="NewDoc")

    # C1: 合并 + 拆分 + 整理旋转
    m = client.post("/api/doctools/pdf/merge", json={"files": [str(p1), str(p2)], "output_name": "merged.pdf"}).json()
    assert m["ok"] and m["page_count"] == 4 and Path(m["output_path"]).exists()

    sp = client.post("/api/doctools/pdf/split", json={"path": m["output_path"], "mode": "range", "page_range": "1-2,4"}).json()
    assert sp["ok"] and sp["count"] == 1 and Path(sp["output_files"][0]).exists()

    org = client.post("/api/doctools/pdf/organize", json={"path": str(p1), "pages": [{"index": 1, "rotate": 90}, {"index": 0, "rotate": 0}]}).json()
    assert org["ok"] and org["page_count"] == 2 and Path(org["output_path"]).exists()

    # C2: 多图转 PDF + PDF 转长图
    i1 = tmp_path / "i1.png"
    i2 = tmp_path / "i2.png"
    Image.new("RGB", (600, 400), (240, 220, 200)).save(i1)
    Image.new("RGB", (600, 400), (200, 220, 240)).save(i2)
    i2p = client.post("/api/doctools/convert/images-to-pdf", json={"files": [str(i1), str(i2)], "page_mode": "a4"}).json()
    assert i2p["ok"] and i2p["page_count"] == 2

    p2i = client.post("/api/doctools/convert/pdf-to-images", json={"path": str(p1), "fmt": "png", "dpi": 100, "merge_long": True}).json()
    assert p2i["ok"] and p2i["count"] == 1 and Path(p2i["output_files"][0]).exists()

    # N11: PDF 表格提取转 Excel
    tpdf = tmp_path / "table.pdf"
    _make_table_pdf(tpdf)
    tb = client.post("/api/doctools/pdf/extract-tables", json={"path": str(tpdf), "merge_sheets": True}).json()
    assert tb["ok"] and tb["table_count"] >= 1 and Path(tb["output_path"]).exists()

    # N1: 文档比对 + 导出 HTML
    cmp = client.post("/api/doctools/compare", json={"old_path": str(p1), "new_path": str(p2), "export_html": True}).json()
    assert cmp["ok"] and cmp["summary"]["modified"] >= 1 and Path(cmp["report_path"]).exists()

    # N20: 关键信息提取 + 导出 Excel
    ext = client.post(
        "/api/doctools/extract-info",
        json={"raw_text": "联系 13900139000 邮箱 test@feio.cn 金额 8800元", "categories": ["phone", "email", "amount"], "export_excel": True, "output_dir": str(tmp_path)},
    ).json()
    assert ext["ok"] and ext["count"] == 3 and Path(ext["excel_path"]).exists()

    # N21: 文本清洗
    cln = client.post(
        "/api/doctools/clean-text",
        json={"text": "第一行没有句号\n紧跟第二行。\n\n重复行。\n重复行。", "fix_pdf_breaks": True, "remove_blank_lines": True, "dedup_lines": True},
    ).json()
    assert cln["ok"] and "第一行没有句号紧跟第二行。" in cln["result"] and cln["line_count"] == 2


def test_finance_rmb_excel_and_idcard(tmp_path: Path):
    assert number_to_rmb_upper("128560.50") == "壹拾贰万捌仟伍佰陆拾元伍角整"
    assert number_to_rmb_upper("0") == "零元整"

    client = TestClient(create_app(data_dir=tmp_path / "d2"))
    wb = Workbook()
    ws = wb.active
    ws.append(["项目", "含税金额"])
    ws.append(["服务器采购", 11300])
    ws.append(["维保服务", 500.25])
    xls = tmp_path / "amounts.xlsx"
    wb.save(str(xls))

    cols = client.post("/api/finance/excel-columns", json={"path": str(xls)}).json()
    assert cols["ok"] and len(cols["columns"]) == 2
    res = client.post("/api/finance/excel-rmb-upper", json={"path": str(xls), "column_index": 2}).json()
    assert res["ok"] and res["converted"] == 2 and Path(res["output_path"]).exists()

    idc = client.post("/api/finance/idcard-batch", json={"codes": ["11010519491231002X", "123456"]}).json()
    assert idc["ok"] and idc["valid_count"] == 1 and idc["total"] == 2


def test_imagetools_and_filetools(tmp_path: Path):
    client = TestClient(create_app(data_dir=tmp_path / "d3"))

    # N7 + N13: 拼图、证件 A4 排版、格式互转、ICO 图标
    im1 = tmp_path / "f1.png"
    im2 = tmp_path / "f2.png"
    Image.new("RGBA", (500, 320), (220, 230, 240, 255)).save(im1)
    Image.new("RGBA", (500, 320), (240, 230, 220, 255)).save(im2)

    st = client.post("/api/imgtools/stitch", json={"files": [str(im1), str(im2)], "mode": "vertical"}).json()
    assert st["ok"] and Path(st["output_path"]).exists()

    idc = client.post("/api/imgtools/idcard-a4", json={"front_path": str(im1), "back_path": str(im2), "output_format": "pdf"}).json()
    assert idc["ok"] and Path(idc["output_path"]).exists()

    cv = client.post("/api/imgtools/convert-format", json={"files": [str(im1)], "target_format": "webp"}).json()
    assert cv["ok"] and Path(cv["output_files"][0]).suffix == ".webp"

    ico = client.post("/api/imgtools/make-ico", json={"path": str(im1)}).json()
    assert ico["ok"] and Path(ico["output_path"]).suffix == ".ico"

    # N4: 批量重命名预览 + 执行 + 撤销 + 分类归档
    rdir = tmp_path / "ren"
    rdir.mkdir()
    rf1 = rdir / "合同A.txt"
    rf2 = rdir / "合同B.txt"
    rf1.write_text("a", encoding="utf-8")
    rf2.write_text("b", encoding="utf-8")

    ap = client.post("/api/filetools/rename/apply", json={"files": [str(rf1), str(rf2)], "prefix": "2026_", "add_index": True}).json()
    assert ap["ok"] and ap["renamed_count"] == 2 and ap["can_undo"] and not rf1.exists()

    un = client.post("/api/filetools/rename/undo").json()
    assert un["ok"] and un["restored_count"] == 2 and rf1.exists() and rf2.exists()

    org = client.post("/api/filetools/organize", json={"source_dir": str(rdir), "mode": "classify"}).json()
    assert org["ok"] and org["copied_count"] == 2 and Path(org["output_dir"]).exists()

    # N22: 压缩包批量解压 + 分卷打包
    zpath = tmp_path / "pack.zip"
    with zipfile.ZipFile(zpath, "w") as zf:
        zf.write(rf1, arcname="inner/合同A.txt")
    ex = client.post("/api/filetools/archive/extract", json={"files": [str(zpath)], "strip_single_folder": True}).json()
    assert ex["ok"] and (Path(ex["output_dirs"][0]) / "合同A.txt").exists()

    sp = client.post("/api/filetools/archive/split-pack", json={"files": [str(rf1), str(rf2)], "archive_name": "out", "volume_mb": 1.0}).json()
    assert sp["ok"] and sp["part_count"] >= 1 and Path(sp["parts"][0]).exists()

    # 压缩包不解压透视目录树 + A4 证件实时预览 + 财税专业 Excel 导出
    ins = client.post("/api/filetools/archive/inspect", json={"path": str(zpath)}).json()
    assert ins["ok"] and ins["count"] >= 1

    prev = client.post("/api/imgtools/idcard-a4-preview", json={"front_path": str(im1), "watermark_text": "仅测试用"})
    assert prev.status_code == 200 and prev.headers["content-type"] == "image/png"

    spx = client.post(
        "/api/finance/export-split-invoices",
        json={"title": "测试开票单", "rate_pct": 13, "total_incl": 22600, "items": [{"index": 1, "incl": 11300, "excl": 10000, "tax": 1300}, {"index": 2, "incl": 11300, "excl": 10000, "tax": 1300}], "output_dir": str(tmp_path)},
    ).json()
    assert spx["ok"] and Path(spx["output_path"]).exists()

    qtx = client.post(
        "/api/finance/export-quote-sheet",
        json={"title": "测试报价表", "items": [{"name": "设备", "qty": 2, "cost_unit": 1000, "sale_unit_incl": 1500, "rate_pct": 13}], "output_dir": str(tmp_path)},
    ).json()
    assert qtx["ok"] and Path(qtx["output_path"]).exists()
