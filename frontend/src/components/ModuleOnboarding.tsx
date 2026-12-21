import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, HelpCircle, Sparkles, X } from 'lucide-react';
import type { ModuleId } from '../types/common';

interface GuideStep {
  title: string;
  desc: string;
}

const STORAGE_KEY = 'feio_onboarding_done_v1';

export const MODULE_GUIDES: Partial<Record<ModuleId, { name: string; steps: GuideStep[] }>> = {
  seal: {
    name: '骑缝与电子签章',
    steps: [
      { title: '1. 导入文档与印章', desc: '左侧拖入 PDF、Word 或图片；在「印章库」上传并智能抠图，印章会永久保存。' },
      { title: '2. 拖拽微调位置', desc: '在中间画布直接拖动印章或骑缝框；支持切换「同步全页」或「仅当前页」独立定位。' },
      { title: '3. 批量盖章与流转', desc: '右下角点击开始批量盖章，也可勾选「处理完发送到」直接衔接脱敏或压缩。' },
    ],
  },
  whiteboard: {
    name: '白板扫描增强',
    steps: [
      { title: '1. 拖入照片', desc: '支持手机拍的白板照或纸质文档，导入后自动按拍摄方向扶正。' },
      { title: '2. 选择增强模式', desc: '右侧在「彩色白板去反光」与「黑白打印扫描件」间一键切换，并用橡皮擦抹去污点。' },
      { title: '3. 批量导出或合 PDF', desc: '支持逐张导出高清图片或直接合并成一份多页打印 PDF。' },
    ],
  },
  metadata: {
    name: '文件属性脱敏',
    steps: [
      { title: '1. 拖入文件或文件夹', desc: '自动递归扫描 Office、PDF、图片与压缩包，识别作者、公司、路径等四层隐藏属性。' },
      { title: '2. 核查雷同风险', desc: '顶部会高亮标出同一作者/同源修改的雷同文件组，点击行可查看详细风险。' },
      { title: '3. 一键输出干净副本', desc: '先点「差异预览」确认修改项，再输出脱敏副本（绝不覆盖源文件）并自动复核。' },
    ],
  },
  invoice: {
    name: '电子发票打印',
    steps: [
      { title: '1. 导入发票或 ZIP 包', desc: '直接拖入 PDF、OFD、图片发票或邮箱下载的 ZIP 压缩包，自动解包入队。' },
      { title: '2. 拼版与滚轮微调', desc: '右侧选每页 1 / 2 / 4 张；在画布上按住可拖动发票，滚动鼠标滚轮可 10%–500% 缩放。' },
      { title: '3. 合成或直接打印', desc: '支持一键生成带虚线裁剪线的 A4 打印 PDF，或直接拉起系统打印机。' },
    ],
  },
  compressor: {
    name: '全能媒体与文档压缩',
    steps: [
      { title: '1. 切换上方子标签', desc: '顶部按文件类型选择 PDF、视频、图片或 Office，各子页任务互不干扰。' },
      { title: '2. 输入期望大小', desc: '默认按您输入的目标体积自动匹配画质参数；PDF 保留矢量文字与红章，视频采用双遍保画质编码。' },
      { title: '3. 对比画质并导出', desc: 'PDF 压缩后可在左右分屏同步滚轮对比清晰度，大批量任务支持随时暂停或重试失败项。' },
    ],
  },
  watermark: {
    name: '批量全能水印',
    steps: [
      { title: '1. 添加图片 / PDF / 视频', desc: '左侧拖入需要加水印的文件，支持一次混排批量处理。' },
      { title: '2. 配置多图层样式', desc: '右侧最多叠加 10 个文字或图片图层，支持九宫格单点、砖墙平铺、负角度旋转与实时预览。' },
      { title: '3. 保存方案并批量导出', desc: '常用样式可保存为自定义预设，点击底部开始批量加水印，绝不覆盖原图。' },
    ],
  },
  doctools: {
    name: '文档万能工具',
    steps: [
      { title: '1. 顶部选择子功能', desc: '按需切换 PDF 整理、格式互转、提取表格、文档比对、信息提取或文本清洗。' },
      { title: '2. 选择文件或粘贴内容', desc: '全部纯本地离线运行，合同、报价单、标书数据绝不出本机。' },
      { title: '3. 一键导出并打开目录', desc: '处理完成后自动保存新副本（绝不覆盖源文件），点右上角即可直达输出目录。' },
    ],
  },
  finance: {
    name: '财税与办公速算',
    steps: [
      { title: '1. 切换速算分类', desc: '默认打开高频「发票与税点」实战卡片，也可切换金额大写、报价毛利、违约分期、个税与工期换算。' },
      { title: '2. 输入即刻出结果', desc: '所有公式实时联动计算，专票/普票比价与加税点对比直接给出省钱结论。' },
      { title: '3. 一键复制或批量处理', desc: '结果支持一键复制进合同/公文，金额大写还支持上传 Excel 整列批量转换。' },
    ],
  },
};

function loadDoneMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function saveDoneMap(map: Record<string, boolean>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略存储受限
  }
}

export function resetAllOnboarding(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略
  }
}

export const ModuleOnboarding: React.FC<{
  moduleId: ModuleId;
  forceOpenTick?: number;
}> = ({ moduleId, forceOpenTick = 0 }) => {
  const guide = MODULE_GUIDES[moduleId];
  const [visible, setVisible] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (!guide) {
      setVisible(false);
      return;
    }
    const done = loadDoneMap();
    if (!done[moduleId]) {
      setStepIdx(0);
      setVisible(true);
    } else {
      setVisible(false);
    }
  }, [moduleId, guide]);

  useEffect(() => {
    if (forceOpenTick > 0 && guide) {
      setStepIdx(0);
      setVisible(true);
    }
  }, [forceOpenTick, guide]);

  if (!visible || !guide) return null;

  const step = guide.steps[stepIdx] || guide.steps[0];
  const isLast = stepIdx >= guide.steps.length - 1;

  const finish = () => {
    const done = loadDoneMap();
    done[moduleId] = true;
    saveDoneMap(done);
    setVisible(false);
  };

  return (
    <div className="fixed bottom-5 right-5 z-40 w-[330px] rounded-xl bg-white dark:bg-slate-900 border border-ocean-500/40 shadow-2xl overflow-hidden text-xs">
      <div className="px-3.5 py-2.5 bg-ocean-600 text-white flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-semibold">
          <Sparkles className="w-3.5 h-3.5" />
          <span>{guide.name} · 快速上手</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] opacity-90">
            {stepIdx + 1} / {guide.steps.length}
          </span>
          <button
            onClick={finish}
            title="跳过引导"
            className="p-0.5 rounded hover:bg-white/20"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-3.5 space-y-2.5">
        <div className="font-semibold text-slate-800 dark:text-slate-100 text-[13px]">{step.title}</div>
        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{step.desc}</p>

        <div className="flex items-center justify-between pt-1">
          <button
            onClick={finish}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-[11px]"
          >
            不再提示
          </button>
          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <button
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-0.5"
              >
                <ChevronLeft className="w-3 h-3" /> 上一步
              </button>
            )}
            {isLast ? (
              <button
                onClick={finish}
                className="px-3 py-1 rounded-md bg-ocean-600 hover:bg-ocean-700 text-white font-medium"
              >
                开始使用
              </button>
            ) : (
              <button
                onClick={() => setStepIdx((i) => Math.min(guide.steps.length - 1, i + 1))}
                className="px-3 py-1 rounded-md bg-ocean-600 hover:bg-ocean-700 text-white font-medium flex items-center gap-0.5"
              >
                下一步 <ChevronRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const GuideHelpButton: React.FC<{
  visible: boolean;
  onClick: () => void;
}> = ({ visible, onClick }) => {
  if (!visible) return null;
  return (
    <button
      onClick={onClick}
      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
      title="查看当前模块 3 步使用引导"
    >
      <HelpCircle className="w-4 h-4" />
    </button>
  );
};
