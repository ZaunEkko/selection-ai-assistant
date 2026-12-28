import { FormEvent, useEffect, useState } from 'react';
import {
  confirmMainWindowClose,
  deleteProvider,
  formatCommandError,
  getConfig,
  getPlatformCapabilities,
  saveAppBehaviorConfig,
  saveProviderConfig,
  setDefaultProvider,
  type AppBehaviorConfig,
  type CloseButtonBehavior,
  type PlatformCapabilities,
  type ProviderUpdate,
  type SettingsConfigView,
} from '../api/tauri';
import { ProviderForm } from '../components/ProviderForm';
import { UpdateSettings } from '../components/UpdateSettings';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { HotkeyInput } from '../components/ui/HotkeyInput';
import { CloseIcon } from '../components/ui/icons';
import { Select, type SelectOption } from '../components/ui/Select';
import { Switch } from '../components/ui/Switch';
import { useWindowEvents } from '../lib/windowEvents';

type Feedback = {
  kind: 'status' | 'error';
  message: string;
};

const closeBehaviorOptions: Array<SelectOption<CloseButtonBehavior>> = [
  { value: 'ask', label: '首次关闭时询问并记住选择' },
  { value: 'minimizeToTray', label: '最小化到后台' },
  { value: 'exitApp', label: '直接退出应用' },
];

/** 正在编辑哪个服务商：默认服务商、指定服务商，或新建。 */
type ProviderEditing = { mode: 'default' } | { mode: 'existing'; id: string } | { mode: 'new' };

function appBehaviorFrom(config: AppBehaviorConfig): AppBehaviorConfig {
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

const defaultAppBehavior: AppBehaviorConfig = {
  hotkey: 'Ctrl+Alt+A',
  launchAtStartup: false,
  startMinimizedToTray: false,
  closeButtonBehavior: 'ask',
  replacementTargetLanguage: 'auto',
  replacementCustomTarget: '',
  translationTargetLanguage: 'auto',
  translationCustomTarget: '',
};

function platformLabel(platform: PlatformCapabilities['platform']) {
  switch (platform) {
    case 'windows':
      return 'Windows';
    case 'macos':
      return 'macOS';
    case 'linux':
      return 'Linux';
    default:
      return '未知平台';
  }
}

function capabilityStatusLabel(status: PlatformCapabilities['automaticSelection']) {
  switch (status) {
    case 'supported':
      return '已支持';
    case 'permissionRequired':
      return '需要系统权限/平台实现';
    case 'unsupported':
      return '暂不支持';
    case 'unavailable':
      return '暂不可用';
  }
}

function PlatformCapabilitySummary({ capabilities }: { capabilities: PlatformCapabilities }) {
  const automaticSelectionLimited = capabilities.automaticSelection !== 'supported';

  return (
    <>
      <p>当前平台：{platformLabel(capabilities.platform)}</p>
      <dl className="platform-capability-list">
        <div>
          <dt>自动划词</dt>
          <dd>{capabilityStatusLabel(capabilities.automaticSelection)}</dd>
        </div>
        <div>
          <dt>输入监听</dt>
          <dd>{capabilityStatusLabel(capabilities.globalInputMonitor)}</dd>
        </div>
        <div>
          <dt>选区读取</dt>
          <dd>{capabilityStatusLabel(capabilities.selectionReader)}</dd>
        </div>
      </dl>
      {automaticSelectionLimited && (
        <p className="platform-capability-warning">
          当前平台暂未支持自动划词；可使用快捷键或手动输入文本复用 AI 面板，macOS/Linux 贡献者主要需要补系统层 backend。
        </p>
      )}
      {capabilities.permissionNote && <p className="field-help">{capabilities.permissionNote}</p>}
    </>
  );
}

export function Settings() {
  const [config, setConfig] = useState<SettingsConfigView | null>(null);
  const [platformCapabilities, setPlatformCapabilities] = useState<PlatformCapabilities | null>(null);
  const [appBehavior, setAppBehavior] = useState<AppBehaviorConfig>(defaultAppBehavior);
  const [behaviorSaving, setBehaviorSaving] = useState(false);
  const [behaviorFeedback, setBehaviorFeedback] = useState<Feedback | null>(null);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProviderEditing>({ mode: 'default' });
  // 主动切换编辑对象时重新挂载表单，清掉上一个服务商的提示和模型列表。
  const [formKey, setFormKey] = useState(0);
  const [pendingDeletion, setPendingDeletion] = useState<{ id: string; name: string } | null>(null);
  const providers = config?.providers ?? [];
  const defaultProvider = providers.find((provider) => provider.id === config?.defaultProviderId) ?? providers[0];
  const selectedProvider =
    editing.mode === 'new'
      ? undefined
      : editing.mode === 'existing'
        ? (providers.find((provider) => provider.id === editing.id) ?? defaultProvider)
        : defaultProvider;

  function startEditing(next: ProviderEditing) {
    setEditing(next);
    setFormKey((key) => key + 1);
  }

  useEffect(() => {
    getConfig()
      .then((loadedConfig) => {
        setConfig(loadedConfig);
        setAppBehavior(appBehaviorFrom(loadedConfig));
      })
      .catch((err) => setError(formatCommandError(err)));
  }, []);

  useEffect(() => {
    getPlatformCapabilities()
      .then(setPlatformCapabilities)
      .catch((err) => setError(formatCommandError(err)));
  }, []);

  useWindowEvents(
    { main_close_confirmation_requested: () => setClosePromptOpen(true) },
    (err) => setError(formatCommandError(err)),
  );

  async function handleSave(provider: ProviderUpdate) {
    const next = await saveProviderConfig(provider);
    setConfig(next);
    setEditing({ mode: 'existing', id: provider.id.trim() });
  }

  async function handleSetDefaultProvider(providerId: string) {
    try {
      const next = await setDefaultProvider(providerId);
      setConfig(next);
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function handleDeleteProvider(providerId: string) {
    setPendingDeletion(null);
    try {
      const next = await deleteProvider(providerId);
      setConfig(next);
      if (selectedProvider?.id === providerId) startEditing({ mode: 'default' });
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function handleSaveAppBehavior(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBehaviorSaving(true);
    setBehaviorFeedback({ kind: 'status', message: '正在保存设置…' });

    try {
      // 翻译、替换目标由操作条的目标面板维护，设置页打开期间可能已经改过；
      // 保存前取最新值，避免用旧值覆盖回去。
      const latest = await getConfig();
      const next = await saveAppBehaviorConfig({
        ...appBehavior,
        replacementTargetLanguage: latest.replacementTargetLanguage,
        replacementCustomTarget: latest.replacementCustomTarget,
        translationTargetLanguage: latest.translationTargetLanguage,
        translationCustomTarget: latest.translationCustomTarget,
      });
      setConfig((current) => (current ? { ...current, ...next } : current));
      setAppBehavior(appBehaviorFrom(next));
      setBehaviorFeedback({ kind: 'status', message: '已保存设置。' });
    } catch (err) {
      setBehaviorFeedback({ kind: 'error', message: `保存设置失败：${formatCommandError(err)}` });
    } finally {
      setBehaviorSaving(false);
    }
  }

  async function handleClosePromptChoice(behavior: CloseButtonBehavior) {
    setClosePromptOpen(false);

    try {
      const next = await confirmMainWindowClose(behavior);
      setConfig((current) => (current ? { ...current, ...next } : current));
      setAppBehavior(appBehaviorFrom(next));
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  // 配置读取完成前不允许编辑，否则保存会用默认值覆盖真实配置。
  const behaviorDisabled = behaviorSaving || config === null;

  return (
    <main className="settings-window">
      <header className="settings-hero">
        <p className="settings-kicker">Selection AI Assistant</p>
        <h1>设置</h1>
        <p>配置 OpenAI-compatible、Claude、Gemini 等多服务商协议、模型和本机隐私策略。</p>
      </header>

      {error && (
        <div className="settings-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="icon-button" aria-label="关闭提示" onClick={() => setError(null)}>
            <CloseIcon />
          </button>
        </div>
      )}

      <div className="settings-grid">
        <section className="settings-section settings-section--primary">
          <div className="settings-section-heading">
            <h2>{selectedProvider ? `编辑服务商：${selectedProvider.name || selectedProvider.id}` : '新建服务商'}</h2>
            <p>配置协议、接口地址和模型；新建的服务商保存后会成为默认。</p>
          </div>
          <ProviderForm key={formKey} providers={providers} initialProvider={selectedProvider} onSave={handleSave} />

          <section className="settings-section settings-section--embedded settings-section--behavior">
            <div className="settings-section-heading">
              <h2>启动、后台与截图快捷键</h2>
              <p>控制应用驻留方式、截图翻译入口和关闭窗口时的后台行为。</p>
            </div>
            <form className="app-behavior-form" onSubmit={handleSaveAppBehavior} aria-busy={behaviorSaving}>
              <div className="field">
                <label className="field-label" htmlFor="screenshot-hotkey">
                  截图翻译快捷键
                </label>
                <HotkeyInput
                  id="screenshot-hotkey"
                  value={appBehavior.hotkey}
                  disabled={behaviorDisabled}
                  aria-describedby="screenshot-hotkey-help"
                  onChange={(hotkey) => setAppBehavior({ ...appBehavior, hotkey })}
                />
                <p id="screenshot-hotkey-help" className="field-help">
                  点击后直接按下 Ctrl+Alt+字母。使用时拖拽选择区域，识别并翻译不可选中的文字。
                </p>
              </div>

              <Switch
                id="launch-at-startup"
                label="开机自启"
                description="Windows 登录时自动启动划词助手。"
                checked={appBehavior.launchAtStartup}
                disabled={behaviorDisabled}
                onChange={(launchAtStartup) => setAppBehavior({ ...appBehavior, launchAtStartup })}
              />
              <Switch
                id="start-minimized-to-tray"
                label="启动时最小化到后台"
                description="启动时不显示设置窗口，只保留托盘图标。"
                checked={appBehavior.startMinimizedToTray}
                disabled={behaviorDisabled}
                onChange={(startMinimizedToTray) => setAppBehavior({ ...appBehavior, startMinimizedToTray })}
              />

              <div className="field">
                <span id="close-behavior-label" className="field-label">
                  关闭按钮行为
                </span>
                <Select
                  aria-labelledby="close-behavior-label"
                  value={appBehavior.closeButtonBehavior}
                  options={closeBehaviorOptions}
                  disabled={behaviorDisabled}
                  onChange={(closeButtonBehavior) => setAppBehavior({ ...appBehavior, closeButtonBehavior })}
                />
              </div>

              <div className="form-footer">
                <button type="submit" className="btn btn--primary" disabled={behaviorDisabled}>
                  {behaviorSaving ? '正在保存设置…' : '保存设置'}
                </button>
                {behaviorFeedback && (
                  <p className="form-feedback" role={behaviorFeedback.kind === 'error' ? 'alert' : 'status'}>
                    {behaviorFeedback.message}
                  </p>
                )}
              </div>
            </form>
          </section>
        </section>

        <aside className="settings-side-panel" aria-label="当前配置概览">
          <section className="settings-section">
            <div className="settings-section-title">
              <h2>服务商</h2>
              <button type="button" className="btn btn--small" onClick={() => startEditing({ mode: 'new' })}>
                新建
              </button>
            </div>
            {providers.length > 0 ? (
              <ul className="provider-list">
                {providers.map((provider) => {
                  const isDefault = provider.id === defaultProvider?.id;
                  const isEditing = provider.id === selectedProvider?.id;
                  return (
                    <li key={provider.id} className={`provider-item${isEditing ? ' provider-item--active' : ''}`}>
                      <div className="provider-item-info">
                        <strong>
                          {provider.name} — {provider.model || '未设置模型'}
                        </strong>
                        {isDefault && <span className="badge">默认</span>}
                      </div>
                      <div className="provider-item-actions">
                        <button
                          type="button"
                          className="btn btn--small"
                          disabled={isEditing}
                          onClick={() => startEditing({ mode: 'existing', id: provider.id })}
                        >
                          {isEditing ? '编辑中' : '编辑'}
                        </button>
                        {!isDefault && (
                          <button
                            type="button"
                            className="btn btn--small"
                            onClick={() => void handleSetDefaultProvider(provider.id)}
                          >
                            设为默认
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn--small btn--danger-text"
                          onClick={() => setPendingDeletion({ id: provider.id, name: provider.name || provider.id })}
                        >
                          删除
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="field-help">尚未配置服务商。</p>
            )}
          </section>

          <UpdateSettings platform={platformCapabilities?.platform} />

          <section className="settings-section">
            <h2>平台支持</h2>
            {platformCapabilities ? (
              <PlatformCapabilitySummary capabilities={platformCapabilities} />
            ) : (
              <p className="field-help">正在读取平台能力…</p>
            )}
          </section>

          {config?.clipboardFallbackEnabled && (
            <section className="settings-section">
              <h2>隐私</h2>
              <p className="privacy-warning">
                剪贴板兜底会短暂模拟复制选中文本。即使应用会恢复原剪贴板，Windows 剪贴板历史或第三方剪贴板管理器仍可能短暂记录该内容。敏感应用默认禁用。
              </p>
            </section>
          )}

          {config && config.disabledApps.length > 0 && (
            <section className="settings-section">
              <h2>禁用应用</h2>
              <ul className="chip-list">
                {config.disabledApps.map((app) => (
                  <li key={app}>{app}</li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      {closePromptOpen && (
        <ConfirmDialog
          title="关闭 Selection AI Assistant？"
          description="可以最小化到后台继续响应划词，也可以直接退出应用。本次选择会写入设置，之后可在“启动、后台与截图快捷键”中修改。"
          actions={[
            { label: '直接关闭并记住', onSelect: () => void handleClosePromptChoice('exitApp') },
            {
              label: '最小化到后台并记住',
              tone: 'primary',
              onSelect: () => void handleClosePromptChoice('minimizeToTray'),
            },
          ]}
          onCancel={() => setClosePromptOpen(false)}
        />
      )}

      {pendingDeletion && (
        <ConfirmDialog
          title={`删除“${pendingDeletion.name}”？`}
          description="会同时删除它保存的 API 密钥，且无法恢复。"
          actions={[
            { label: '删除', tone: 'danger', onSelect: () => void handleDeleteProvider(pendingDeletion.id) },
          ]}
          onCancel={() => setPendingDeletion(null)}
        />
      )}
    </main>
  );
}
