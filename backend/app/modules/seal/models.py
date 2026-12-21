"""
Seal Studio 数据模型定义
覆盖骑缝章、多印章图层、三级防篡改合成、数字签名、加密、印章库、预设方案与批量任务模型。
"""
from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


# ==========================================
# 1. 印章图像与资产库模型 (F05 / F06 / F12)
# ==========================================

ExtractMode = Literal["none", "white_to_transparent", "smart_red", "smart_blue", "smart_black"]
SealCategory = Literal["official", "contract", "finance", "personal", "date", "other"]


class SealExtractOptions(BaseModel):
    """印章智能抠图配置"""
    mode: ExtractMode = Field(default="smart_red", description="抠图模式")
    threshold: int = Field(default=50, ge=0, le=100, description="抠图灵敏度 (0-100，越大去底越强)")
    auto_crop: bool = Field(default=True, description="是否自动裁切四周透明留白")


class SealAsset(BaseModel):
    """印章资产库条目"""
    id: str
    name: str
    category: SealCategory = "official"
    default_size_mm: float = Field(default=40.0, gt=2.0, le=200.0)
    filename: str
    width_px: int = 0
    height_px: int = 0
    created_at: str


class SimpleSealRequest(BaseModel):
    """简易印章生成请求 (F12)"""
    style: Literal["round", "square", "oval", "date"] = Field(default="round", description="印章样式")
    top_text: str = Field(default="测试专用示例有限公司", description="顶部弧形文字或主标题")
    center_text: str = Field(default="合同专用章", description="中央或底部横向文字")
    sub_text: str = Field(default="", description="辅助编号或日期文字")
    color: str = Field(default="#D92121", description="印章颜色 HEX")
    size_px: int = Field(default=500, ge=200, le=1200, description="生成图像像素尺寸")
    save_to_library: bool = Field(default=False, description="是否直接保存到印章库")
    asset_name: Optional[str] = Field(default=None, description="保存至印章库时的名称")
    default_size_mm: float = Field(default=40.0, gt=2.0, le=200.0)


# ==========================================
# 2. 骑缝章与普通印章图层配置 (F01 / F02 / F03 / F11)
# ==========================================

CrossPageMode = Literal["none", "normal", "odd", "even", "custom"]
CrossPageEdge = Literal["right", "left", "top", "bottom"]
PageRule = Literal["first", "last", "all", "odd", "even", "custom"]
BlendMode = Literal["multiply", "normal"]


class RealismConfig(BaseModel):
    """手工盖章真实感仿真效果 (F11)"""
    enabled: bool = False
    angle_jitter: float = Field(default=2.5, ge=0.0, le=15.0, description="随机角度偏移上限（度）")
    position_jitter_mm: float = Field(default=1.5, ge=0.0, le=10.0, description="随机位置偏移上限（毫米）")
    ink_texture: float = Field(default=0.2, ge=0.0, le=0.8, description="油墨不均/做旧强度 (0-0.8)")


class CrossPageConfig(BaseModel):
    """骑缝章配置 (F02)"""
    enabled: bool = True
    seal_id: Optional[str] = Field(default=None, description="选用的印章资产 ID")
    mode: CrossPageMode = Field(default="normal", description="骑缝章模式")
    edge: CrossPageEdge = Field(default="right", description="盖章方位：右/左/上/下")
    position_percent: float = Field(default=50.0, ge=0.0, le=100.0, description="沿边缘的位置百分比")
    size_mm: float = Field(default=40.0, gt=5.0, le=200.0, description="印章物理直径/宽度（毫米）")
    max_slices: int = Field(default=20, ge=2, le=200, description="单个骑缝章最大分割页数")
    page_range: str = Field(default="", description="自定义页码范围，如 2-10,15,18-end；为空表示全部")
    skip_first_page: bool = Field(default=False, description="跳过首页（封面不盖骑缝）")
    skip_last_page: bool = Field(default=False, description="跳过尾页")
    alternate_duplex: bool = Field(default=False, description="双面打印交替边缘（偶数页自动切换对侧边缘）")
    rotation: float = Field(default=0.0, ge=-360.0, le=360.0, description="印章旋转角度")
    crop_after_rotate: bool = Field(default=False, description="旋转后是否切边")
    opacity: int = Field(default=100, ge=1, le=100, description="不透明度 (1-100)")
    blend_mode: BlendMode = Field(default="multiply", description="混合模式")
    realism: RealismConfig = Field(default_factory=RealismConfig)


class PageStampOverride(BaseModel):
    """单页独立印章定位覆盖参数 (v2.1)"""
    x_ratio: float = Field(ge=0.0, le=1.0)
    y_ratio: float = Field(ge=0.0, le=1.0)
    size_mm: float = Field(gt=5.0, le=200.0)
    rotation: float = Field(default=0.0, ge=-360.0, le=360.0)


class StampLayerConfig(BaseModel):
    """普通印章图层配置 (F03 + v2.1 单页独立定位)"""
    id: str = Field(default="layer-1", description="图层唯一 ID")
    name: str = Field(default="公章图层", description="图层显示名称")
    enabled: bool = True
    seal_id: Optional[str] = Field(default=None, description="印章资产 ID")
    page_rule: PageRule = Field(default="last", description="生效页码规则")
    custom_pages: str = Field(default="", description="当 page_rule=custom 时的页码表达式，如 1,3-5,end")
    position_mode: Literal["global", "per_page"] = Field(default="global", description="定位模式：global 同步所有页 / per_page 单页独立")
    page_overrides: dict[str, PageStampOverride] = Field(default_factory=dict, description="单页独立定位覆盖表，键为 0-based 页码字符串")
    x_ratio: float = Field(default=0.77, ge=0.0, le=1.0, description="印章中心点 X 相对比例")
    y_ratio: float = Field(default=0.85, ge=0.0, le=1.0, description="印章中心点 Y 相对比例")
    size_mm: float = Field(default=40.0, gt=5.0, le=200.0, description="印章物理宽度（毫米）")
    rotation: float = Field(default=0.0, ge=-360.0, le=360.0, description="旋转角度")
    crop_after_rotate: bool = Field(default=False, description="旋转后是否切边")
    opacity: int = Field(default=100, ge=1, le=100, description="不透明度 (1-100)")
    blend_mode: BlendMode = Field(default="multiply", description="混合模式")
    realism: RealismConfig = Field(default_factory=RealismConfig)


class TextAnnotationConfig(BaseModel):
    """辅助文字签注 / 日期 / 水印配置 (F12)"""
    enabled: bool = False
    text: str = Field(default="仅供本次业务使用", description="签注内容，支持 {date} 自动替换当天日期")
    page_rule: PageRule = Field(default="all")
    custom_pages: str = ""
    x_ratio: float = Field(default=0.5, ge=0.0, le=1.0)
    y_ratio: float = Field(default=0.95, ge=0.0, le=1.0)
    font_size_pt: float = Field(default=12.0, ge=6.0, le=72.0)
    color: str = Field(default="#B91C1C")
    opacity: int = Field(default=80, ge=5, le=100)
    rotation: float = Field(default=0.0, ge=-90.0, le=90.0)


# ==========================================
# 3. 合成模式、安全加密、数字签名与导出 (F07 / F08 / F09)
# ==========================================

MergeMode = Literal["overlay", "flatten_all", "flatten_stamped"]
SignMode = Literal["none", "self_signed", "custom_pfx"]


class OutputConfig(BaseModel):
    """合成与输出配置 (F07 / F09)"""
    merge_mode: MergeMode = Field(default="overlay", description="合成模式：矢量叠加 / 全页防篡改合并 / 仅盖章页合并")
    flatten_dpi: int = Field(default=200, ge=72, le=300, description="防篡改合并渲染 DPI")
    flatten_quality: int = Field(default=85, ge=40, le=100, description="防篡改合并 JPEG 压缩质量")
    save_in_source_dir: bool = Field(default=True, description="是否保存在源文件所在目录")
    output_dir: str = Field(default="", description="自定义输出目录")
    naming_template: str = Field(default="{name}_已盖章", description="命名模板，支持 {name} {date} {time} {index}")
    image_output_format: Literal["pdf", "keep_image"] = Field(default="pdf", description="图片源文件盖章后的输出格式：统一 PDF 或保留原图片格式")


class SignatureConfig(BaseModel):
    """数字签名配置 (F08)"""
    mode: SignMode = Field(default="none", description="签名模式")
    signer_name: str = Field(default="Seal Studio 电子签章", description="自生成证书签名人 CN")
    organization: str = Field(default="本地签章中心", description="自生成证书组织 O")
    pfx_path: str = Field(default="", description="自定义 .pfx/.p12 证书路径")
    pfx_password: str = Field(default="", description="证书密码")
    reason: str = Field(default="文件已确认并加盖电子印章", description="签名原因")
    location: str = Field(default="本地客户端", description="签名地点")


class EncryptionConfig(BaseModel):
    """PDF 密码与权限保护配置 (F08)"""
    enabled: bool = False
    user_password: str = Field(default="", description="打开密码（留空则无需密码即可打开，仅限制权限）")
    owner_password: str = Field(default="", description="所有者权限密码")
    allow_print: bool = True
    allow_copy: bool = False
    allow_modify: bool = False


class StampJobConfig(BaseModel):
    """完整盖章任务配置（同时也是场景预设的核心结构）"""
    cross_page: CrossPageConfig = Field(default_factory=CrossPageConfig)
    stamp_layers: list[StampLayerConfig] = Field(default_factory=list)
    text_annotation: TextAnnotationConfig = Field(default_factory=TextAnnotationConfig)
    output: OutputConfig = Field(default_factory=OutputConfig)
    signature: SignatureConfig = Field(default_factory=SignatureConfig)
    encryption: EncryptionConfig = Field(default_factory=EncryptionConfig)


class PresetTemplate(BaseModel):
    """场景预设方案 (F10)"""
    id: str
    name: str
    description: str = ""
    config: StampJobConfig
    updated_at: str


class BatchFileItem(BaseModel):
    """待处理的单个 PDF 文件条目"""
    path: str
    open_password: str = ""


class BatchTaskRequest(BaseModel):
    """批量盖章任务提交请求"""
    files: list[BatchFileItem]
    config: StampJobConfig
    max_workers: int = Field(default=4, ge=1, le=8)


class BatchFileResult(BaseModel):
    """单文件执行状态"""
    source_path: str
    output_path: str = ""
    status: Literal["pending", "running", "success", "failed", "cancelled"] = "pending"
    message: str = ""
    duration_ms: int = 0
    page_count: int = 0


class BatchTaskStatus(BaseModel):
    """批量任务总状态"""
    task_id: str
    status: Literal["running", "completed", "cancelled"] = "running"
    total: int
    completed: int
    success_count: int
    failed_count: int
    items: list[BatchFileResult]
    created_at: str
    finished_at: Optional[str] = None
