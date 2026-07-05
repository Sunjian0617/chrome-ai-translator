import type { CacheKeyInput } from "./types";

const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
};

const fallbackHash = (input: string): string => {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

export const createCacheKey = async (input: CacheKeyInput): Promise<string> => {
  const stable = stableStringify(input);
  const cryptoApi = globalThis.crypto?.subtle;

  if (!cryptoApi) {
    return `translator:${fallbackHash(stable)}`;
  }

  const digest = await cryptoApi.digest(
    "SHA-256",
    new TextEncoder().encode(stable)
  );
  const bytes = [...new Uint8Array(digest)];
  return `translator:${bytes
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
};

export class TranslationMemoryCache<T = unknown> {
  private readonly entries = new Map<string, T>();

  get(key: string): T | undefined {
    return this.entries.get(key);
  }

  set(key: string, value: T): void {
    this.entries.set(key, value);
  }

  clear(): void {
    this.entries.clear();
  }
}
