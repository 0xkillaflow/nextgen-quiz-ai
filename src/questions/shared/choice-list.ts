import type { RenderContext } from '../../core/question-type';
import type { BaseQuestion } from '../../core/model';
import { shuffledIndices } from '../../core/rng';

/** Configuration for {@link renderChoiceList}. */
export interface ChoiceListConfig {
  readonly options: readonly string[];
  /** Radio semantics when false, checkbox semantics when true. */
  readonly multiple: boolean;
  /** Canonical indices the learner has picked. */
  readonly selected: ReadonlySet<number>;
  /** Canonical indices that are actually correct. Only read once revealed. */
  readonly correct: ReadonlySet<number>;
  /** Called with the new selection whenever a row is activated. */
  onSelect(selected: Set<number>): void;
}

/**
 * Renders a list of selectable options.
 *
 * Single- and multiple-choice differ only in selection semantics and the input
 * element they mirror, so they share this renderer rather than each growing
 * their own copy of shuffle handling, keyboard support and reveal styling.
 *
 * Rows are real `<label>` elements wrapping a real input, which is what gives
 * keyboard navigation and screen-reader semantics for free.
 */
export function renderChoiceList<Q extends BaseQuestion>(
  ctx: RenderContext<Q, unknown>,
  config: ChoiceListConfig,
): void {
  const { options, multiple, correct } = config;
  const selected = new Set(config.selected);

  const order = ctx.shuffleOptions
    ? shuffledIndices(options.length, ctx.rng)
    : options.map((_, i) => i);

  const list = ctx.el.createDiv({ cls: 'ngq-choices' });
  const groupName = `ngq-${ctx.question.id}-${Math.random().toString(36).slice(2, 8)}`;

  for (const index of order) {
    const row = list.createEl('label', { cls: 'ngq-choice' });
    const input = row.createEl('input', {
      cls: 'ngq-choice-input',
      attr: { type: multiple ? 'checkbox' : 'radio', name: groupName },
    });
    input.checked = selected.has(index);
    input.disabled = ctx.revealed;

    const body = row.createDiv({ cls: 'ngq-choice-body' });
    ctx.renderMarkdown(options[index] ?? '', body);

    if (ctx.revealed) {
      const isCorrect = correct.has(index);
      const isPicked = selected.has(index);
      if (isCorrect && isPicked) row.addClass('is-correct');
      else if (!isCorrect && isPicked) row.addClass('is-wrong');
      else if (isCorrect) row.addClass('is-missed');
      row.addClass('is-revealed');
      continue;
    }

    input.addEventListener('change', () => {
      if (multiple) {
        if (input.checked) selected.add(index);
        else selected.delete(index);
      } else {
        selected.clear();
        selected.add(index);
        // Radio inputs in the same group deselect each other in the DOM, but
        // the row classes are ours to maintain.
        list.findAll('.ngq-choice').forEach((el) => el.removeClass('is-selected'));
      }
      row.toggleClass('is-selected', input.checked);
      config.onSelect(new Set(selected));
    });

    row.toggleClass('is-selected', input.checked);
  }
}
