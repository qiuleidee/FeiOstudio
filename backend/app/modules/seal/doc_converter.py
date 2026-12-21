"""
多格式文档本地转换引擎 (v2.1.1)
- 图片（JPG/PNG/BMP/WEBP/TIFF）：Pillow + PyMuPDF 无损封装标准 PDF
- Word（.docx）：纯 Python 原生解析（python-docx + PyMuPDF Story 排版引擎），
  完整支持中文段落、标题、字体样式、表格与内嵌图片，不依赖 Word 进程（彻底避免受 Office 安全加密干扰）
- 旧版 Word（.doc）：自动尝试 LibreOffice / 本机 Office COM，并严格校验 %PDF- 文件头
"""
from __future__ import annotations

import base64
import hashlib
import html
import io
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

import fitz
from docx import Document as DocxDocument
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
from PIL import Image, ImageOps

PDF_EXTS = {".pdf"}
WORD_EXTS = {".docx", ".doc"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}
ALL_SUPPORTED_EXTS = PDF_EXTS | WORD_EXTS | IMAGE_EXTS


def detect_source_type(path: str) -> str:
    ext = Path(path).suffix.lower()
    if ext in PDF_EXTS:
        return "pdf"
    if ext in WORD_EXTS:
        return "word"
    if ext in IMAGE_EXTS:
        return "image"
    return "unknown"


def is_supported_file(path: str) -> bool:
    return Path(path).suffix.lower() in ALL_SUPPORTED_EXTS


def _is_valid_pdf_file(path: str | Path) -> bool:
    """严格校验文件存在且头部以标准 %PDF- 开头，防止损坏或被外部透明加密的缓存混入。"""
    p = Path(path)
    if not p.is_file() or p.stat().st_size < 100:
        return False
    try:
        with open(p, "rb") as f:
            head = f.read(16)
        return b"%PDF-" in head
    except OSError:
        return False


def _cache_pdf_path(source_path: str, cache_dir: Path) -> Path:
    """使用纯 ASCII 哈希文件名作为缓存路径，彻底规避中文标点/空格在跨工具路径中的编码问题。"""
    st = os.stat(source_path)
    key = hashlib.sha256(
        f"{os.path.abspath(source_path)}|{st.st_size}|{st.st_mtime_ns}|v211".encode("utf-8")
    ).hexdigest()[:16]
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir / f"doc_{key}.pdf"


def convert_image_to_pdf(image_path: str, output_pdf_path: str) -> None:
    """将图片无损封装为标准 PDF 页面（自动修正 EXIF 旋转，按 A4 宽度等比适配）。"""
    with Image.open(image_path) as raw:
        im = ImageOps.exif_transpose(raw)
        if im.mode in ("RGBA", "LA", "P"):
            bg = Image.new("RGB", im.size, (255, 255, 255))
            rgba = im.convert("RGBA")
            bg.paste(rgba, mask=rgba.getchannel("A"))
            im = bg
        else:
            im = im.convert("RGB")

        w_px, h_px = im.size
        if w_px >= h_px:
            page_w = 841.89
            page_h = page_w * (h_px / max(1, w_px))
        else:
            page_w = 595.28
            page_h = page_w * (h_px / max(1, w_px))

        buf = io.BytesIO()
        im.save(buf, format="PNG")
        png_bytes = buf.getvalue()

    doc = fitz.open()
    try:
        page = doc.new_page(width=page_w, height=page_h)
        page.insert_image(page.rect, stream=png_bytes, keep_proportion=False)
        doc.save(output_pdf_path, deflate=True)
    finally:
        doc.close()


def _find_cjk_font_dir_and_name() -> tuple[Optional[str], str]:
    """定位 Windows 系统中文字体目录与字体名，确保 Story 中文排版清晰美观。"""
    win_fonts = r"C:\Windows\Fonts"
    if os.path.isdir(win_fonts):
        for fname in ("msyh.ttc", "simsun.ttc", "simhei.ttf", "STSONG.TTF"):
            if os.path.isfile(os.path.join(win_fonts, fname)):
                return win_fonts, fname
    return None, ""


def _render_paragraph_html(para: Paragraph, doc: DocxDocument) -> str:
    """将 python-docx 段落（含行内样式与内嵌图片）转换为干净 HTML。"""
    align_map = {0: "left", 1: "center", 2: "right", 3: "justify"}
    align = align_map.get(para.alignment, "left") if para.alignment is not None else "left"

    style_name = (para.style.name or "").lower() if para.style else ""
    tag = "p"
    extra_style = f"text-align:{align};"
    if "heading 1" in style_name or "标题 1" in style_name or "title" in style_name:
        tag = "h1"
    elif "heading 2" in style_name or "标题 2" in style_name:
        tag = "h2"
    elif "heading 3" in style_name or "标题 3" in style_name:
        tag = "h3"

    parts: list[str] = []
    for run in para.runs:
        # 检查行内是否包含内嵌图片 (a:blip r:embed)
        blips = run._element.xpath(".//*[local-name()='blip']")
        for blip in blips:
            r_id = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
            if r_id and r_id in doc.part.related_parts:
                img_part = doc.part.related_parts[r_id]
                blob = img_part.blob
                ctype = getattr(img_part, "content_type", "image/png") or "image/png"
                b64 = base64.b64encode(blob).decode("ascii")
                parts.append(
                    f'<div style="text-align:{align};margin:6px 0;"><img src="data:{ctype};base64,{b64}" style="max-width:100%;height:auto;" /></div>'
                )

        txt = run.text
        if not txt:
            continue
        escaped = html.escape(txt).replace("\n", "<br/>").replace("\t", "&nbsp;&nbsp;&nbsp;&nbsp;")
        run_styles: list[str] = []
        if run.bold:
            run_styles.append("font-weight:bold")
        if run.italic:
            run_styles.append("font-style:italic")
        if run.underline:
            run_styles.append("text-decoration:underline")
        if run.font and run.font.size:
            pt = max(7.0, min(42.0, run.font.size.pt))
            run_styles.append(f"font-size:{pt:.1f}pt")
        if run.font and run.font.color and run.font.color.rgb:
            run_styles.append(f"color:#{run.font.color.rgb}")

        if run_styles:
            parts.append(f'<span style="{";".join(run_styles)}">{escaped}</span>')
        else:
            parts.append(escaped)

    inner = "".join(parts).strip()
    if not inner:
        return '<p style="margin:4px 0;">&nbsp;</p>'
    return f'<{tag} style="{extra_style}">{inner}</{tag}>'


def _render_table_html(table: Table, doc: DocxDocument) -> str:
    """将 python-docx 表格转换为带边框的 HTML 表格。"""
    rows_html: list[str] = []
    for row in table.rows:
        cells_html: list[str] = []
        for cell in row.cells:
            cell_body = "".join(_render_paragraph_html(p, doc) for p in cell.paragraphs)
            cells_html.append(f"<td>{cell_body}</td>")
        rows_html.append(f"<tr>{''.join(cells_html)}</tr>")
    return f"<table>{''.join(rows_html)}</table>"


def convert_docx_native_python(docx_path: str, output_pdf_path: str) -> None:
    """
    纯 Python 原生将 .docx 渲染为标准 A4 多页 PDF（不调用 Word 进程，彻底杜绝外部安全软件加密干扰）。
    """
    doc = DocxDocument(docx_path)
    body_blocks: list[str] = []
    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            body_blocks.append(_render_paragraph_html(Paragraph(child, doc), doc))
        elif isinstance(child, CT_Tbl):
            body_blocks.append(_render_table_html(Table(child, doc), doc))

    font_dir, font_file = _find_cjk_font_dir_and_name()
    font_face_css = ""
    font_family = "sans-serif"
    if font_dir and font_file:
        font_face_css = f"@font-face {{ font-family: 'DocCJK'; src: url('{font_file}'); }}"
        font_family = "'DocCJK', sans-serif"

    css = f"""
    {font_face_css}
    body {{
        font-family: {font_family};
        font-size: 10.5pt;
        line-height: 1.55;
        color: #111827;
        margin: 0;
        padding: 0;
    }}
    h1 {{ font-size: 16pt; font-weight: bold; margin: 10px 0 8px 0; }}
    h2 {{ font-size: 13.5pt; font-weight: bold; margin: 9px 0 6px 0; }}
    h3 {{ font-size: 11.5pt; font-weight: bold; margin: 8px 0 5px 0; }}
    p {{ margin: 4px 0; }}
    table {{
        width: 100%;
        border-collapse: collapse;
        margin: 8px 0;
        font-size: 9.5pt;
    }}
    td, th {{
        border: 0.75pt solid #475569;
        padding: 4px 6px;
        vertical-align: top;
    }}
    td p {{ margin: 1px 0; }}
    img {{ max-width: 100%; height: auto; }}
    """

    full_html = f"<html><head><meta charset='utf-8'/><style>{css}</style></head><body>{''.join(body_blocks) or '<p>&nbsp;</p>'}</body></html>"

    archive = fitz.Archive(font_dir) if font_dir else None
    story = fitz.Story(html=full_html, archive=archive)

    mediabox = fitz.paper_rect("a4")  # 595 x 842 pt
    content_rect = mediabox + (54, 54, -54, -54)  # 标准页边距约 19mm

    writer = fitz.DocumentWriter(output_pdf_path)
    try:
        more = 1
        while more:
            dev = writer.begin_page(mediabox)
            more, _ = story.place(content_rect)
            story.draw(dev)
            writer.end_page()
    finally:
        writer.close()

    if not _is_valid_pdf_file(output_pdf_path):
        raise RuntimeError("原生 DOCX 渲染未能生成有效 PDF 文件。")


def _convert_word_via_libreoffice(word_path: str, output_pdf_path: str) -> bool:
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        return False
    out_dir = os.path.dirname(os.path.abspath(output_pdf_path))
    creationflags = 0x08000000 if sys.platform == "win32" else 0
    proc = subprocess.run(
        [soffice, "--headless", "--convert-to", "pdf", "--outdir", out_dir, os.path.abspath(word_path)],
        capture_output=True,
        text=True,
        timeout=90,
        creationflags=creationflags,
    )
    expected = os.path.join(out_dir, f"{Path(word_path).stem}.pdf")
    if proc.returncode == 0 and _is_valid_pdf_file(expected):
        if os.path.abspath(expected) != os.path.abspath(output_pdf_path):
            os.replace(expected, output_pdf_path)
        return True
    return False


def _convert_word_via_windows_com(word_path: str, output_pdf_path: str) -> bool:
    """备选方案：通过 Base64 编码命令调用 Office/WPS COM 导出 PDF，并严格校验 %PDF- 头部。"""
    if sys.platform != "win32":
        return False
    abs_in = os.path.abspath(word_path).replace("'", "''")
    abs_out = os.path.abspath(output_pdf_path).replace("'", "''")
    ps_script = f"""
$ErrorActionPreference = 'Stop'
$inFile = '{abs_in}'
$outFile = '{abs_out}'
$progIds = @('Word.Application', 'Kwps.Application', 'WPS.Application')
$app = $null
foreach ($pidName in $progIds) {{
    try {{ $app = New-Object -ComObject $pidName; break }} catch {{}}
}}
if ($null -eq $app) {{ exit 2 }}
try {{
    $app.Visible = $false
    try {{ $app.DisplayAlerts = 0 }} catch {{}}
    $doc = $app.Documents.Open($inFile, $false, $true)
    $doc.ExportAsFixedFormat($outFile, 17)
    $doc.Close($false)
}} finally {{
    try {{ $app.Quit() }} catch {{}}
}}
"""
    encoded = base64.b64encode(ps_script.encode("utf-16le")).decode("ascii")
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        capture_output=True,
        text=True,
        timeout=90,
        creationflags=0x08000000,
    )
    if proc.returncode == 0 and _is_valid_pdf_file(output_pdf_path):
        return True
    if os.path.exists(output_pdf_path):
        try:
            os.unlink(output_pdf_path)
        except OSError:
            pass
    return False


def convert_word_to_pdf(word_path: str, output_pdf_path: str) -> None:
    """
    将 Word (.docx / .doc) 转换为标准 PDF：
    1. .docx 优先使用纯 Python 原生引擎（不经过 Word 进程，极速且彻底规避企业安全软件透明加密）
    2. .doc 或回退场景尝试 LibreOffice 与 Office COM，并严格校验生成的是明文标准 PDF
    """
    ext = Path(word_path).suffix.lower()
    if ext == ".docx":
        try:
            convert_docx_native_python(word_path, output_pdf_path)
            return
        except Exception as native_err:
            if _convert_word_via_libreoffice(word_path, output_pdf_path):
                return
            if _convert_word_via_windows_com(word_path, output_pdf_path):
                return
            raise RuntimeError(
                f"DOCX 转换失败（原生引擎错误：{native_err}）。若本机开启了文档加密软件，建议先另存为明文 .docx 或 PDF。"
            ) from native_err

    # 旧版 .doc 二进制格式
    if _convert_word_via_libreoffice(word_path, output_pdf_path):
        return
    if _convert_word_via_windows_com(word_path, output_pdf_path):
        return
    raise RuntimeError(
        "旧版 .doc 转换失败：本机 Word 导出结果可能被系统加密策略拦截或未安装 LibreOffice，建议在 Word 中另存为 .docx 或 PDF 后导入。"
    )


def ensure_pdf_for_source(source_path: str, cache_dir: Path) -> tuple[str, str]:
    """
    将任意受支持的源文件（PDF / Word / 图片）转换为可供统一处理的 PDF 路径。
    返回: (working_pdf_path, source_type)
    """
    if not os.path.isfile(source_path):
        raise FileNotFoundError(f"文件不存在：{source_path}")

    src_type = detect_source_type(source_path)
    if src_type == "pdf":
        return source_path, "pdf"

    if src_type not in ("word", "image"):
        raise ValueError(f"不支持的文件格式：{Path(source_path).suffix}")

    cached_pdf = _cache_pdf_path(source_path, cache_dir)
    if _is_valid_pdf_file(cached_pdf):
        return str(cached_pdf), src_type

    # 清理无效/损坏的旧缓存
    if cached_pdf.exists():
        try:
            cached_pdf.unlink()
        except OSError:
            pass

    if src_type == "image":
        convert_image_to_pdf(source_path, str(cached_pdf))
    else:
        convert_word_to_pdf(source_path, str(cached_pdf))

    return str(cached_pdf), src_type
