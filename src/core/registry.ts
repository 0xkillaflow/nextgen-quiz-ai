import type { BaseQuestion } from './model';
import type { QuestionType } from './question-type';

/**
 * Maps `type:` strings to their implementation — the Factory half of the
 * design, with {@link QuestionType} being the Strategy half.
 *
 * Every consumer (parser, renderer, AI schema builder) asks the registry for a
 * handler instead of branching on the type string, which is why none of them
 * contain a `switch`.
 */
export class QuestionTypeRegistry {
  // `any` is confined to this map: the registry is heterogeneous by nature,
  // while each individual QuestionType stays fully typed at its definition
  // site and at its point of use.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  private readonly types = new Map<string, QuestionType<any, any>>();

  /** Registers a type. Later registrations of the same key win, which lets a
   * future community add-on override a built-in renderer. */
  register(questionType: QuestionType<any, any>): this {
    this.types.set(questionType.type, questionType);
    return this;
  }

  /** Returns the handler for `type`, or `undefined` if unknown. */
  get(type: string): QuestionType<any, any> | undefined {
    return this.types.get(type);
  }

  /** Like {@link get}, but throws — for call sites that already validated. */
  require(type: string): QuestionType<any, any> {
    const found = this.types.get(type);
    if (!found) throw new Error(`Unknown question type: ${type}`);
    return found;
  }

  /** All registered handlers, in registration order. */
  all(): QuestionType<any, any>[] {
    return [...this.types.values()];
  }

  /** All registered type keys, for error messages and settings UI. */
  keys(): string[] {
    return [...this.types.keys()];
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

/** Convenience alias used across the UI where the concrete type is unknown. */
export type AnyQuestionType = QuestionType<BaseQuestion, unknown>;
