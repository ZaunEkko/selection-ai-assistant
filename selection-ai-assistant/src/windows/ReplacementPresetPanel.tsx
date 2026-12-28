import { useEffect, useRef, useState } from 'react';
import {
  focusFloatingButton,
  formatCommandError,
  getRuntimePreferences,
  saveOutputTargetPreferences,
  setReplacementPresetPanelExpanded,
  type AppBehaviorConfig,
  type OutputTargetPreset,
  type TargetPresetKind,
} from '../api/tauri';
import { isImeKeyEvent } from '../lib/keyboard';
import { OUTPUT_TARGET_OPTIONS, type OutputTargetOption } from '../lib/outputTargets';
import { useWindowEvents } from '../lib/windowEvents';

type TargetPresetContext = {
  kind: TargetPresetKind;
};

const DEFAULT_APP_BEHAVIOR: AppBehaviorConfig = {
  hotkey: 'Ctrl+Alt+A',
  launchAtStartup: false,
  startMinimizedToTray: false,
  closeButtonBehavior: 'ask',
  replacementTargetLanguage: 'auto',
  replacementCustomTarget: '',
  translationTargetLanguage: 'auto',
  translationCustomTarget: '',
};

function appBehaviorFromConfig(config: AppBehaviorConfig): AppBehaviorConfig {
  return {
    hotkey: config.hotkey,
    launchAtStartup: config.launchAtStartup,
    startMinimizedToTray: config.startMinimizedToTray,
    closeButtonBehavior: config.closeButtonBehavior,
    replacementTargetLanguage: config.replacementTargetLanguage,
    replacementCustomTarget: config.replacementCustomTarget,
    translationTargetLanguage: config.translationTargetLanguage,
    translationCustomTarget: config.translationCustomTarget,
  };
}

function selectedTarget(behavior: AppBehaviorConfig, kind: TargetPresetKind): OutputTargetPreset {
  return kind === 'translation' ? behavior.translationTargetLanguage : behavior.replacementTargetLanguage;
}

function selectedCustomTarget(behavior: AppBehaviorConfig, kind: TargetPresetKind): string {
  return kind === 'translation' ? behavior.translationCustomTarget : behavior.replacementCustomTarget;
}

function targetLabel(behavior: AppBehaviorConfig, kind: TargetPresetKind): string {
  const target = selectedTarget(behavior, kind);
  if (target === 'custom') {
    return selectedCustomTarget(behavior, kind).trim() || '自定义';
  }

  return OUTPUT_TARGET_OPTIONS.find((option) => option.value === target)?.label ?? '自动';
}

function panelCopy(kind: TargetPresetKind) {
  if (kind === 'translation') {
    return {
      aria: '翻译输出目标设置',
      current: '翻译为',
      options: '选择翻译输出目标',
      emptyCustom: '输入自定义输出目标后回车保存',
      placeholder: '甲骨文风格 / 象形文字 / 摩斯密码',
    };
  }

  return {
    aria: '替换输出目标设置',
    current: '替换为',
    options: '选择替换输出目标',
    emptyCustom: '输入自定义输出目标后回车保存',
    placeholder: '韩语敬语 / 日文口语 / 文言文',
  };
}

export function ReplacementPresetPanel() {
  const [kind, setKind] = useState<TargetPresetKind>('replacement');
  const [appBehavior, setAppBehavior] = useState<AppBehaviorConfig>(DEFAULT_APP_BEHAVIOR);
  const [customTargetDraft, setCustomTargetDraft] = useState('');
  const [isCustomEditing, setIsCustomEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentLabel = targetLabel(appBehavior, kind);
  const currentTarget = selectedTarget(appBehavior, kind);
  const copy = panelCopy(kind);

  const loadTokenRef = useRef(0);

  /** 每次弹出都重新读取：面板里未保存的“自定”选择，或设置页改过的值，都不该残留。 */
  async function reloadPreferences() {
    const token = loadTokenRef.current + 1;
    loadTokenRef.current = token;
    try {
      const config = await getRuntimePreferences();
      if (loadTokenRef.current === token) setAppBehavior(appBehaviorFromConfig(config));
    } catch (err) {
      if (loadTokenRef.current === token) setError(formatCommandError(err));
    }
  }

  useWindowEvents(
    {
      target_preset_context: (context: TargetPresetContext) => {
        setKind(context.kind);
        setIsCustomEditing(false);
        setError(null);
        void reloadPreferences();
      },
    },
    (err) => setError(formatCommandError(err)),
  );

  useEffect(() => {
    void reloadPreferences();
    return () => {
      loadTokenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    setCustomTargetDraft(selectedCustomTarget(appBehavior, kind));
  }, [
    appBehavior.replacementCustomTarget,
    appBehavior.replacementTargetLanguage,
    appBehavior.translationCustomTarget,
    appBehavior.translationTargetLanguage,
    kind,
  ]);

  useEffect(() => {
    void setReplacementPresetPanelExpanded(isCustomEditing || saving || Boolean(error)).catch((err: unknown) =>
      console.error('调整输出目标面板大小失败:', formatCommandError(err)),
    );
  }, [error, isCustomEditing, saving]);

  async function persistTargetConfig(
    targetLanguage: OutputTargetPreset,
    { keepEditing = false }: { keepEditing?: boolean } = {},
  ) {
    const normalizedCustomTarget = customTargetDraft.trim();
    if (targetLanguage === 'custom' && !normalizedCustomTarget) {
      setAppBehavior({
        ...appBehavior,
        ...(kind === 'translation'
          ? { translationTargetLanguage: 'custom' as const }
          : { replacementTargetLanguage: 'custom' as const }),
      });
      setIsCustomEditing(true);
      setError(copy.emptyCustom);
      return;
    }

    const preferences: AppBehaviorConfig = {
      ...appBehavior,
      ...(kind === 'translation'
        ? {
            translationTargetLanguage: targetLanguage,
            translationCustomTarget:
              targetLanguage === 'custom' ? normalizedCustomTarget : appBehavior.translationCustomTarget,
          }
        : {
            replacementTargetLanguage: targetLanguage,
            replacementCustomTarget:
              targetLanguage === 'custom' ? normalizedCustomTarget : appBehavior.replacementCustomTarget,
          }),
    };

    // 作废尚未返回的读取，避免旧值覆盖刚做的选择。
    loadTokenRef.current += 1;
    setSaving(true);
    setError(null);
    setAppBehavior(preferences);

    try {
      const next = await saveOutputTargetPreferences(
        kind,
        targetLanguage,
        targetLanguage === 'custom' ? normalizedCustomTarget : selectedCustomTarget(appBehavior, kind),
      );
      const nextBehavior = appBehaviorFromConfig(next);
      setAppBehavior(nextBehavior);
      setCustomTargetDraft(selectedCustomTarget(nextBehavior, kind));
      if (keepEditing) return;
      setIsCustomEditing(false);
      try {
        await focusFloatingButton();
      } catch (focusError) {
        console.error('恢复迷你操作条焦点失败:', formatCommandError(focusError));
      }
    } catch (err) {
      setAppBehavior(appBehavior);
      setError(formatCommandError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleTargetOptionClick(option: OutputTargetOption) {
    if (option.value === 'custom') {
      setIsCustomEditing(true);
      if (!customTargetDraft.trim()) {
        setAppBehavior({
          ...appBehavior,
          ...(kind === 'translation'
            ? { translationTargetLanguage: 'custom' as const }
            : { replacementTargetLanguage: 'custom' as const }),
        });
        setError(null);
        return;
      }
    } else {
      setIsCustomEditing(false);
    }

    // 选“自定”时沿用已保存的目标立即生效，同时保留输入框和焦点以便继续修改。
    await persistTargetConfig(option.value, { keepEditing: option.value === 'custom' });
  }

  return (
    <main className="replacement-preset-window">
      <section className="replacement-preset-panel" aria-label={copy.aria}>
        <div className="replacement-preset-strip">
          <span className="replacement-preset-current" title={`${copy.current}：${currentLabel}`}>
            {copy.current} <strong>{currentLabel}</strong>
          </span>
          <div className="replacement-language-options" role="group" aria-label={copy.options}>
            {OUTPUT_TARGET_OPTIONS.map((option) => (
              <button
                key={option.value}
                className="replacement-language-option"
                type="button"
                title={option.title}
                aria-pressed={currentTarget === option.value}
                onClick={() => void handleTargetOptionClick(option)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {isCustomEditing ? (
          <label className="replacement-custom-target">
            <input
              className="ui-input"
              type="text"
              value={customTargetDraft}
              placeholder={copy.placeholder}
              autoFocus
              onChange={(event) => setCustomTargetDraft(event.target.value)}
              onKeyDown={(event) => {
                // Let the IME finish selecting a candidate before saving.
                if (isImeKeyEvent({ isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void persistTargetConfig('custom');
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setIsCustomEditing(false);
                  setError(null);
                  void reloadPreferences();
                }
              }}
            />
            <button type="button" className="btn btn--soft" disabled={saving} onClick={() => void persistTargetConfig('custom')}>
              保存
            </button>
          </label>
        ) : null}
        {error || saving ? (
          <p className="replacement-preset-message" role={error ? 'alert' : 'status'}>
            {error ?? '保存中…'}
          </p>
        ) : null}
      </section>
    </main>
  );
}
