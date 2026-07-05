export type ProviderId =
  | "openai"
  | "deepseek"
  | "gemini"
  | "siliconflow"
  | "minimax"
  | "kimi"
  | "glm"
  | "custom-openai-compatible";

export type ProviderTransport = "openai-compatible" | "gemini";

export type ProviderDefinition = {
  id: ProviderId;
  label: string;
  transport: ProviderTransport;
  defaultBaseUrl: string;
  defaultModel: string;
  requiresBaseUrl: boolean;
};

export type ProviderConfig = {
  id: ProviderId;
  label: string;
  transport: ProviderTransport;
  apiKey: string;
  baseUrl: string;
  model: string;
};

export type ExtensionSettings = {
  activeProviderId: ProviderId;
  targetLanguage: string;
  providers: Record<ProviderId, ProviderConfig>;
  selectionAutoTranslate: boolean;
  selectionTriggerKey: string;
  selectionCustomTriggerKey: string;
  pageTranslateShortcut: string;
};

export type PageContext = {
  summary: string;
  domainHints: string[];
  sourceLanguage: "en";
};

export type TranslationSegment = {
  id: string;
  text: string;
};

export type TranslationAction = "translate" | "preserve" | "skip";

export type TranslationItem = {
  id: string;
  action: TranslationAction;
  translation: string;
  note?: string;
};

export type TranslationResponse = {
  items: TranslationItem[];
};

export type PromptMessage = {
  role: "system" | "user";
  content: string;
};

export type PromptPayload = {
  messages: PromptMessage[];
  responseFormat: "json";
};

export type CacheKeyInput = {
  providerId: ProviderId | string;
  model: string;
  mode: "selection" | "page_batch";
  targetLanguage: string;
  contextSummary: string;
  sourceText: string;
};
