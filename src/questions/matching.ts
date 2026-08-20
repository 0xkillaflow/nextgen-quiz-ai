import { binaryGrade, partialGrade, type BaseQuestion, type Grade } from '../core/model';
import { typeLiteral } from '../core/question-type';
import type {
  JsonSchema,
  ParseContext,
  QuestionType,
  RenderContext,
  ReviewDescription,
} from '../core/question-type';
import { optNumber, QuizParseError, asRecord } from '../core/validate';
import { shuffledIndices } from '../core/rng';

/** One left-hand item and the right-hand item it belongs to. */
export interface MatchPair {
  readonly left: string;
  readonly right: string;
}

/** Connect each item on the left with its counterpart on the right. */
export interface MatchingQuestion extends BaseQuestion {
  readonly type: 'match';
  readonly pairs: readonly MatchPair[];
  /**
   * Extra right-hand items with no counterpart on the left. They make guessing
   * by elimination harder.
   */
  readonly distractors: readonly string[];
  /**
   * The full right-hand column: every pair's right item followed by the
   * distractors. Precomputed so that grading is a plain index comparison —
   * pair `i` is correct exactly when it points at right item `i`.
   */
  readonly rights: readonly string[];
}

/** Maps a left index to the right index it is currently linked to. */
export type MatchingAnswer = Readonly<Record<number, number>>;

/** How many distinct link colours the stylesheet provides. */
const PALETTE_SIZE = 8;

/**
 * Reads the several shapes people naturally write pairs in:
 *
 * ```yaml
 * pairs:                       pairs:                      pairs:
 *   Partial<T>: optional         - [Partial<T>, optional]     - left: Partial<T>
 *   Readonly<T>: read-only       - [Readonly<T>, read-only]     right: optional
 * ```
 */
function parsePairs(raw: unknown, path: string): MatchPair[] {
  const pairs: MatchPair[] = [];

  if (Array.isArray(raw)) {
    raw.forEach((entry, i) => {
      const entryPath = `${path}[${i}]`;
      if (Array.isArray(entry)) {
        if (entry.length !== 2) throw new QuizParseError(describeBadInlinePair(entry), entryPath);
        pairs.push({ left: String(entry[0]), right: String(entry[1]) });
        return;
      }
      const record = asRecord(entry, entryPath);
      if (typeof record.left === 'string' && typeof record.right === 'string') {
        pairs.push({ left: record.left, right: record.right });
        return;
      }
      const keys = Object.keys(record);
      if (keys.length !== 1) {
        throw new QuizParseError('expected `left`/`right` keys or a single mapping', entryPath);
      }
      pairs.push({ left: keys[0] as string, right: String(record[keys[0] as string]) });
    });
  } else if (typeof raw === 'object' && raw !== null) {
    for (const [left, right] of Object.entries(raw)) {
      pairs.push({ left, right: String(right) });
    }
  } else {
    throw new QuizParseError('expected a mapping or a list of pairs', path);
  }

  if (pairs.length < 2) throw new QuizParseError('expected at least two pairs', path);
  if (new Set(pairs.map((p) => p.left)).size !== pairs.length) {
    throw new QuizParseError('left-hand items must be unique', path);
  }
  if (new Set(pairs.map((p) => p.right)).size !== pairs.length) {
    throw new QuizParseError('right-hand items must be unique', path);
  }
  return pairs;
}

/**
 * Positions an item in the shared grid.
 *
 * The coordinates go in as custom properties rather than as `grid-area`, so
 * the narrow-pane stylesheet can collapse both columns into one without having
 * to out-specify an inline declaration.
 */
function placeInGrid(item: HTMLElement, column: number, row: number): void {
  item.style.setProperty('--ngq-col', String(column));
  item.style.setProperty('--ngq-row', String(row));
}

/**
 * The interactive two-column matcher.
 *
 * Tap an item on either side, then tap its counterpart on the other: the two
 * light up in a shared colour. Tapping a linked item breaks the link. There is
 * no drag and drop by design — tap-to-link works identically with a mouse, a
 * touchscreen and a keyboard, and needs no pointer capture or scroll
 * suppression to behave on mobile.
 *
 * The view owns its own DOM updates rather than asking the host to re-render,
 * per the render contract on {@link RenderContext}.
 */
class MatchingView {
  private readonly links = new Map<number, number>();
  private pendingLeft: number | null = null;
  private pendingRight: number | null = null;
  private readonly leftEls = new Map<number, HTMLElement>();
  private readonly rightEls = new Map<number, HTMLElement>();

  constructor(private readonly ctx: RenderContext<MatchingQuestion, MatchingAnswer>) {
    for (const [left, right] of Object.entries(ctx.answer)) {
      this.links.set(Number(left), right);
    }
  }

  render(): void {
    const { ctx } = this;
    const { question } = ctx;
    const board = ctx.el.createDiv({ cls: 'ngq-match' });

    // The left column keeps its authored order unless shuffling is on; the
    // right column is always shuffled, otherwise the answer key would be the
    // identity mapping and visible at a glance.
    const leftOrder = ctx.shuffleOptions
      ? shuffledIndices(question.pairs.length, ctx.rng)
      : question.pairs.map((_, i) => i);
    const rightOrder = shuffledIndices(question.rights.length, ctx.rng);

    // Both columns share one grid rather than sitting in two flex columns, so
    // that every cell is the height of the tallest item on either side. With
    // separate columns a long definition on the right leaves its short
    // left-hand counterpart floating at half height, and the pairing becomes
    // hard to read across the gap.
    leftOrder.forEach((index, row) => {
      const item = this.createItem(board, question.pairs[index]?.left ?? '', 'left', index);
      placeInGrid(item, 1, row + 1);
      this.leftEls.set(index, item);
    });

    rightOrder.forEach((index, row) => {
      const item = this.createItem(board, question.rights[index] ?? '', 'right', index);
      placeInGrid(item, 2, row + 1);
      this.rightEls.set(index, item);
    });

    this.refresh();
  }

  private createItem(
    parent: HTMLElement,
    label: string,
    side: 'left' | 'right',
    index: number,
  ): HTMLElement {
    const item = parent.createDiv({ cls: `ngq-match-item ngq-match-${side}` });
    this.ctx.renderMarkdown(label, item.createDiv({ cls: 'ngq-match-label' }));
    item.createSpan({ cls: 'ngq-match-badge' });

    if (this.ctx.revealed) return item;

    item.setAttribute('tabindex', '0');
    item.setAttribute('role', 'button');
    const activate = () => (side === 'left' ? this.tapLeft(index) : this.tapRight(index));
    item.addEventListener('click', activate);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
    return item;
  }

  private tapLeft(index: number): void {
    if (this.links.has(index)) {
      this.links.delete(index);
      this.pendingLeft = index;
    } else if (this.pendingRight !== null) {
      this.link(index, this.pendingRight);
    } else {
      this.pendingLeft = this.pendingLeft === index ? null : index;
    }
    this.commit();
  }

  private tapRight(index: number): void {
    const owner = this.ownerOf(index);
    if (owner !== null) {
      this.links.delete(owner);
      this.pendingRight = index;
    } else if (this.pendingLeft !== null) {
      this.link(this.pendingLeft, index);
    } else {
      this.pendingRight = this.pendingRight === index ? null : index;
    }
    this.commit();
  }

  /** Links one pair, evicting whatever previously claimed either endpoint. */
  private link(left: number, right: number): void {
    const owner = this.ownerOf(right);
    if (owner !== null) this.links.delete(owner);
    this.links.set(left, right);
    this.pendingLeft = null;
    this.pendingRight = null;
  }

  private ownerOf(right: number): number | null {
    for (const [left, target] of this.links) if (target === right) return left;
    return null;
  }

  private commit(): void {
    this.refresh();
    this.ctx.setAnswer(Object.fromEntries(this.links));
  }

  /** Re-applies every state class. Cheap, and far simpler than diffing. */
  private refresh(): void {
    const { revealed, question } = this.ctx;

    for (const [index, el] of this.leftEls) {
      const target = this.links.get(index);
      this.paint(el, index, target !== undefined, this.pendingLeft === index);
      if (revealed && target !== undefined) {
        el.toggleClass('is-correct', target === index);
        el.toggleClass('is-wrong', target !== index);
      }
    }

    for (const [index, el] of this.rightEls) {
      const owner = this.ownerOf(index);
      this.paint(el, owner ?? index, owner !== null, this.pendingRight === index);
      if (revealed) {
        el.toggleClass('is-correct', owner !== null && owner === index);
        el.toggleClass('is-wrong', owner !== null && owner !== index);
        // An unclaimed right item that had a counterpart is a missed pair.
        el.toggleClass('is-missed', owner === null && index < question.pairs.length);
      }
    }
  }

  private paint(el: HTMLElement, colourKey: number, linked: boolean, pending: boolean): void {
    for (let i = 0; i < PALETTE_SIZE; i++) el.removeClass(`ngq-pair-c${i}`);
    el.toggleClass('is-linked', linked);
    el.toggleClass('is-pending', pending);
    if (linked) el.addClass(`ngq-pair-c${colourKey % PALETTE_SIZE}`);
  }
}

/**
 * ```yaml
 * - type: match
 *   text: Match each utility type with what it does
 *   pairs:
 *     - [Partial<T>, every field becomes optional]
 *     - [Readonly<T>, every field becomes read-only]
 *   distractors: [removes a field from the type]
 * ```
 */
export const matchingType: QuestionType<MatchingQuestion, MatchingAnswer> = {
  type: 'match',
  label: 'Matching',

  parse(raw, ctx: ParseContext): MatchingQuestion {
    const pairs = parsePairs(raw.pairs, `${ctx.path}.pairs`);
    const distractors =
      raw.distractors === undefined ? [] : parseDistractors(raw.distractors, `${ctx.path}.distractors`, pairs);

    return {
      id: ctx.id,
      type: 'match',
      text: String(raw.text),
      explanation: raw.explanation === undefined ? undefined : String(raw.explanation),
      points: optNumber(raw, 'points', ctx.path, ctx.defaults.points),
      pairs,
      distractors,
      rights: [...pairs.map((p) => p.right), ...distractors],
    };
  },

  emptyAnswer: () => ({}),

  parseAnswer(raw, question): MatchingAnswer {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const links: Record<number, number> = {};
    for (const [key, value] of Object.entries(raw)) {
      // YAML mapping keys arrive as strings even when written as integers.
      const left = Number(key);
      const right = Number(value);
      if (
        Number.isInteger(left) &&
        left >= 0 &&
        left < question.pairs.length &&
        Number.isInteger(right) &&
        right >= 0 &&
        right < question.rights.length
      ) {
        links[left] = right;
      }
    }
    return links;
  },

  isAnswered: (_question, answer) => Object.keys(answer).length > 0,

  render(ctx): void {
    new MatchingView(ctx).render();
  },

  /** Partial credit is simply the fraction of pairs linked correctly. */
  grade(question, answer, { partialCredit }): Grade {
    const hits = countHits(question, answer);
    if (!partialCredit) return binaryGrade(hits === question.pairs.length);
    return partialGrade(hits / question.pairs.length);
  },

  /**
   * e.g. `3/4` — how many pairs were linked correctly.
   *
   * A percentage is what the generic badge would show, and for a matching
   * question it is strictly worse: "75%" makes the learner divide back out to
   * reach the number they actually want, which is how many pairs they got.
   */
  partialLabel(question, answer): string {
    return `${countHits(question, answer)}/${question.pairs.length}`;
  },

  describe(question, answer): ReviewDescription {
    const link = (index: number) =>
      `${question.pairs[index]?.left ?? ''} → ${question.rights[answer[index] ?? -1] ?? '—'}`;
    return {
      expected: question.pairs.map((pair) => `${pair.left} → ${pair.right}`).join('; '),
      given: question.pairs.map((_pair, index) => link(index)).join('; '),
    };
  },

  aiSchema(): JsonSchema {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'text', 'pairs', 'explanation'],
      properties: {
        type: typeLiteral('match'),
        text: { type: 'string' },
        pairs: {
          type: 'array',
          minItems: 3,
          maxItems: 6,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['left', 'right'],
            properties: { left: { type: 'string' }, right: { type: 'string' } },
          },
        },
        explanation: { type: 'string' },
      },
    };
  },

  aiHint: () =>
    'match: 3-5 pairs drawn from one coherent group (terms and definitions, functions and their effects). Keep left-hand items short. Right-hand items must not give away the pairing by wording alone.',
};

/** How many left-hand items point at their own counterpart. */
function countHits(question: MatchingQuestion, answer: MatchingAnswer): number {
  return question.pairs.reduce((count, _pair, index) => count + (answer[index] === index ? 1 : 0), 0);
}

/**
 * Explains a malformed `- [left, right]` pair.
 *
 * Almost always the cause is a comma *inside* one of the items — `Record<K, V>`
 * or a subordinate clause — which YAML splits on, silently turning two items
 * into three. Reporting only the count leaves the author staring at a line that
 * looks correct, so name the likely culprit and show the fix.
 */
function describeBadInlinePair(entry: readonly unknown[]): string {
  if (entry.length > 2) {
    return (
      `expected exactly two items but found ${entry.length}; ` +
      'a comma inside an item splits it here, so quote that item: ' +
      `- ["${String(entry[0])}, ${String(entry[1])}", …]`
    );
  }
  return `expected exactly two items but found ${entry.length}`;
}

/** Distractors must not collide with a real right-hand item. */
function parseDistractors(raw: unknown, path: string, pairs: readonly MatchPair[]): string[] {
  if (!Array.isArray(raw)) throw new QuizParseError('expected a list', path);
  const taken = new Set(pairs.map((p) => p.right));
  return raw.map((entry, i) => {
    const value = String(entry);
    if (taken.has(value)) {
      throw new QuizParseError(`"${value}" is already a right-hand item`, `${path}[${i}]`);
    }
    return value;
  });
}
