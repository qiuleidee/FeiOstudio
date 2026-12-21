export const APP_NAME = 'FeiOStudio';
export const APP_TITLE = '飞鸥办公助手';
export const APP_VERSION = 'v1.0.10';
export const APP_AUTHOR: string = typeof __APP_AUTHOR__ !== 'undefined' ? __APP_AUTHOR__ : '';

export type ModuleId =
  | 'dashboard'
  | 'seal'
  | 'whiteboard'
  | 'metadata'
  | 'invoice'
  | 'compressor'
  | 'watermark'
  | 'doctools'
  | 'finance';

export interface SubToolMeta {
  id: string;
  label: string;
  desc?: string;
  keywords?: string[];
}

export interface ModuleMeta {
  id: ModuleId;
  name: string;
  shortName: string;
  desc: string;
  acceptedExts: string[];
  subTools?: SubToolMeta[];
}

export interface SubTabRequest {
  tab: string;
  tick: number;
}

export const WORK_MODULES: ModuleMeta[] = [
  {
    id: 'seal',
    name: '骑缝与电子签章',
    shortName: '骑缝签章',
    desc: 'PDF / Word / 图片骑缝章、多章独立定位、智能抠图与数字签名',
    acceptedExts: ['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
    subTools: [
      { id: 'seal', label: '骑缝盖章', desc: '常规/奇偶/双面骑缝章与独立定位', keywords: ['盖章', '公章', '抠图', '签名'] },
    ],
  },
  {
    id: 'whiteboard',
    name: '白板与图像工具',
    shortName: '白板图像',
    desc: '白板扫描去反光增强、多图拼接、身份证 A4 排版与格式/图标转换',
    acceptedExts: ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
    subTools: [
      { id: 'scan', label: '白板扫描', desc: '反光白板增强与黑白打印扫描件', keywords: ['扫描', '去阴影', '去反光', '橡皮擦'] },
      { id: 'stitch', label: '拼图证件', desc: '长图拼接与身份证正反面 A4 防盗水印排版', keywords: ['拼接', '长图', '身份证', '证件', 'A4'] },
      { id: 'format', label: '格式图标', desc: 'JPG/PNG/WebP 互转与多尺寸 ICO 图标制作', keywords: ['webp', 'ico', '图标', '图片转格式'] },
    ],
  },
  {
    id: 'metadata',
    name: '文件与压缩包工具',
    shortName: '文件工具',
    desc: '四层属性隐私脱敏、智能批量重命名（可撤销）与压缩包批量解压/分卷',
    acceptedExts: ['.pdf', '.docx', '.xlsx', '.pptx', '.doc', '.xls', '.ppt', '.jpg', '.jpeg', '.png', '.webp', '.lnk', '.zip', '.rar', '.7z'],
    subTools: [
      { id: 'clean', label: '属性脱敏', desc: '元数据核查、标书同源雷同聚类与无损清理', keywords: ['元数据', '隐私', '清除作者', '雷同'] },
      { id: 'rename', label: '批量改名', desc: '实时预览批量重命名（一键撤销）与目录归档', keywords: ['重命名', '前缀', '序号', '平铺', '归档'] },
      { id: 'archive', label: '压缩包箱', desc: '批量解压防乱码、分卷打包与多密码试解', keywords: ['解压', 'zip', 'rar', '7z', '分卷'] },
    ],
  },
  {
    id: 'invoice',
    name: '电子发票打印',
    shortName: '发票打印',
    desc: 'PDF / OFD / 图片 / ZIP 发票导入、A4 1/2/4 张智能拼版与裁剪线打印',
    acceptedExts: ['.pdf', '.ofd', '.jpg', '.jpeg', '.png', '.bmp', '.webp', '.zip'],
    subTools: [
      { id: 'print', label: 'A4拼版打印', desc: '1/2/4 张拼版与 10%–500% 滚轮缩放', keywords: ['发票', 'ofd', '拼版', '打印'] },
    ],
  },
  {
    id: 'compressor',
    name: '全能媒体压缩',
    shortName: '全能压缩',
    desc: 'PDF 目标体积保矢量压缩、视频双遍保画质压缩、图片与 Office 瘦身',
    acceptedExts: ['.pdf', '.mp4', '.mov', '.mkv', '.avi', '.wmv', '.jpg', '.jpeg', '.png', '.webp', '.docx', '.xlsx', '.pptx'],
    subTools: [
      { id: 'pdf', label: 'PDF压缩', desc: '保留矢量文字与红章的目标体积压缩', keywords: ['pdf压缩', '瘦身'] },
      { id: 'video', label: '视频压缩', desc: 'FFmpeg 双遍保画质编码', keywords: ['视频', 'mp4', '缩小'] },
      { id: 'image', label: '图片压缩', desc: '目标 KB 二分压缩', keywords: ['图片压缩'] },
      { id: 'office', label: 'Office压缩', desc: 'Word/Excel/PPT 内嵌大图压缩', keywords: ['docx', 'pptx', 'xlsx'] },
    ],
  },
  {
    id: 'watermark',
    name: '批量全能水印',
    shortName: '批量水印',
    desc: '图片 / 视频 / PDF 多图层文字图片水印、动态变量与砖墙无缝平铺',
    acceptedExts: ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.mp4', '.mov', '.mkv', '.avi'],
    subTools: [
      { id: 'wm', label: '批量水印', desc: '多图层九宫格与砖墙旋转平铺水印', keywords: ['水印', '平铺', '版权'] },
    ],
  },
  {
    id: 'doctools',
    name: '文档万能工具',
    shortName: '文档工具',
    desc: 'PDF 合并拆分旋转、格式互转、PDF 提表格转 Excel、文档比对、信息提取与文本清洗',
    acceptedExts: ['.pdf', '.docx', '.txt', '.jpg', '.jpeg', '.png', '.bmp', '.webp'],
    subTools: [
      { id: 'pdf_org', label: 'PDF整理', desc: '多 PDF 合并、拆分、单页旋转/删除/重排', keywords: ['合并', '拆分', '旋转', '删页', '提取页'] },
      { id: 'convert', label: '格式互转', desc: '多图合 PDF、Word 转 PDF、PDF 转图/长图', keywords: ['word转pdf', '图片转pdf', 'pdf转图片', '长图'] },
      { id: 'tables', label: '提取表格', desc: 'PDF 规则表格一键提取导出 Excel', keywords: ['表格', 'excel', 'xlsx', '报价单'] },
      { id: 'compare', label: '文档比对', desc: '新旧 Word/PDF 红绿差异高亮与报告导出', keywords: ['比对', '对比', '差异', '合同核对', '红线'] },
      { id: 'extract', label: '信息提取', desc: '一键提取手机号/邮箱/身份证/金额导出表格', keywords: ['手机号', '邮箱', '身份证', '提取信息'] },
      { id: 'clean_text', label: '文本清洗', desc: '修复 PDF 断行、去空行去重与批量关键词替换', keywords: ['断行', '清洗', '去重', '标点', '批量替换'] },
    ],
  },
  {
    id: 'finance',
    name: '财务办公速算',
    shortName: '财税速算',
    desc: '发票税点实战速算、专票普票比价、防尾差拆票、中文大写、报价毛利、违约金与工期换算',
    acceptedExts: ['.xlsx'],
    subTools: [
      { id: 'tax', label: '发票税点', desc: '价税反推、加税点对比、专票普票比价、附加税、拆票防尾差、代开税费', keywords: ['税点', '增值税', '专票', '普票', '比价', '拆票', '附加税', '尾差', '代开'] },
      { id: 'rmb', label: '金额大写', desc: '数字转中文大写、大小写校验与 Excel 整列批量转换', keywords: ['大写', '人民币', '合同金额'] },
      { id: 'quote', label: '报价利润', desc: '成本/毛利率反推、招投标下浮率、折扣与报价清单', keywords: ['毛利', '报价', '下浮率', '折扣', '成本'] },
      { id: 'interest', label: '违约分期', desc: '逾期违约金、单利复利、等额本息与等额本金对比', keywords: ['违约金', '利息', '房贷', '分期', '复利'] },
      { id: 'salary', label: '个税薪酬', desc: '月薪税前税后反推与年终奖最优计税对比', keywords: ['个税', '工资', '年终奖', '五险一金'] },
      { id: 'date_unit', label: '工期换算', desc: '自然日/工作日与账期推算、单位/纸张换算、身份证校验、公文符号', keywords: ['工作日', '账期', '到期日', '单位换算', '公文符号', '身份证校验'] },
    ],
  },
];

export interface GlobalTaskItem {
  source_path: string;
  output_path: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  message: string;
  duration_ms: number;
  extra?: Record<string, unknown>;
}

export interface GlobalTaskRecord {
  task_id: string;
  module: string;
  title: string;
  status: 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  total: number;
  completed: number;
  success_count: number;
  failed_count: number;
  progress_percent: number;
  created_at: string;
  finished_at?: string | null;
  can_retry?: boolean;
  output_files: string[];
  items: GlobalTaskItem[];
}

export interface AppLockStatus {
  enabled: boolean;
  auto_lock_minutes: number;
}

export interface UpdateCheckResult {
  has_update: boolean;
  reachable?: boolean;
  current_version: string;
  latest_version?: string;
  pub_date?: string;
  notes?: string;
  force_update?: boolean;
  server_url?: string;
  default_server_url?: string;
  patch_package?: { url: string; sha256: string; size_mb?: number } | null;
  full_installer?: { url: string; sha256: string; size_mb?: number } | null;
}

export interface RelayPayload {
  id: number;
  target: ModuleId;
  files: string[];
  fromModule: string;
}

export function filterFilesForModule(files: string[], target: ModuleId): string[] {
  const meta = WORK_MODULES.find((m) => m.id === target);
  if (!meta) return files;
  return files.filter((f) => {
    const low = f.toLowerCase();
    return meta.acceptedExts.some((ext) => low.endsWith(ext));
  });
}
