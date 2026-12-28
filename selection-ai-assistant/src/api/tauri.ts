import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type AiProviderKind = 'openAiCompatible' | 'anthropic' | 'gemini';

export type ProviderConfigView = {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  providerKind: AiProviderKind;
  apiKeyConfigured: boolean;
  apiKeyRef: string;
  customHeadersConfigured: boolean;
};

export type SecretUpdate =
  | { action: 'keep' }
  | { action: 'replace'; value: string }
  | { action: 'clear' };

export type ProviderUpdate = {
  originalProviderId: string | null;
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  providerKind: AiProviderKind;
  apiKey: SecretUpdate;
  apiKeyRef: string;
};

export type CloseButtonBehavior = 'ask' | 'minimizeToTray' | 'exitApp';
export type OutputTargetPreset =
  | 'auto'
  | 'chinese'
  | 'english'
  | 'japanese'
  | 'korean'
  | 'classicalChinese'
  | 'oracleBone'
  | 'pictograph'
  | 'morseCode'
  | 'custom';
export type ReplacementTargetLanguage = OutputTargetPreset;
export type TargetPresetKind = 'replacement' | 'translation';

export type AppBehaviorConfig = {
  hotkey: string;
  launchAtStartup: boolean;
  startMinimizedToTray: boolean;
  closeButtonBehavior: CloseButtonBehavior;
  replacementTargetLanguage: ReplacementTargetLanguage;
  replacementCustomTarget: string;
  translationTargetLanguage: OutputTargetPreset;
  translationCustomTarget: string;
};

export type RuntimePreferences = AppBehaviorConfig;

export type SettingsConfigView = {
  defaultProviderId: string | null;
  providers: ProviderConfigView[];
  hotkey: string;
  launchAtStartup: boolean;
  clipboardFallbackEnabled: boolean;
  startMinimizedToTray: boolean;
  closeButtonBehavior: CloseButtonBehavior;
  replacementTargetLanguage: ReplacementTargetLanguage;
  replacementCustomTarget: string;
  translationTargetLanguage: OutputTargetPreset;
  translationCustomTarget: string;
  disabledApps: string[];
};

export type PlatformId = 'windows' | 'macos' | 'linux' | 'unknown';

export type PlatformFeatureStatus = 'supported' | 'unsupported' | 'permissionRequired' | 'unavailable';

export type PlatformCapabilities = {
  platform: PlatformId;
  automaticSelection: PlatformFeatureStatus;
  globalInputMonitor: PlatformFeatureStatus;
  selectionReader: PlatformFeatureStatus;
  selectionAnchorReader: PlatformFeatureStatus;
  clipboardFallback: PlatformFeatureStatus;
  manualHotkey: PlatformFeatureStatus;
  permissionCheck: PlatformFeatureStatus;
  permissionNote: string | null;
};

export function getPlatformCapabilities(): Promise<PlatformCapabilities> {
  return invoke<PlatformCapabilities>('get_platform_capabilities');
}

export function getConfig(): Promise<SettingsConfigView> {
  return invoke<SettingsConfigView>('get_config');
}

export function getRuntimePreferences(): Promise<RuntimePreferences> {
  return invoke<RuntimePreferences>('get_runtime_preferences');
}

export function saveProviderConfig(provider: ProviderUpdate): Promise<SettingsConfigView> {
  return invoke<SettingsConfigView>('save_provider_config', { provider });
}

export function setDefaultProvider(providerId: string): Promise<SettingsConfigView> {
  return invoke<SettingsConfigView>('set_default_provider', { providerId });
}

export function deleteProvider(providerId: string): Promise<SettingsConfigView> {
  return invoke<SettingsConfigView>('delete_provider', { providerId });
}

export function saveAppBehaviorConfig(preferences: AppBehaviorConfig): Promise<RuntimePreferences> {
  return invoke<RuntimePreferences>('save_app_behavior_config', { preferences });
}

export function saveOutputTargetPreferences(
  kind: TargetPresetKind,
  targetLanguage: OutputTargetPreset,
  customTarget: string,
): Promise<RuntimePreferences> {
  return invoke<RuntimePreferences>('save_output_target_preferences', { kind, targetLanguage, customTarget });
}

export function confirmMainWindowClose(behavior: CloseButtonBehavior): Promise<RuntimePreferences> {
  return invoke<RuntimePreferences>('confirm_main_window_close', { behavior });
}

export function listProviderModels(provider: ProviderUpdate): Promise<string[]> {
  return invoke<string[]>('list_provider_models', { provider });
}

export type TestProviderConnectionResult = {
  success: boolean;
  modelCount: number;
  modelListAvailable: boolean;
};

export function testProviderConnection(provider: ProviderUpdate): Promise<TestProviderConnectionResult> {
  return invoke<TestProviderConnectionResult>('test_provider_connection', { provider });
}

export type UiAction =
  | 'translateExplain'
  | 'translateOnly'
  | 'explain'
  | 'summarize'
  | 'codeExplain'
  | 'errorExplain'
  | 'expandPrompt'
  | 'menuFallback';

export type Point = {
  x: number;
  y: number;
};

export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PanelContext = {
  selection: {
    id?: string;
    text: string;
    sourceApp: string;
    windowTitle: string;
    anchorRect?: Rect | null;
    fallbackPoint?: Point;
    selectionRects?: Rect[];
    explicitAnchor?: Point | null;
  };
  action: UiAction;
  autoRun?: boolean;
};

export function runAiAction(request: {
  requestId: string;
  action: UiAction;
  text: string;
  targetLanguage?: string;
}): Promise<{ requestId: string }> {
  return invoke<{ requestId: string }>('run_ai_action', { request });
}

export function runAiFollowUp(request: {
  requestId: string;
  originalText: string;
  previousAnswer: string;
  question: string;
}): Promise<{ requestId: string }> {
  return invoke<{ requestId: string }>('run_ai_follow_up', { request });
}

export function cancelAiRequest(requestId: string): Promise<void> {
  return invoke<void>('cancel_ai_request', { requestId });
}

export type SourceTextContext = {
  text: string;
};

export function getLatestPanelContext(): Promise<PanelContext | null> {
  return invoke<PanelContext | null>('get_latest_panel_context');
}

export function getLatestSourceTextContext(): Promise<SourceTextContext | null> {
  return invoke<SourceTextContext | null>('get_latest_source_text_context');
}

export function hideAiPanel(): Promise<void> {
  return invoke<void>('hide_ai_panel');
}

export function showSourceTextWindow(text: string): Promise<void> {
  return invoke<void>('show_source_text_window', { text });
}

export function hideSourceTextWindow(): Promise<void> {
  return invoke<void>('hide_source_text_window');
}

export function startDragAiPanel(): Promise<void> {
  return getCurrentWindow().startDragging();
}

export function startDragSourceTextWindow(): Promise<void> {
  return getCurrentWindow().startDragging();
}

export function startDragTranslateResultWindow(): Promise<void> {
  return getCurrentWindow().startDragging();
}

export type WindowResizeDirection =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West';

export function startResizeTranslateResultWindow(direction: WindowResizeDirection = 'SouthEast'): Promise<void> {
  return getCurrentWindow().startResizeDragging(direction);
}

export function showAiPanel(position: Point): Promise<void> {
  return invoke<void>('show_ai_panel', { position });
}

export function hideFloatingButton(): Promise<void> {
  return invoke<void>('hide_floating_button');
}

export function showReplacementPresetPanel(kind: TargetPresetKind = 'replacement'): Promise<void> {
  return invoke<void>('show_replacement_preset_panel', { kind });
}

export function setReplacementPresetPanelExpanded(expanded: boolean): Promise<void> {
  return invoke<void>('set_replacement_preset_panel_expanded', { expanded });
}

export function focusFloatingButton(): Promise<void> {
  return invoke<void>('focus_floating_button');
}

export function hideReplacementPresetPanel(): Promise<void> {
  return invoke<void>('hide_replacement_preset_panel');
}

export function showTranslateResult(
  position: Point,
  originalText: string,
  translatedText: string,
  selectionRects: Rect[] = [],
  requestId?: string,
): Promise<void> {
  return invoke<void>('show_translate_result', { position, originalText, translatedText, selectionRects, requestId });
}

export function showScreenshotOverlay(position: Point): Promise<void> {
  return invoke<void>('show_screenshot_overlay', { position });
}

export function cancelScreenshotTranslate(): Promise<void> {
  return invoke<void>('cancel_screenshot_translate');
}

export function runScreenshotTranslate(request: {
  requestId: string;
  rect: Rect;
  viewportSize?: { width: number; height: number };
  targetLanguage?: string;
}): Promise<{ requestId: string }> {
  return invoke<{ requestId: string }>('run_screenshot_translate', { request });
}

export type TranslateResultPayload = {
  requestId?: string | null;
  originalText: string;
  translatedText: string;
};

export type TranslateResultDelta = { requestId?: string | null; delta: string };

/** 流式翻译收尾：`translatedText` 是完整译文，`error` 存在时表示未能正常完成。 */
export type TranslateResultDone = {
  requestId?: string | null;
  translatedText?: string | null;
  error?: string | null;
};

export function hideTranslateResult(): Promise<void> {
  return invoke<void>('hide_translate_result');
}

export function replaceSelectedText(text: string, selectionId?: string): Promise<void> {
  return invoke<void>('replace_selected_text', { text, selectionId });
}

export async function openPanelFromFloatingButton(): Promise<void> {
  await invoke('open_panel_for_current_selection');
}

export function formatCommandError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const commandError = err as { code?: unknown; message?: unknown };
    const message = typeof commandError.message === 'string' ? commandError.message : String(err);

    if (commandError.code === 'api_key_missing') {
      return '请在设置中填写 API 密钥，或配置 SELECTION_AI_API_KEY 环境变量。';
    }
    if (commandError.code === 'provider_model_list_failed') {
      return `服务商模型接口请求失败：${message}`;
    }
    if (commandError.code === 'provider_stream_failed') {
      return `AI 服务商请求失败：${message}`;
    }
    if (commandError.code === 'provider_stream_timeout') {
      return 'AI 服务商响应超时，请稍后重试或检查服务商配置。';
    }
    if (commandError.code === 'provider_missing') {
      return `请先配置默认 AI 服务商。${message ? ` ${message}` : ''}`.trim();
    }

    return message;
  }
  return String(err);
}

export function copyToClipboard(text: string): Promise<void> {
  return invoke<void>('copy_to_clipboard', { text });
}
