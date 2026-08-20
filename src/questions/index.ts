import { QuestionTypeRegistry } from '../core/registry';
import { singleChoiceType } from './single-choice';
import { multiChoiceType } from './multi-choice';
import { textInputType } from './text-input';
import { matchingType } from './matching';
import { writtenType } from './written';

/**
 * Wires the built-in question types into a registry.
 *
 * This function is the whole checklist for adding a new type: write a file
 * next to these five implementing {@link QuestionType}, add one line here, and
 * the parser, renderer, settings UI and AI schema pick it up automatically.
 */
export function registerBuiltinQuestionTypes(registry: QuestionTypeRegistry): QuestionTypeRegistry {
  return registry
    .register(singleChoiceType)
    .register(multiChoiceType)
    .register(textInputType)
    .register(matchingType)
    .register(writtenType);
}

/** Convenience factory for tests and for `main.ts`. */
export function createRegistry(): QuestionTypeRegistry {
  return registerBuiltinQuestionTypes(new QuestionTypeRegistry());
}

export type { SingleChoiceQuestion } from './single-choice';
export type { MultiChoiceQuestion } from './multi-choice';
export type { TextInputQuestion } from './text-input';
export type { MatchingQuestion, MatchPair } from './matching';
export type { WrittenQuestion } from './written';
