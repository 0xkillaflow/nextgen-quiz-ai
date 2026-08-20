import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, MAX_KEEP_ATTEMPTS, QUESTION_COUNT, mergeData } from '../src/settings/settings';

describe('mergeData', () => {
  it('starts from the defaults when nothing is stored', () => {
    expect(mergeData(undefined).settings).toEqual(DEFAULT_SETTINGS);
  });

  it('clamps numbers stored under the wider ranges earlier releases allowed', () => {
    const stored = {
      settings: { history: { keepAttempts: 100 }, ai: { defaultCount: 3 } },
      records: {},
    };

    const { settings } = mergeData(stored);

    expect(settings.history.keepAttempts).toBe(MAX_KEEP_ATTEMPTS);
    expect(settings.ai.defaultCount).toBe(QUESTION_COUNT.min);
  });

  it('keeps "unlimited" retention and any in-range count as they are', () => {
    const stored = {
      settings: { history: { keepAttempts: 0 }, ai: { defaultCount: 25 } },
      records: {},
    };

    const { settings } = mergeData(stored);

    expect(settings.history.keepAttempts).toBe(0);
    expect(settings.ai.defaultCount).toBe(25);
  });

  it('fills in the AI keys a stored file predates', () => {
    const stored = { settings: { ai: { apiKey: 'sk-old' } }, records: {} };

    const { settings } = mergeData(stored);

    expect(settings.ai.aiReview).toBe(false);
    expect(settings.ai.extraPrompt).toBe('');
    // Empty means "use the built-in instructions", so an upgrade must not
    // freeze whatever the default happened to say at the time.
    expect(settings.ai.systemPrompt).toBe('');
    expect(settings.ai.openai.apiKey).toBe('sk-old');
  });

  it('carries the old plugin-wide shuffle defaults into the generator', () => {
    const stored = {
      settings: { shuffleQuestions: true, shuffleOptions: false },
      records: {},
    };

    const { settings } = mergeData(stored);

    expect(settings.ai.shuffleQuestions).toBe(true);
    expect(settings.ai.shuffleOptions).toBe(false);
    // The keys must not linger at the top level, where nothing reads them now.
    const top = settings as unknown as Record<string, unknown>;
    expect(top).not.toHaveProperty('shuffleQuestions');
    expect(top).not.toHaveProperty('shuffleOptions');
  });

  it('migrates the pre-multi-provider flat AI fields into ai.openai', () => {
    const legacy = {
      settings: {
        ai: {
          apiKey: 'sk-legacy',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-5.6-luna',
          defaultCount: 20,
          enabledTypes: ['single', 'multi'],
          outputLanguage: '',
          chunkSize: 12000,
        },
      },
      records: {},
    };

    const { settings } = mergeData(legacy);

    expect(settings.ai.provider).toBe('openai');
    expect(settings.ai.openai.apiKey).toBe('sk-legacy');
    expect(settings.ai.openai.baseUrl).toBe('https://api.openai.com/v1');
    expect(settings.ai.openai.generationModel).toBe('gpt-5.6-luna');
    expect(settings.ai.openai.chatModel).toBe('gpt-5.6-luna');
    expect(settings.ai.defaultCount).toBe(20);
    // The legacy flat fields must not linger alongside the new `openai` shape.
    const ai = settings.ai as unknown as Record<string, unknown>;
    expect(ai).not.toHaveProperty('apiKey');
    expect(ai).not.toHaveProperty('model');
  });

  it('prefers the new ai.openai shape over legacy fields once both are present', () => {
    const stored = {
      settings: {
        ai: {
          apiKey: 'sk-legacy',
          model: 'legacy-model',
          openai: { apiKey: 'sk-new', generationModel: 'gpt-4.1-mini' },
        },
      },
      records: {},
    };

    const { settings } = mergeData(stored);

    expect(settings.ai.openai.apiKey).toBe('sk-new');
    expect(settings.ai.openai.generationModel).toBe('gpt-4.1-mini');
  });

  it('leaves an already-migrated ai.openai untouched', () => {
    const stored = {
      settings: {
        ai: {
          provider: 'openai',
          openai: {
            apiKey: 'sk-current',
            baseUrl: 'https://gateway.example.com/v1',
            availableModels: ['gpt-4.1-mini', 'gpt-4.1'],
            generationModel: 'gpt-4.1',
            chatModel: 'gpt-4.1-mini',
          },
        },
      },
      records: {},
    };

    // Newly added keys are filled in; everything already stored is preserved.
    expect(mergeData(stored).settings.ai.openai).toEqual({
      ...stored.settings.ai.openai,
      generationReasoning: 'default',
      chatReasoning: 'default',
    });
  });

  it('falls back to the provider default for an unknown thinking effort', () => {
    const stored = {
      settings: { ai: { openai: { chatReasoning: 'ludicrous', generationReasoning: 'high' } } },
      records: {},
    };

    const { settings } = mergeData(stored);

    expect(settings.ai.openai.chatReasoning).toBe('default');
    expect(settings.ai.openai.generationReasoning).toBe('high');
  });
});
