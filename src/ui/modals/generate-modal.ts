import { App, ButtonComponent, Modal, Setting, setIcon } from 'obsidian';
import type { CheckMode } from '../../core/model';
import type { AnyQuestionType } from '../../core/registry';
import type { GenerationOptions } from '../../ai/schema';
import type { GenerationHooks, GenerationResult } from '../../ai/generate-quiz';
import type { SourcePick } from '../../ai/sources';
import { QUESTION_COUNT, type AiSettings } from '../../settings/settings';
import { t } from '../../i18n/strings';

/** What the dialog needs in order to run a generation. */
export interface GenerateModalDeps {
  readonly availableTypes: readonly AnyQuestionType[];
  readonly settings: AiSettings;
  /** Seeds the "When to check answers" dropdown; the plugin-wide fallback for hand-written blocks. */
  readonly defaultCheckMode: CheckMode;
  /** What the command started from — the current note, or the selection. */
  readonly initialSources: readonly SourcePick[];
  /**
   * Wires vault search onto the "add a source" box.
   *
   * Injected rather than done here so the dialog keeps knowing nothing about
   * the vault; `taken` is a callback because what is already listed changes
   * while the box stays on screen.
   */
  attachSourceSearch(
    input: HTMLInputElement,
    taken: () => ReadonlySet<string>,
    onPick: (pick: SourcePick) => void,
  ): void;
  /** Performs the generation. Injected so the dialog stays free of transport. */
  run(
    sources: readonly SourcePick[],
    options: GenerationOptions,
    hooks: GenerationHooks,
  ): Promise<GenerationResult>;
  /** Called with the result once generation succeeds. */
  onDone(result: GenerationResult, options: GenerationOptions): void;
}

/** Notes, folders and a captured selection each get their own glyph. */
function iconFor(source: SourcePick): string {
  if (source.kind === 'folder') return 'folder';
  return source.kind === 'selection' ? 'text-cursor-input' : 'file-text';
}

/**
 * Collects generation parameters, then runs the request while showing progress.
 *
 * It owns the whole "configure → generate → hand off" step so that the caller
 * (a command) stays a two-liner, but it knows nothing about HTTP: the actual
 * work arrives as {@link GenerateModalDeps.run}.
 *
 * The form is laid out as four labelled groups — what to build from, how the
 * quiz should behave, what it may contain, and what to tell the model — rather
 * than one flat run of rows. With a dozen controls, a flat list makes the
 * reader decide for themselves which knob belongs to which question.
 */
export class GenerateModal extends Modal {
  private options: GenerationOptions;
  private readonly sources: SourcePick[];
  private cancelled = false;

  private generateButton: ButtonComponent | null = null;
  /**
   * The list of chosen sources, redrawn on its own.
   *
   * Adding a source must not rebuild the whole form: that would destroy the
   * search box mid-use, taking the caret and the suggestion popover with it,
   * and adding three notes in a row is the normal case.
   */
  private sourceListEl: HTMLElement | null = null;
  /**
   * The question-type card, redrawn when AI marking is switched.
   *
   * Which types exist at all depends on that switch — an open written task is
   * ungradeable without the model — so the list is not a fixed set of rows.
   */
  private typesEl: HTMLElement | null = null;

  constructor(app: App, private readonly deps: GenerateModalDeps) {
    super(app);
    this.sources = [...deps.initialSources];
    this.options = {
      // A quiz needs a name, and the note it came from is nearly always the
      // right one; it stays editable for the times it is not.
      title: deps.initialSources[0]?.label ?? '',
      // Clamped, not trusted: the remembered value may predate the current
      // bounds, and a slider cannot show a value outside its own range.
      count: Math.min(QUESTION_COUNT.max, Math.max(QUESTION_COUNT.min, deps.settings.defaultCount)),
      types: deps.settings.enabledTypes.filter((type) =>
        deps.availableTypes.some((available) => available.type === type),
      ),
      difficulty: 'medium',
      language: deps.settings.outputLanguage,
      checkMode: deps.defaultCheckMode,
      shuffleQuestions: deps.settings.shuffleQuestions,
      shuffleOptions: deps.settings.shuffleOptions,
      aiReview: deps.settings.aiReview,
      extraPrompt: deps.settings.extraPrompt,
    };
    this.options = { ...this.options, types: this.allowedTypes(this.options.types) };
  }

  override onOpen(): void {
    this.renderForm();
  }

  override onClose(): void {
    this.cancelled = true;
    this.contentEl.empty();
  }

  private renderForm(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('ngq-generate-modal');
    this.setTitle(t('generate'));

    const form = contentEl.createDiv({ cls: 'ngq-form' });
    this.renderSources(this.section(form, t('sources')));
    this.renderQuizOptions(this.section(form, t('quizSection')));
    this.typesEl = this.section(form, t('allowedTypes'));
    this.renderTypes();
    this.renderPrompt(this.section(form, t('promptSection')));

    // Bare buttons rather than a `Setting` row: a settings row brings a label
    // column and a separator above it, and these two act on the form rather
    // than being part of it.
    const actions = contentEl.createDiv({ cls: 'ngq-form-actions' });
    new ButtonComponent(actions).setButtonText(t('cancel')).onClick(() => this.close());
    this.generateButton = new ButtonComponent(actions)
      .setButtonText(t('generate'))
      .setCta()
      .setDisabled(!this.canGenerate())
      .onClick(() => void this.run());
  }

  /**
   * One labelled group: a small caps title, then a card holding its rows.
   *
   * The title is drawn as plain markup rather than with `Setting.setHeading()`,
   * whose rows carry a settings-tab's worth of padding and a rule of their own
   * that the card would then double.
   */
  private section(parent: HTMLElement, name: string): HTMLElement {
    const section = parent.createDiv({ cls: 'ngq-form-section' });
    section.createDiv({ cls: 'ngq-form-section-title', text: name });
    return section.createDiv({ cls: 'ngq-form-section-body' });
  }

  /**
   * The material the quiz will be built from: the chosen notes and folders,
   * then a box to find one more.
   *
   * Editable in place rather than fixed by whichever command opened the
   * dialog — "this note" is where a quiz usually starts, but "this note and
   * the four others on the topic" is what it usually should have been, and
   * that realisation arrives *after* the dialog is open.
   */
  private renderSources(parent: HTMLElement): void {
    this.sourceListEl = parent.createDiv({ cls: 'ngq-source-list' });
    this.renderSourceList();

    const search = parent.createDiv({ cls: 'ngq-source-search' });
    const input = search.createEl('input', {
      cls: 'ngq-source-input',
      attr: { type: 'text', placeholder: t('addSourcePlaceholder'), spellcheck: 'false' },
    });

    this.deps.attachSourceSearch(
      input,
      () => new Set(this.sources.map((source) => source.path)),
      (pick) => {
        this.sources.push(pick);
        this.renderSourceList();
        this.syncGenerateButton();
        input.focus();
      },
    );
  }

  /** Redraws just the chosen-sources list. */
  private renderSourceList(): void {
    const list = this.sourceListEl;
    if (!list) return;
    list.empty();

    if (this.sources.length === 0) {
      list.createDiv({ cls: 'ngq-source-empty', text: t('noSources') });
      return;
    }

    this.sources.forEach((source, index) => {
      const row = list.createDiv({ cls: 'ngq-source-row' });
      row.dataset.kind = source.kind;
      setIcon(row.createSpan({ cls: 'ngq-source-icon' }), iconFor(source));

      const text = row.createDiv({ cls: 'ngq-source-text' });
      text.createDiv({ cls: 'ngq-source-label', text: source.label });
      if (source.detail) text.createDiv({ cls: 'ngq-source-detail', text: source.detail });

      const remove = row.createEl('button', {
        cls: 'ngq-source-remove',
        attr: { 'aria-label': t('removeSource') },
      });
      setIcon(remove, 'x');
      remove.addEventListener('click', () => {
        this.sources.splice(index, 1);
        this.renderSourceList();
        this.syncGenerateButton();
      });
    });
  }

  /** What the quiz is called, how big it is, and how it is played. */
  private renderQuizOptions(parent: HTMLElement): void {
    new Setting(parent)
      .setName(t('quizTitle'))
      .setDesc(t('quizTitleDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('quizTitlePlaceholder'))
          .setValue(this.options.title)
          .onChange((value) => {
            this.options = { ...this.options, title: value };
            this.syncGenerateButton();
          }),
      );

    new Setting(parent)
      .setName(t('questionCount'))
      .setDesc(`${QUESTION_COUNT.min}–${QUESTION_COUNT.max}`)
      .addSlider((slider) =>
        slider
          .setLimits(QUESTION_COUNT.min, QUESTION_COUNT.max, 1)
          .setValue(this.options.count)
          .setDynamicTooltip()
          .onChange((value) => (this.options = { ...this.options, count: value })),
      );

    new Setting(parent).setName(t('whenToCheck')).addDropdown((dropdown) =>
      dropdown
        .addOptions({ end: t('checkModeEnd'), immediate: t('checkModeImmediate') })
        .setValue(this.options.checkMode)
        .onChange((value) => (this.options = { ...this.options, checkMode: value as CheckMode })),
    );

    new Setting(parent).setName(t('difficulty')).addDropdown((dropdown) =>
      dropdown
        .addOptions({ easy: t('easy'), medium: t('medium'), hard: t('hard') })
        .setValue(this.options.difficulty)
        .onChange((value) =>
          (this.options = { ...this.options, difficulty: value as GenerationOptions['difficulty'] }),
        ),
    );

    new Setting(parent)
      .setName(t('language'))
      .addText((text) =>
        text
          .setPlaceholder(t('languageAuto'))
          .setValue(this.options.language)
          .onChange((value) => (this.options = { ...this.options, language: value.trim() })),
      );

    new Setting(parent)
      .setName(t('aiReviewLabel'))
      .setDesc(t('aiReviewDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.options.aiReview).onChange((value) => {
          this.options = { ...this.options, aiReview: value };
          // Turning it off retires the types that only it can grade, so the
          // list of allowed types can never describe a quiz that cannot be
          // marked.
          this.options = { ...this.options, types: this.allowedTypes(this.options.types) };
          this.renderTypes();
          this.syncGenerateButton();
        }),
      );

    new Setting(parent)
      .setName(t('shuffleQuestionsLabel'))
      .setDesc(t('shuffleQuestionsDesc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.options.shuffleQuestions)
          .onChange((value) => (this.options = { ...this.options, shuffleQuestions: value })),
      );

    new Setting(parent)
      .setName(t('shuffleOptionsLabel'))
      .setDesc(t('shuffleOptionsDesc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.options.shuffleOptions)
          .onChange((value) => (this.options = { ...this.options, shuffleOptions: value })),
      );
  }

  /**
   * The question types the generator may use.
   *
   * One row per type rather than a line of unlabelled switches: with five or
   * more registered types a single row stopped fitting a modal's width. The
   * rows go straight into the card, with no wrapper of their own, so they pick
   * up the same separators and padding as every other row in the dialog.
   */
  private renderTypes(): void {
    const parent = this.typesEl;
    if (!parent) return;
    parent.empty();

    for (const type of this.deps.availableTypes) {
      // Hidden rather than disabled while AI marking is off: the row is not
      // something the user can switch on from here, and a greyed-out one
      // would say otherwise.
      if (type.needsAiReview && !this.options.aiReview) continue;

      new Setting(parent).setName(type.label).addToggle((toggle) =>
        toggle.setValue(this.options.types.includes(type.type)).onChange((enabled) => {
          const types = new Set(this.options.types);
          if (enabled) types.add(type.type);
          else types.delete(type.type);
          this.options = { ...this.options, types: [...types] };
          this.syncGenerateButton();
        }),
      );
    }
  }

  /** What to tell the model on top of the standing rules in settings. */
  private renderPrompt(parent: HTMLElement): void {
    new Setting(parent)
      .setName(t('extraPrompt'))
      .setDesc(t('extraPromptDesc'))
      .setClass('ngq-setting-stacked')
      .addTextArea((area) =>
        area
          .setPlaceholder(t('extraPromptPlaceholder'))
          .setValue(this.options.extraPrompt)
          .onChange((value) => (this.options = { ...this.options, extraPrompt: value })),
      );
  }

  /** Drops types the current settings cannot grade. */
  private allowedTypes(types: readonly string[]): string[] {
    if (this.options.aiReview) return [...types];
    const aiOnly = new Set(
      this.deps.availableTypes.filter((type) => type.needsAiReview).map((type) => type.type),
    );
    return types.filter((type) => !aiOnly.has(type));
  }

  private syncGenerateButton(): void {
    this.generateButton?.setDisabled(!this.canGenerate());
  }

  /** Nothing to build questions from, nothing to build them as, or no name. */
  private canGenerate(): boolean {
    return (
      this.sources.length > 0 && this.options.types.length > 0 && this.options.title.trim() !== ''
    );
  }

  private async run(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    this.sourceListEl = null;
    this.typesEl = null;

    const status = contentEl.createDiv({ cls: 'ngq-progress-panel' });
    status.createDiv({ cls: 'ngq-spinner' });
    const label = status.createDiv({ cls: 'ngq-progress-label', text: t('generating') });
    new ButtonComponent(contentEl.createDiv({ cls: 'ngq-form-actions' }))
      .setButtonText(t('cancel'))
      .onClick(() => {
        this.cancelled = true;
        this.close();
      });

    try {
      const result = await this.deps.run(this.sources, this.options, {
        onProgress: (done, total) => {
          if (total > 1) label.setText(`${t('generating')} ${done}/${total}`);
        },
        isCancelled: () => this.cancelled,
      });
      if (this.cancelled) return;
      this.close();
      this.deps.onDone(result, this.options);
    } catch (error) {
      this.renderError(error);
    }
  }

  private renderError(error: unknown): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createDiv({ cls: 'ngq-error-title', text: t('generateFailed') });
    contentEl.createDiv({
      cls: 'ngq-error-body',
      text: error instanceof Error ? error.message : String(error),
    });
    new ButtonComponent(contentEl.createDiv({ cls: 'ngq-form-actions' }))
      .setButtonText(t('cancel'))
      .setCta()
      .onClick(() => this.close());
  }
}
