import type { ParseIssue } from '../parser/parse-quiz';
import { t } from '../i18n/strings';

/**
 * Renders parse failures.
 *
 * A broken block must never render as a blank space: the author needs to see
 * which field is wrong and where, without opening the developer console.
 *
 * The two cases read very differently to the person looking at the note, so
 * they are worded and coloured differently. Losing one question out of four is
 * a warning above a quiz that still works; losing the block entirely is an
 * error, and calling the first one "could not be read" sends the author
 * hunting for a failure that did not happen.
 *
 * @param fatal - true when nothing could be salvaged from the block
 */
export function renderParseIssues(
  parent: HTMLElement,
  issues: readonly ParseIssue[],
  fatal: boolean,
): void {
  const box = parent.createDiv({ cls: fatal ? 'ngq-errors' : 'ngq-errors is-partial' });
  box.createDiv({ cls: 'ngq-errors-title', text: fatal ? t('quizError') : t('quizPartial') });
  box.createDiv({ cls: 'ngq-errors-hint', text: fatal ? t('quizErrorHint') : t('quizPartialHint') });

  const list = box.createEl('ul', { cls: 'ngq-errors-list' });
  for (const issue of issues) {
    const item = list.createEl('li');
    if (issue.path) item.createEl('code', { text: issue.path });
    item.createSpan({ text: issue.path ? ` — ${issue.message}` : issue.message });
  }
}
