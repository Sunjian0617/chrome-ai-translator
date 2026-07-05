import type { TranslationSegment } from "./types";

export type TranslationBatch = {
  id: string;
  segments: TranslationSegment[];
  characterCount: number;
};

export type BatchOptions = {
  maxCharacters: number;
  firstBatchMaxCharacters?: number;
};

const countCharacters = (segments: TranslationSegment[]): number =>
  segments.reduce((total, segment) => total + segment.text.length, 0);

export const createTranslationBatches = (
  segments: TranslationSegment[],
  options: BatchOptions
): TranslationBatch[] => {
  const batches: TranslationBatch[] = [];
  let current: TranslationSegment[] = [];

  const getCurrentMaxCharacters = (): number =>
    batches.length === 0
      ? options.firstBatchMaxCharacters ?? options.maxCharacters
      : options.maxCharacters;

  const flush = () => {
    if (current.length === 0) return;
    batches.push({
      id: `batch-${batches.length + 1}`,
      segments: current,
      characterCount: countCharacters(current)
    });
    current = [];
  };

  for (const segment of segments) {
    const maxCharacters = getCurrentMaxCharacters();
    const nextCount = countCharacters([...current, segment]);
    if (current.length > 0 && nextCount > maxCharacters) {
      flush();
    }
    current.push(segment);
    if (segment.text.length > getCurrentMaxCharacters()) {
      flush();
    }
  }

  flush();
  return batches;
};
