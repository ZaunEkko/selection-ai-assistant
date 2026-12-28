import type { OutputTargetPreset } from '../api/tauri';

export type OutputTargetOption = {
  value: OutputTargetPreset;
  label: string;
  title: string;
  /** 写进提示词的目标语言；`auto` 和 `custom` 没有固定值。 */
  targetLanguage?: string;
};

export const OUTPUT_TARGET_OPTIONS: OutputTargetOption[] = [
  { value: 'auto', label: '自动', title: '中英自动互译' },
  { value: 'chinese', label: '中文', title: '输出中文', targetLanguage: '中文' },
  { value: 'english', label: '英文', title: '输出英文', targetLanguage: '英文' },
  { value: 'japanese', label: '日文', title: '输出日文', targetLanguage: '日文' },
  { value: 'korean', label: '韩文', title: '输出韩文', targetLanguage: '韩文' },
  { value: 'classicalChinese', label: '文言', title: '改写成文言文', targetLanguage: '文言文' },
  { value: 'oracleBone', label: '甲骨', title: '甲骨文风格近似转写', targetLanguage: '甲骨文风格近似转写' },
  { value: 'pictograph', label: '象形', title: '象形文字风格近似转写', targetLanguage: '象形文字风格近似转写' },
  { value: 'morseCode', label: '摩斯', title: '转换成摩斯密码', targetLanguage: '摩斯密码' },
  { value: 'custom', label: '自定', title: '自定义输出或转换目标' },
];

export function resolveTargetLanguage(preset: OutputTargetPreset, customTarget: string): string | undefined {
  if (preset === 'custom') return customTarget.trim() || undefined;
  return OUTPUT_TARGET_OPTIONS.find((option) => option.value === preset)?.targetLanguage;
}
