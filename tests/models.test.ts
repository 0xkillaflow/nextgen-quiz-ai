import { describe, expect, it } from 'vitest';
import {
  effortParams,
  isChatModel,
  isReasoningModel,
  supportsEffort,
  systemRoleFor,
} from '../src/ai/models';

describe('isChatModel', () => {
  it('keeps chat models and drops everything else the API lists', () => {
    expect(['gpt-4.1-mini', 'o4-mini', 'chatgpt-4o-latest'].every(isChatModel)).toBe(true);
    expect(['text-embedding-3-small', 'whisper-1', 'dall-e-3'].some(isChatModel)).toBe(false);
  });
});

describe('isReasoningModel', () => {
  it('recognises the o-series and GPT-5', () => {
    expect(['o1', 'o3', 'o3-mini', 'o4-mini', 'gpt-5', 'gpt-5-mini'].every(isReasoningModel)).toBe(true);
  });

  it('excludes the conversational GPT-5 build and the plain GPT line', () => {
    expect(isReasoningModel('gpt-5-chat-latest')).toBe(false);
    expect(isReasoningModel('gpt-4.1-mini')).toBe(false);
    // `o` as the first letter is not enough — these are not o-series ids.
    expect(isReasoningModel('omni-moderation-latest')).toBe(false);
  });
});

describe('effortParams', () => {
  it('sends nothing when the provider default is chosen', () => {
    expect(effortParams('o4-mini', 'default')).toEqual({});
  });

  it('sends nothing to a model that does not reason', () => {
    expect(effortParams('gpt-4.1-mini', 'high')).toEqual({});
  });

  it('sends the level for a reasoning model', () => {
    expect(effortParams('o4-mini', 'high')).toEqual({ reasoning_effort: 'high' });
  });

  it('leaves out the parameter for o-series models that predate it', () => {
    expect(supportsEffort('o1-mini')).toBe(false);
    expect(effortParams('o1-mini', 'high')).toEqual({});
  });

  it('softens GPT-5-only `minimal` to `low` elsewhere', () => {
    expect(effortParams('gpt-5', 'minimal')).toEqual({ reasoning_effort: 'minimal' });
    expect(effortParams('o3', 'minimal')).toEqual({ reasoning_effort: 'low' });
  });
});

describe('systemRoleFor', () => {
  it('uses the role each family accepts', () => {
    expect(systemRoleFor('gpt-4.1-mini')).toBe('system');
    expect(systemRoleFor('o4-mini')).toBe('developer');
    expect(systemRoleFor('gpt-5')).toBe('developer');
  });

  it('reports that the earliest o-series takes no instruction turn at all', () => {
    expect(systemRoleFor('o1-mini')).toBe(null);
    expect(systemRoleFor('o1-preview')).toBe(null);
  });
});
