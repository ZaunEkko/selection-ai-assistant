import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  formatCommandError,
  listProviderModels,
  testProviderConnection,
  type AiProviderKind,
  type ProviderConfigView,
  type ProviderUpdate,
} from '../api/tauri';
import { ChevronDownIcon } from './ui/icons';
import { ModelCombobox } from './ui/ModelCombobox';
import { Select, type SelectOption } from './ui/Select';

type Props = {
  /** 所有已保存的服务商，用于识别预设是否已经配置过。 */
  providers: ProviderConfigView[];
  /** 正在编辑的服务商；为空表示新建。 */
  initialProvider?: ProviderConfigView;
  onSave: (provider: ProviderUpdate) => Promise<void>;
};

type ProviderDraft = {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  providerKind: AiProviderKind;
  apiKeyRef: string;
};

type Feedback = {
  kind: 'status' | 'error';
  message: string;
};

type ProviderPreset = {
  key: string;
  label: string;
  provider: ProviderDraft;
};

const providerPresets: ProviderPreset[] = [
  {
    key: 'openai',
    label: 'OpenAI',
    provider: {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://openai',
    },
  },
  {
    key: 'anthropic',
    label: 'Claude',
    provider: {
      id: 'anthropic',
      name: 'Claude',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-6',
      providerKind: 'anthropic',
      apiKeyRef: 'credential://anthropic',
    },
  },
  {
    key: 'gemini',
    label: 'Gemini',
    provider: {
      id: 'gemini',
      name: 'Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.5-flash',
      providerKind: 'gemini',
      apiKeyRef: 'credential://gemini',
    },
  },
  {
    key: 'zhipu',
    label: '智谱 Zhipu',
    provider: {
      id: 'zhipu',
      name: '智谱 Zhipu',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4.5',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://zhipu',
    },
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    provider: {
      id: 'deepseek',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://deepseek',
    },
  },
  {
    key: 'bailian',
    label: '阿里百炼 Bailian',
    provider: {
      id: 'bailian',
      name: '阿里百炼 Bailian',
      baseUrl: 'https://coding.dashscope.aliyuncs.com/v1',
      model: 'qwen-plus',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://bailian',
    },
  },
  {
    key: 'kimi',
    label: 'Kimi',
    provider: {
      id: 'kimi',
      name: 'Kimi',
      baseUrl: 'https://api.moonshot.cn/v1',
      model: 'moonshot-v1-8k',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://kimi',
    },
  },
  {
    key: 'minimax',
    label: 'Minimax',
    provider: {
      id: 'minimax',
      name: 'Minimax',
      baseUrl: 'https://api.minimax.io/v1',
      model: 'MiniMax-M1',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://minimax',
    },
  },
  {
    key: 'siliconflow',
    label: 'SiliconFlow',
    provider: {
      id: 'siliconflow',
      name: 'SiliconFlow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-V3',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://siliconflow',
    },
  },
  {
    key: 'aws-bedrock',
    label: 'AWS Bedrock',
    provider: {
      id: 'aws-bedrock',
      name: 'AWS Bedrock',
      baseUrl: 'https://bedrock-mantle.us-east-1.api.aws/v1',
      model: 'us.anthropic.claude-sonnet-4-5-20250929-v1:0',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://aws-bedrock',
    },
  },
  {
    key: 'volcengine',
    label: '火山方舟',
    provider: {
      id: 'volcengine',
      name: '火山方舟',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      model: 'doubao-seed-1-6',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://volcengine',
    },
  },
  {
    key: 'agentplan',
    label: 'AgentPlan',
    provider: {
      id: 'agentplan',
      name: 'AgentPlan',
      baseUrl: '',
      model: '',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://agentplan',
    },
  },
  {
    key: 'opencode',
    label: 'OpenCode',
    provider: {
      id: 'opencode',
      name: 'OpenCode',
      baseUrl: '',
      model: '',
      providerKind: 'openAiCompatible',
      apiKeyRef: 'credential://opencode',
    },
  },
];

const defaultProvider: ProviderDraft = {
  id: 'openrouter',
  name: 'OpenRouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  model: '',
  providerKind: 'openAiCompatible',
  apiKeyRef: 'credential://openrouter',
};

const presetOptions: Array<SelectOption<string>> = providerPresets.map(({ key, label }) => ({ value: key, label }));

const providerKindOptions: Array<SelectOption<AiProviderKind>> = [
  { value: 'openAiCompatible', label: 'OpenAI-compatible' },
  { value: 'anthropic', label: 'Claude / Anthropic Messages' },
  { value: 'gemini', label: 'Gemini Generative Language' },
];

const NO_MODELS: string[] = [];

/** 新建时的初始内容：默认模板的 id 已被占用时，换一份空白配置，避免保存时冲突。 */
function newProviderDraft(providers: ProviderConfigView[]): ProviderDraft {
  const usedIds = new Set(providers.map((provider) => provider.id));
  if (!usedIds.has(defaultProvider.id)) return defaultProvider;

  let id = 'custom';
  for (let suffix = 2; usedIds.has(id); suffix += 1) id = `custom-${suffix}`;
  return { id, name: '', baseUrl: '', model: '', providerKind: 'openAiCompatible', apiKeyRef: `credential://${id}` };
}

function providerDraftFromView(provider: ProviderConfigView): ProviderDraft {
  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    model: provider.model,
    providerKind: provider.providerKind,
    apiKeyRef: provider.apiKeyRef,
  };
}

export function ProviderForm({ providers, initialProvider, onSave }: Props) {
  const [provider, setProvider] = useState<ProviderDraft>(
    initialProvider ? providerDraftFromView(initialProvider) : newProviderDraft(providers),
  );
  const [presetKey, setPresetKey] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [originalProviderId, setOriginalProviderId] = useState<string | null>(initialProvider?.id ?? null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(initialProvider?.apiKeyConfigured ?? false);
  const [customHeadersConfigured, setCustomHeadersConfigured] = useState(
    initialProvider?.customHeadersConfigured ?? false,
  );
  const [saving, setSaving] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [models, setModels] = useState<string[]>(NO_MODELS);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const busy = saving || loadingModels || testing;

  // 切换默认、删除其他服务商都会换一份新的配置对象；只有内容真的变了才重置表单，
  // 否则会把还没保存的修改冲掉。
  const savedSnapshot = useMemo(() => JSON.stringify(initialProvider ?? null), [initialProvider]);

  useEffect(() => {
    const saved = JSON.parse(savedSnapshot) as ProviderConfigView | null;
    if (saved) loadSavedProvider(saved);
  }, [savedSnapshot]);

  function loadSavedProvider(saved: ProviderConfigView) {
    setProvider(providerDraftFromView(saved));
    setOriginalProviderId(saved.id);
    setApiKeyInput('');
    setClearApiKey(false);
    setApiKeyConfigured(saved.apiKeyConfigured);
    setCustomHeadersConfigured(saved.customHeadersConfigured);
  }

  function currentProviderUpdate(): ProviderUpdate {
    return {
      originalProviderId,
      ...provider,
      apiKey:
        apiKeyInput.length > 0
          ? { action: 'replace', value: apiKeyInput }
          : clearApiKey
            ? { action: 'clear' }
            : { action: 'keep' },
    };
  }

  function applyPreset(key: string) {
    const preset = providerPresets.find((item) => item.key === key);
    if (!preset) return;

    setPresetKey(key);
    setModels(NO_MODELS);

    // 已经保存过的服务商直接载入现有配置，避免用模板覆盖自定义的地址和模型。
    const saved = providers.find((item) => item.id === preset.provider.id);
    if (saved) {
      loadSavedProvider(saved);
      setFeedback({ kind: 'status', message: `“${saved.name}”已保存过，已载入现有配置。` });
      return;
    }

    setProvider(preset.provider);
    setOriginalProviderId(null);
    setApiKeyInput('');
    setClearApiKey(false);
    setApiKeyConfigured(false);
    setCustomHeadersConfigured(false);
    setFeedback(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (providers.some((item) => item.id === provider.id.trim() && item.id !== originalProviderId)) {
      setAdvancedOpen(true);
      setFeedback({ kind: 'error', message: `已存在 ID 为“${provider.id.trim()}”的服务商，请在高级设置中换一个 ID。` });
      return;
    }

    setSaving(true);
    setFeedback({ kind: 'status', message: '正在保存服务商配置…' });

    try {
      await onSave(currentProviderUpdate());
      setApiKeyInput('');
      setClearApiKey(false);
      setFeedback({ kind: 'status', message: '已保存服务商配置。' });
    } catch (err) {
      setFeedback({ kind: 'error', message: `保存失败：${formatCommandError(err)}` });
    } finally {
      setSaving(false);
    }
  }

  async function loadModels() {
    setLoadingModels(true);
    setFeedback({ kind: 'status', message: '正在加载模型列表…' });
    try {
      const loadedModels = await listProviderModels(currentProviderUpdate());
      setModels(loadedModels);
      setFeedback({ kind: 'status', message: `已加载 ${loadedModels.length} 个模型。` });
      if (loadedModels[0]) {
        setProvider((current) => (current.model ? current : { ...current, model: loadedModels[0] }));
      }
    } catch (err) {
      setFeedback({ kind: 'error', message: `加载模型失败：${formatCommandError(err)}` });
    } finally {
      setLoadingModels(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    setFeedback({ kind: 'status', message: '正在测试服务商连接…' });
    try {
      const result = await testProviderConnection(currentProviderUpdate());
      setFeedback({
        kind: 'status',
        message: result.modelListAvailable
          ? `连接成功，可用模型 ${result.modelCount} 个。`
          : '连接成功，模型列表不可用，已使用当前模型完成兼容性测试。',
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: `测试连接失败：${formatCommandError(err)}` });
    } finally {
      setTesting(false);
    }
  }

  return (
    <form className="provider-form" onSubmit={submit} aria-busy={busy}>
      <div className="field-row">
        <div className="field">
          <span id="provider-preset-label" className="field-label">
            厂商预设
          </span>
          <Select
            aria-labelledby="provider-preset-label"
            value={presetKey}
            options={presetOptions}
            placeholder="选择厂商模板"
            disabled={busy}
            onChange={applyPreset}
          />
        </div>
        <div className="field">
          <span id="provider-kind-label" className="field-label">
            协议类型
          </span>
          <Select
            aria-labelledby="provider-kind-label"
            aria-describedby="provider-kind-help"
            value={provider.providerKind}
            options={providerKindOptions}
            disabled={busy}
            onChange={(providerKind) => setProvider({ ...provider, providerKind })}
          />
        </div>
      </div>
      <p id="provider-kind-help" className="field-help">
        Claude 和 Gemini 使用官方原生协议，其余服务商一般选 OpenAI-compatible。
      </p>

      <div className="field">
        <label className="field-label" htmlFor="provider-name-input">
          名称
        </label>
        <input
          id="provider-name-input"
          className="ui-input"
          disabled={busy}
          value={provider.name}
          onChange={(event) => setProvider({ ...provider, name: event.target.value })}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor="provider-base-url-input">
          接口地址
        </label>
        <input
          id="provider-base-url-input"
          className="ui-input"
          disabled={busy}
          value={provider.baseUrl}
          placeholder="https://api.example.com/v1"
          spellCheck={false}
          onChange={(event) => setProvider({ ...provider, baseUrl: event.target.value })}
          aria-describedby="base-url-help"
        />
        <p id="base-url-help" className="field-help">
          填到版本号为止，例如 https://api.openai.com/v1，不要包含具体模型路径。
        </p>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="provider-api-key-input">
          API 密钥
        </label>
        <div className="field-inline">
          <input
            id="provider-api-key-input"
            className="ui-input"
            disabled={busy}
            type="password"
            autoComplete="off"
            value={apiKeyInput}
            placeholder={apiKeyConfigured && !clearApiKey ? '留空以保留已保存密钥' : '输入新的 API 密钥'}
            onChange={(event) => {
              setApiKeyInput(event.target.value);
              setClearApiKey(false);
            }}
            aria-describedby="api-key-help"
          />
          {apiKeyConfigured && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setApiKeyInput('');
                setClearApiKey((current) => !current);
              }}
            >
              {clearApiKey ? '撤销清除密钥' : '清除已保存密钥'}
            </button>
          )}
        </div>
        <p id="api-key-help" className="field-help">
          {clearApiKey
            ? '保存后会清除已保存的 API 密钥；SELECTION_AI_API_KEY 环境变量仍可作为兜底。'
            : apiKeyConfigured
              ? '已保存 API 密钥；留空会保持不变，输入新值会替换。密钥仍以明文保存在本机 settings 文件。'
              : 'API 密钥会以明文保存到本机 settings 文件；仍支持 SELECTION_AI_API_KEY 环境变量兜底。'}
        </p>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="provider-model-input">
          模型
        </label>
        <div className="field-inline">
          <ModelCombobox
            id="provider-model-input"
            value={provider.model}
            models={models}
            disabled={busy}
            aria-describedby="model-help"
            onChange={(model) => setProvider((current) => ({ ...current, model }))}
          />
          <button type="button" className="btn" onClick={loadModels} disabled={busy}>
            {loadingModels ? '正在加载模型…' : '加载模型列表'}
          </button>
        </div>
        <p id="model-help" className="field-help">
          可以直接填写模型名；加载列表后输入文字即可筛选。
        </p>
      </div>

      <details
        className="advanced-settings"
        open={advancedOpen}
        onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
      >
        <summary>
          <ChevronDownIcon />
          高级设置
        </summary>
        <div className="advanced-settings-body">
          <div className="field">
            <label className="field-label" htmlFor="provider-id-input">
              服务商 ID
            </label>
            <input
              id="provider-id-input"
              className="ui-input"
              disabled={busy}
              value={provider.id}
              spellCheck={false}
              onChange={(event) => setProvider({ ...provider, id: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="provider-api-key-ref-input">
              API 密钥引用
            </label>
            <input
              id="provider-api-key-ref-input"
              className="ui-input"
              disabled={busy}
              value={provider.apiKeyRef}
              spellCheck={false}
              onChange={(event) => setProvider({ ...provider, apiKeyRef: event.target.value })}
              aria-describedby="api-key-ref-help"
            />
            <p id="api-key-ref-help" className="field-help">
              可选标签，预留给未来系统凭据存储集成。
            </p>
          </div>
          {customHeadersConfigured && (
            <p className="field-help">已配置自定义请求头；保存时会保留现有值，但不会在界面或 IPC 中回显。</p>
          )}
        </div>
      </details>

      <div className="form-footer">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {saving ? '正在保存…' : '保存服务商'}
        </button>
        <button type="button" className="btn" onClick={testConnection} disabled={busy}>
          {testing ? '正在测试…' : '测试连接'}
        </button>
        {feedback && (
          <p className="form-feedback" role={feedback.kind === 'error' ? 'alert' : 'status'}>
            {feedback.message}
          </p>
        )}
      </div>
    </form>
  );
}
