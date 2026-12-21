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
  | 'watermark';

export interface ModuleMeta {
  id: ModuleId;
  name: string;
  shortName: string;
  desc: string;
  acceptedExts: string[];
}

export const WORK_MODULES: ModuleMeta[] = [
  {
    id: 'seal',
    name: '骑缝与电子签章',
    shortName: '骑缝签章',
    desc: 'PDF / Word / 图片骑缝章、多章独立定位、智能抠图与数字签名',
    acceptedExts: ['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
  },
  {
    id: 'whiteboard',
    name: '白板扫描增强',
    shortName: '白板增强',
    desc: '动态去反光去阴影、黑白扫描件增强、交互式橡皮擦与合并 PDF',
    acceptedExts: ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
  },
  {
    id: 'metadata',
    name: '文件属性脱敏',
    shortName: '属性脱敏',
    desc: '四层元数据深度核查、标书同源雷同聚类、无损脱敏与报告导出',
    acceptedExts: ['.pdf', '.docx', '.xlsx', '.pptx', '.doc', '.xls', '.ppt', '.jpg', '.jpeg', '.png', '.webp', '.lnk', '.zip', '.rar', '.7z'],
  },
  {
    id: 'invoice',
    name: '电子发票打印',
    shortName: '发票打印',
    desc: 'PDF / OFD / 图片 / ZIP 发票导入、A4 1/2/4 张智能拼版与裁剪线打印',
    acceptedExts: ['.pdf', '.ofd', '.jpg', '.jpeg', '.png', '.bmp', '.webp', '.zip'],
  },
  {
    id: 'compressor',
    name: '全能媒体压缩',
    shortName: '全能压缩',
    desc: '视频 2-Pass/CRF 压缩、PDF 目标体积极限压缩与双页画质对比',
    acceptedExts: ['.pdf', '.mp4', '.mov', '.mkv', '.avi', '.wmv', '.jpg', '.jpeg', '.png', '.webp', '.docx', '.xlsx', '.pptx'],
  },
  {
    id: 'watermark',
    name: '批量全能水印',
    shortName: '批量水印',
    desc: '图片 / 视频 / PDF 多图层文字图片水印、动态变量与砖墙无缝平铺',
    acceptedExts: ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.mp4', '.mov', '.mkv', '.avi'],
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
