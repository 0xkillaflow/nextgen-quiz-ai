import { App, Modal, Setting } from 'obsidian';
import type { GeneratedItem } from '../../ai/generate-quiz';
import { toYaml } from '../../parser/serialize-quiz';
import { t } from '../../i18n/strings';

/**
 * Shows what the model produced and lets the user drop anything weak before it
 * touches the note.
 *
 * Generated questions go into a person's study material, so an unconditional
 * insert is the wrong default — one bad distractor is worth catching here
 * rather than mid-review three weeks later.
 */
export class ReviewGeneratedModal extends Modal {
  private readonly selected: Set<number>;

  constructor(
    app: App,
    private readonly items: readonly GeneratedItem[],
    private readonly discardedCount: number,
    /** Receives the raw objects the user kept, in display order. */
    private readonly onInsert: (raws: Record<string, unknown>[]) => void,
  ) {
    super(app);
    this.selected = new Set(items.map((_, index) => index));
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass('ngq-review-modal');
    this.setTitle(t('reviewGenerated'));

    if (this.discardedCount > 0) {
      contentEl.createDiv({
        cls: 'ngq-review-warning',
        text: `${this.discardedCount} ${t('discardedInvalid')}`,
      });
    }

    new Setting(contentEl)
      .addButton((button) =>
        button.setButtonText(t('keepAll')).onClick(() => this.setAll(true)),
      )
      .addButton((button) =>
        button.setButtonText(t('keepNone')).onClick(() => this.setAll(false)),
      );

    const list = contentEl.createDiv({ cls: 'ngq-generated-list' });
    this.items.forEach((item, index) => this.renderItem(list, item, index));

    new Setting(contentEl)
      .addButton((button) => button.setButtonText(t('cancel')).onClick(() => this.close()))
      .addButton((button) =>
        button
          .setButtonText(t('insert'))
          .setCta()
          .onClick(() => {
            const kept = this.items.filter((_, index) => this.selected.has(index)).map((item) => item.raw);
            this.close();
            this.onInsert(kept);
          }),
      );
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  private renderItem(parent: HTMLElement, item: GeneratedItem, index: number): void {
    const row = parent.createDiv({ cls: 'ngq-generated-item' });

    const head = row.createEl('label', { cls: 'ngq-generated-head' });
    const checkbox = head.createEl('input', { attr: { type: 'checkbox' } });
    checkbox.checked = true;
    checkbox.dataset.index = String(index);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) this.selected.add(index);
      else this.selected.delete(index);
      row.toggleClass('is-dropped', !checkbox.checked);
    });
    head.createSpan({ cls: 'ngq-generated-type', text: item.question.type });
    head.createSpan({ cls: 'ngq-generated-text', text: item.question.text });

    // The raw YAML is the honest preview: it is exactly what lands in the note,
    // and it needs no per-type rendering code to stay correct as types are added.
    const details = row.createEl('details', { cls: 'ngq-generated-details' });
    details.createEl('summary', { text: 'YAML' });
    details.createEl('pre').createEl('code', { text: toYaml(item.raw) });
  }

  private setAll(selected: boolean): void {
    this.selected.clear();
    this.contentEl.findAll('.ngq-generated-item input[type="checkbox"]').forEach((el) => {
      const checkbox = el as HTMLInputElement;
      checkbox.checked = selected;
      const index = Number(checkbox.dataset.index);
      checkbox.parentElement?.parentElement?.toggleClass('is-dropped', !selected);
      if (selected) this.selected.add(index);
    });
  }
}
