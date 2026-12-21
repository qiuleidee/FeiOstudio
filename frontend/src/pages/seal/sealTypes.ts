export const APP_VERSION = 'v2.1.0';

export const SUPPORTED_FILE_EXTS = [
  '.pdf',
  '.docx',
  '.doc',
  '.jpg',
  '.jpeg',
  '.png',
  '.bmp',
  '.webp',
  '.tif',
  '.tiff',
];

export function isSupportedDocumentPath(path: string): boolean {
  const low = path.toLowerCase();
  return SUPPORTED_FILE_EXTS.some((ext) => low.endsWith(ext));
}

export interface AppLockStatus {
  enabled: boolean;
  auto_lock_minutes: number;
}

export type ExtractMode =
  | 'none'
  | 'white_to_transparent'
  | 'smart_red'
  | 'smart_blue'
  | 'smart_black';

export type SealCategory =
  | 'official'
  | 'contract'
  | 'finance'
  | 'personal'
  | 'date'
  | 'other';

export interface SealAsset {
  id: string;
  name: string;
  category: SealCategory;
  default_size_mm: number;
  filename: string;
  width_px: number;
  height_px: number;
  created_at: string;
}

export interface SimpleSealRequest {
  style: 'round' | 'square' | 'oval' | 'date';
  top_text: string;
  center_text: string;
  sub_text: string;
  color: string;
  size_px: number;
  save_to_library: boolean;
  asset_name?: string;
  default_size_mm: number;
}

export type CrossPageMode = 'none' | 'normal' | 'odd' | 'even' | 'custom';
export type CrossPageEdge = 'right' | 'left' | 'top' | 'bottom';
export type PageRule = 'first' | 'last' | 'all' | 'odd' | 'even' | 'custom';
export type BlendMode = 'multiply' | 'normal';
export type MergeMode = 'overlay' | 'flatten_all' | 'flatten_stamped';
export type SignMode = 'none' | 'self_signed' | 'custom_pfx';

export interface RealismConfig {
  enabled: boolean;
  angle_jitter: number;
  position_jitter_mm: number;
  ink_texture: number;
}

export interface CrossPageConfig {
  enabled: boolean;
  seal_id: string | null;
  mode: CrossPageMode;
  edge: CrossPageEdge;
  position_percent: number;
  size_mm: number;
  max_slices: number;
  page_range: string;
  skip_first_page: boolean;
  skip_last_page: boolean;
  alternate_duplex: boolean;
  rotation: number;
  crop_after_rotate: boolean;
  opacity: number;
  blend_mode: BlendMode;
  realism: RealismConfig;
}

export interface PageStampOverride {
  x_ratio: number;
  y_ratio: number;
  size_mm: number;
  rotation: number;
}

export interface StampLayerConfig {
  id: string;
  name: string;
  enabled: boolean;
  seal_id: string | null;
  page_rule: PageRule;
  custom_pages: string;
  position_mode: 'global' | 'per_page';
  page_overrides: Record<string, PageStampOverride>;
  x_ratio: number;
  y_ratio: number;
  size_mm: number;
  rotation: number;
  crop_after_rotate: boolean;
  opacity: number;
  blend_mode: BlendMode;
  realism: RealismConfig;
}

export interface TextAnnotationConfig {
  enabled: boolean;
  text: string;
  page_rule: PageRule;
  custom_pages: string;
  x_ratio: number;
  y_ratio: number;
  font_size_pt: number;
  color: string;
  opacity: number;
  rotation: number;
}

export interface OutputConfig {
  merge_mode: MergeMode;
  flatten_dpi: number;
  flatten_quality: number;
  save_in_source_dir: boolean;
  output_dir: string;
  naming_template: string;
  image_output_format: 'pdf' | 'keep_image';
}

export interface SignatureConfig {
  mode: SignMode;
  signer_name: string;
  organization: string;
  pfx_path: string;
  pfx_password: string;
  reason: string;
  location: string;
}

export interface EncryptionConfig {
  enabled: boolean;
  user_password: string;
  owner_password: string;
  allow_print: boolean;
  allow_copy: boolean;
  allow_modify: boolean;
}

export interface StampJobConfig {
  cross_page: CrossPageConfig;
  stamp_layers: StampLayerConfig[];
  text_annotation: TextAnnotationConfig;
  output: OutputConfig;
  signature: SignatureConfig;
  encryption: EncryptionConfig;
}

export interface PresetTemplate {
  id: string;
  name: string;
  description: string;
  config: StampJobConfig;
  updated_at: string;
}

export interface PdfPageMeta {
  index: number;
  width_mm: number;
  height_mm: number;
}

export interface PdfFileEntry {
  path: string;
  filename: string;
  file_size: number;
  source_type?: 'pdf' | 'word' | 'image';
  is_encrypted: boolean;
  unlocked: boolean;
  open_password: string;
  page_count: number;
  pages: PdfPageMeta[];
  status?: 'idle' | 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  message?: string;
  output_path?: string;
}

export interface BatchFileResult {
  source_path: string;
  output_path: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  message: string;
  duration_ms: number;
  page_count: number;
}

export interface BatchTaskStatus {
  task_id: string;
  status: 'running' | 'completed' | 'cancelled';
  total: number;
  completed: number;
  success_count: number;
  failed_count: number;
  items: BatchFileResult[];
  created_at: string;
  finished_at?: string | null;
}

export interface AuditLogItem {
  id: string;
  timestamp: string;
  task_id: string;
  status: string;
  total: number;
  success_count: number;
  failed_count: number;
  output_dir: string;
  merge_mode: string;
  cross_page_enabled: boolean;
  layer_count: number;
}

export interface CrossPageVerifyResponse {
  valid: boolean;
  message: string;
  group_count: number;
  target_pages: number[];
  stitched_base64: string;
  exploded_base64: string;
}

export const DEFAULT_REALISM: RealismConfig = {
  enabled: false,
  angle_jitter: 2.5,
  position_jitter_mm: 1.5,
  ink_texture: 0.2,
};

export const DEFAULT_JOB_CONFIG: StampJobConfig = {
  cross_page: {
    enabled: true,
    seal_id: null,
    mode: 'normal',
    edge: 'right',
    position_percent: 50,
    size_mm: 40,
    max_slices: 20,
    page_range: '',
    skip_first_page: false,
    skip_last_page: false,
    alternate_duplex: false,
    rotation: 0,
    crop_after_rotate: false,
    opacity: 100,
    blend_mode: 'multiply',
    realism: { ...DEFAULT_REALISM },
  },
  stamp_layers: [
    {
      id: 'layer-default-tail',
      name: '尾页公章',
      enabled: true,
      seal_id: null,
      page_rule: 'last',
      custom_pages: '',
      position_mode: 'global',
      page_overrides: {},
      x_ratio: 0.77,
      y_ratio: 0.84,
      size_mm: 40,
      rotation: 0,
      crop_after_rotate: false,
      opacity: 100,
      blend_mode: 'multiply',
      realism: { ...DEFAULT_REALISM },
    },
  ],
  text_annotation: {
    enabled: false,
    text: '仅供本次业务使用 {date}',
    page_rule: 'all',
    custom_pages: '',
    x_ratio: 0.5,
    y_ratio: 0.96,
    font_size_pt: 11,
    color: '#B91C1C',
    opacity: 80,
    rotation: 0,
  },
  output: {
    merge_mode: 'overlay',
    flatten_dpi: 200,
    flatten_quality: 85,
    save_in_source_dir: true,
    output_dir: '',
    naming_template: '{name}_已盖章',
    image_output_format: 'pdf',
  },
  signature: {
    mode: 'none',
    signer_name: 'Seal Studio 电子签章',
    organization: '本地签章中心',
    pfx_path: '',
    pfx_password: '',
    reason: '文件已确认并加盖电子印章',
    location: '本地客户端',
  },
  encryption: {
    enabled: false,
    user_password: '',
    owner_password: '',
    allow_print: true,
    allow_copy: false,
    allow_modify: false,
  },
};
