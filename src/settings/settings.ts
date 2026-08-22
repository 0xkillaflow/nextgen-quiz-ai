import type { CheckMode } from '../core/model';
import { REASONING_EFFORTS, type ReasoningEffort } from '../ai/models';
import type { QuizRecord } from '../state/attempt-store';
import type { HistorySettings } from '../history/history-file';

/** Which text-model backend generation and chat calls go through. */
export type AiProviderKind = 'openai' | 'anthropic' | 'gemini';

/** OpenAI-specific configuration. Bring-your-own-key, OpenAI-compatible. */
export interface OpenAiSettings {
  /** Stored in plain text in `data.json` — see the warning in the settings tab. */
  apiKey: string;
  /** Override to point at an OpenAI-compatible gateway. */
  baseUrl: string;
  /** Cached from the last successful "Refresh" fetch, so the dropdown survives a restart. */
  availableModels: string[];
  /** Model used for quiz generation. */
  generationModel: string;
  /** Model used for the per-question "discuss with AI" chat. */
  chatModel: string;
  /**
   * How hard the chosen model should think, per job.
   *
   * Two settings rather than one: thinking pays for itself in the chat, where
   * one careful answer is the whole point, while generation spends it once per
   * chunk of source text — the same effort costs many times more there.
   *
   * Ignored, and never sent, for models that do not reason. `default` leaves
   * the choice to the provider.
   */
  generationReasoning: ReasoningEffort;
  chatReasoning: ReasoningEffort;
}

/** Everything the AI integration needs, independent of which provider is active. */
export interface AiSettings {
  provider: AiProviderKind;
  openai: OpenAiSettings;
  /** Question type keys the generator is allowed to produce, remembered from the last run. */
  enabledTypes: string[];
  /**
   * Seeds the Generate dialog's question count. Not exposed in the settings
   * tab: the right number depends on the note being turned into a quiz, so it
   * is chosen per generation and merely remembered here.
   */
  defaultCount: number;
  /** Empty means "match the language of the source text". */
  outputLanguage: string;
  /**
   * Written into the generated block's own keys, and remembered here for the
   * next run. Like the question count, this is a per-quiz decision made in the
   * Generate dialog — a set of drilled definitions wants shuffling, a walked
   * argument does not.
   */
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  /**
   * Whether the Generate dialog opens with AI marking switched on.
   *
   * Remembered rather than fixed: someone drilling vocabulary never wants it,
   * someone practising writing always does, and both reopen the dialog often.
   */
  aiReview: boolean;
  /** Free-text instructions from the last generation, offered again next time. */
  extraPrompt: string;
  /**
   * The user's own standing instructions for the generator.
   *
   * Empty means the built-in {@link DEFAULT_SYSTEM_PROMPT}. Stored empty
   * rather than pre-filled so that improvements to the default reach everyone
   * who never touched it, instead of only new installs.
   */
  systemPrompt: string;
  /** Characters per request before the note is split into several calls. */
  chunkSize: number;
}

/**
 * Bounds on the per-generation question count.
 *
 * Shared by the Generate dialog and by {@link mergeData}, so a remembered
 * value from an older release cannot seed the slider out of range.
 */
export const QUESTION_COUNT = { min: 5, max: 30 } as const;

/**
 * Upper bound on journal retention.
 *
 * A journal embeds the full source of every quiz revision its attempts still
 * reference, so retention is what decides whether the note stays readable;
 * ten attempts is already a long tail for one quiz.
 */
export const MAX_KEEP_ATTEMPTS = 10;

/**
 * What shuffling does when nobody has said otherwise.
 *
 * Generated blocks always write both keys explicitly, so this governs only
 * hand-written blocks that leave them out. Options are shuffled because a
 * fixed order teaches the position of the answer rather than the answer;
 * questions are not, because their order is usually the author's argument.
 */
export const DEFAULT_SHUFFLE = { questions: false, options: true } as const;

/** User-facing plugin settings. */
export interface QuizSettings {
  /** Default for blocks that do not set `checkMode:`. */
  checkMode: CheckMode;
  partialCredit: boolean;
  /** When false, attempts are neither stored nor scheduled for review. */
  trackProgress: boolean;
  /** Human-readable attempt journals written into the vault. */
  history: HistorySettings;
  ai: AiSettings;
}

/** The full shape of `data.json`. */
export interface PluginData {
  settings: QuizSettings;
  /** Attempt history and review schedule, keyed by quiz id. */
  records: Record<string, QuizRecord>;
}

export const DEFAULT_SETTINGS: QuizSettings = {
  checkMode: 'end',
  partialCredit: true,
  trackProgress: true,
  history: {
    enabled: true,
    folder: 'data/nextgen-quiz-ai',
    keepAttempts: MAX_KEEP_ATTEMPTS,
  },
  ai: {
    provider: 'openai',
    openai: {
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      availableModels: [],
      generationModel: 'gpt-4.1-mini',
      chatModel: 'gpt-4.1-mini',
      generationReasoning: 'default',
      chatReasoning: 'default',
    },
    enabledTypes: ['single', 'multi', 'text', 'match'],
    defaultCount: 10,
    outputLanguage: '',
    shuffleQuestions: DEFAULT_SHUFFLE.questions,
    shuffleOptions: DEFAULT_SHUFFLE.options,
    aiReview: false,
    extraPrompt: '',
    systemPrompt: '',
    chunkSize: 12_000,
  },
};

/** Falls back to the provider's own default for anything unrecognised. */
function effort(value: unknown): ReasoningEffort {
  return REASONING_EFFORTS.includes(value as ReasoningEffort) ? (value as ReasoningEffort) : 'default';
}

/** Keeps a stored number inside the range the UI can actually represent. */
function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Shape `ai` had before OpenAI settings moved under `ai.openai`. */
interface LegacyAiSettings {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

/** Shuffling used to be a plugin-wide default, set in the settings tab. */
interface LegacyShuffleSettings {
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
}

/**
 * Lifts the pre-multi-provider flat fields (`ai.apiKey`, `ai.baseUrl`,
 * `ai.model`) into the new `ai.openai` shape, so upgrading does not silently
 * discard a key the user already entered.
 */
function migrateLegacyOpenai(raw: LegacyAiSettings): Partial<OpenAiSettings> {
  const migrated: Partial<OpenAiSettings> = {};
  if (typeof raw.apiKey === 'string') migrated.apiKey = raw.apiKey;
  if (typeof raw.baseUrl === 'string') migrated.baseUrl = raw.baseUrl;
  if (typeof raw.model === 'string') {
    migrated.generationModel = raw.model;
    migrated.chatModel = raw.model;
  }
  return migrated;
}

/**
 * Merges stored data over the defaults.
 *
 * Shallow `Object.assign` loses newly-added keys inside `ai` (and `ai.openai`)
 * whenever a user upgrades from a version that predates them, so both nested
 * objects are merged explicitly. The legacy flat AI fields are migrated first
 * so a real key someone already entered survives the reshape.
 *
 * The two bounded numbers are clamped rather than trusted: both had wider
 * ranges in earlier releases, and a value the slider cannot display would be
 * silently rewritten the first time the user touched an unrelated setting.
 */
export function mergeData(raw: unknown): PluginData {
  const stored = (raw ?? {}) as Partial<PluginData>;
  // Shuffling moved from a plugin-wide default into the Generate dialog. The
  // stored preference is carried over as the dialog's starting point rather
  // than dropped, and taken off the top level so it does not linger there.
  const { shuffleQuestions, shuffleOptions, ...storedSettings } = (stored.settings ??
    {}) as Partial<QuizSettings> & LegacyShuffleSettings;
  const storedAi = (storedSettings.ai ?? {}) as Partial<AiSettings> & LegacyAiSettings;
  // Legacy fields are consumed by the migration below, not carried onto the
  // new shape verbatim — otherwise they would linger as dead properties
  // alongside `openai` the next time settings are saved.
  const { apiKey: _apiKey, baseUrl: _baseUrl, model: _model, ...restAi } = storedAi;
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      ...storedSettings,
      history: {
        ...DEFAULT_SETTINGS.history,
        ...storedSettings.history,
        keepAttempts: clamp(
          storedSettings.history?.keepAttempts,
          0,
          MAX_KEEP_ATTEMPTS,
          DEFAULT_SETTINGS.history.keepAttempts,
        ),
      },
      ai: {
        ...DEFAULT_SETTINGS.ai,
        shuffleQuestions: shuffleQuestions ?? DEFAULT_SHUFFLE.questions,
        shuffleOptions: shuffleOptions ?? DEFAULT_SHUFFLE.options,
        ...restAi,
        defaultCount: clamp(
          restAi.defaultCount,
          QUESTION_COUNT.min,
          QUESTION_COUNT.max,
          DEFAULT_SETTINGS.ai.defaultCount,
        ),
        openai: {
          ...DEFAULT_SETTINGS.ai.openai,
          ...migrateLegacyOpenai(storedAi),
          ...storedAi.openai,
          generationReasoning: effort(storedAi.openai?.generationReasoning),
          chatReasoning: effort(storedAi.openai?.chatReasoning),
        },
      },
    },
    records: stored.records ?? {},
  };
}
