import type {
  ExtensionSettings,
  ProviderConfig,
  ProviderDefinition,
  ProviderId
} from "./types";

export const PROVIDER_DEFINITIONS: ProviderDefinition[] = [
  {
    id: "openai",
    label: "OpenAI",
    transport: "openai-compatible",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    requiresBaseUrl: false
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    transport: "openai-compatible",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    requiresBaseUrl: false
  },
  {
    id: "gemini",
    label: "Gemini",
    transport: "gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash",
    requiresBaseUrl: false
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    transport: "openai-compatible",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "Qwen/Qwen3-30B-A3B",
    requiresBaseUrl: false
  },
  {
    id: "minimax",
    label: "MiniMax",
    transport: "openai-compatible",
    defaultBaseUrl: "https://api.minimax.chat/v1",
    defaultModel: "MiniMax-Text-01",
    requiresBaseUrl: false
  },
  {
    id: "kimi",
    label: "Kimi",
    transport: "openai-compatible",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-8k",
    requiresBaseUrl: false
  },
  {
    id: "glm",
    label: "GLM",
    transport: "openai-compatible",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-flash",
    requiresBaseUrl: false
  },
  {
    id: "custom-openai-compatible",
    label: "自定义 OpenAI 兼容接口",
    transport: "openai-compatible",
    defaultBaseUrl: "",
    defaultModel: "",
    requiresBaseUrl: true
  }
];

export const createDefaultProviderConfig = (
  definition: ProviderDefinition
): ProviderConfig => ({
  id: definition.id,
  label: definition.label,
  transport: definition.transport,
  apiKey: "",
  baseUrl: definition.defaultBaseUrl,
  model: definition.defaultModel
});

export const DEFAULT_SETTINGS: ExtensionSettings = {
  activeProviderId: "openai",
  targetLanguage: "zh-CN",
  providers: Object.fromEntries(
    PROVIDER_DEFINITIONS.map((definition) => [
      definition.id,
      createDefaultProviderConfig(definition)
    ])
  ) as Record<ProviderId, ProviderConfig>,
  selectionAutoTranslate: true,
  selectionTriggerKey: "Control",
  selectionCustomTriggerKey: "",
  pageTranslateShortcut: "Ctrl+Shift+L"
};

export const getProviderDefinition = (
  id: ProviderId | string
): ProviderDefinition | undefined =>
  PROVIDER_DEFINITIONS.find((provider) => provider.id === id);

export const mergeSettings = (
  stored: Partial<ExtensionSettings> | undefined
): ExtensionSettings => {
  const providers = { ...DEFAULT_SETTINGS.providers };

  for (const definition of PROVIDER_DEFINITIONS) {
    const storedProvider = stored?.providers?.[definition.id];
    providers[definition.id] = {
      ...providers[definition.id],
      ...storedProvider,
      id: definition.id,
      label: definition.label,
      transport: definition.transport
    };
  }

  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    providers,
    selectionTriggerKey:
      stored?.selectionTriggerKey?.trim() || DEFAULT_SETTINGS.selectionTriggerKey,
    selectionCustomTriggerKey: stored?.selectionCustomTriggerKey?.trim() ?? "",
    pageTranslateShortcut:
      stored?.pageTranslateShortcut === undefined
        ? DEFAULT_SETTINGS.pageTranslateShortcut
        : stored.pageTranslateShortcut.trim()
  };
};
