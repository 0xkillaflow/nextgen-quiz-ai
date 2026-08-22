import { App, ButtonComponent, Notice, PluginSettingTab, Setting } from 'obsidian';
import type QuizPlugin from '../main';
import { isReasoningModel, supportsMinimalEffort, REASONING_EFFORTS, type ReasoningEffort } from '../ai/models';
import { DEFAULT_SYSTEM_PROMPT } from '../ai/schema';
import { MAX_KEEP_ATTEMPTS, type AiProviderKind } from './settings';
import { t } from '../i18n/strings';

/**
 * The settings tab.
 *
 * Every quiz-level default here can be overridden per block in YAML; the tab
 * only decides what an unannotated block does. `checkMode`, the number of
 * questions, shuffling and the generator's allowed question types are the
 * exceptions — all of them are chosen at quiz-creation time instead (the
 * Generate dialog), since they naturally differ from one quiz to the next
 * rather than holding one global default. The dialog remembers the last
 * choice, so they are still settings; they simply live where the decision is
 * actually made. A hand-written block that names none of them falls back to
 * `DEFAULT_SHUFFLE` and to the two values still on this tab.
 */
export class QuizSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: QuizPlugin) {
    super(app, plugin);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();

    this.renderQuizDefaults(containerEl);
    this.renderProgress(containerEl);
    this.renderAi(containerEl);
  }

  private renderQuizDefaults(root: HTMLElement): void {
    new Setting(root)
      .setName('Answering')
      .setDesc('How hand-written quiz blocks behave unless they say otherwise in their own YAML.')
      .setHeading();

    new Setting(root)
      .setName('Partial credit')
      .setDesc('Award a fraction of the points when some, but not all, of a multi-answer question is right.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.partialCredit).onChange(async (value) => {
          this.plugin.settings.partialCredit = value;
          await this.plugin.saveSettings();
        }),
      );

  }

  private renderProgress(root: HTMLElement): void {
    new Setting(root)
      .setName('Progress and review')
      .setDesc('What is remembered after an attempt, and where it is kept.')
      .setHeading();

    new Setting(root)
      .setName('Track attempts')
      .setDesc('Store results in the plugin data file and schedule quizzes for spaced review. Your notes are never modified.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.trackProgress).onChange(async (value) => {
          this.plugin.settings.trackProgress = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(root)
      .setName('Write attempt journals')
      .setDesc(
        'Archive every finished attempt as a readable note, showing the questions as they were and the answers you gave.',
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.history.enabled).onChange(async (value) => {
          this.plugin.settings.history.enabled = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(root)
      .setName('Journal folder')
      .setDesc('Where journals are created. Existing ones stay where they are.')
      .addText((text) =>
        text
          .setPlaceholder('data/nextgen-quiz-ai')
          .setValue(this.plugin.settings.history.folder)
          .onChange(async (value) => {
            this.plugin.settings.history.folder = value.trim() || 'data/nextgen-quiz-ai';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(root)
      .setName('Attempts to keep')
      .setDesc('Older attempts are dropped from the journal, along with any quiz revision they were the last to reference. 0 keeps everything.')
      .addSlider((slider) =>
        slider
          .setLimits(0, MAX_KEEP_ATTEMPTS, 1)
          .setDynamicTooltip()
          .setValue(this.plugin.settings.history.keepAttempts)
          .onChange(async (value) => {
            this.plugin.settings.history.keepAttempts = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(root)
      .setName('Forget deleted notes')
      .setDesc('Remove review records whose note no longer exists.')
      .addButton((button) =>
        button.setButtonText('Clean up').onClick(() => {
          const removed = this.plugin.store.prune((path) => this.app.vault.getFileByPath(path) !== null);
          new Notice(`Removed ${removed} record(s).`);
          this.plugin.refreshReviewView();
        }),
      );
  }

  private renderAi(root: HTMLElement): void {
    new Setting(root)
      .setName('AI generation')
      .setDesc(
        'Used to write quizzes from your notes and to answer questions about them. Everything else in this plugin works without it.',
      )
      .setHeading();

    new Setting(root)
      .setName('Provider')
      .setDesc('Which service the requests go to. You supply the key.')
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({
            openai: 'OpenAI',
            anthropic: 'Anthropic (coming soon)',
            gemini: 'Gemini (coming soon)',
          })
          .setValue(this.plugin.settings.ai.provider)
          .onChange(async (value) => {
            this.plugin.settings.ai.provider = value as AiProviderKind;
            await this.plugin.saveSettings();
            this.display();
          }),
      );

    if (this.plugin.settings.ai.provider === 'openai') {
      this.renderOpenAi(root);
    } else {
      const name = this.plugin.settings.ai.provider === 'anthropic' ? 'Anthropic' : 'Gemini';
      // Named rather than a lone description line, which renders as a row with
      // an empty left half and reads as a layout bug.
      new Setting(root).setName(name).setDesc(t('providerComingSoon'));
    }

    new Setting(root)
      .setName('Output language')
      .setDesc('Leave empty to match the language of the source note.')
      .addText((text) =>
        text
          .setPlaceholder(t('languageAuto'))
          .setValue(this.plugin.settings.ai.outputLanguage)
          .onChange(async (value) => {
            this.plugin.settings.ai.outputLanguage = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    this.renderSystemPrompt(root);
  }

  /**
   * The standing instructions the generator is given.
   *
   * Editable because what makes a good question is a matter of taste, and a
   * plugin cannot hold everyone's. What is *not* editable is the list of
   * question types appended to it: that is derived from what is registered and
   * enabled, so a hand-written copy would go stale the moment a type was
   * switched off. Per-quiz wishes belong in the Generate dialog's extra
   * instructions instead, which is where the subject is actually being
   * discussed.
   */
  private renderSystemPrompt(root: HTMLElement): void {
    const setting = new Setting(root)
      .setName('Generator instructions')
      .setDesc(
        'The rules every generation request starts with. Leave empty to use the built-in ones, which is what most people should do.',
      )
      .setClass('ngq-setting-stacked')
      .addTextArea((area) => {
        area.inputEl.rows = 10;
        area
          .setPlaceholder(DEFAULT_SYSTEM_PROMPT)
          .setValue(this.plugin.settings.ai.systemPrompt)
          .onChange(async (value) => {
            this.plugin.settings.ai.systemPrompt = value.trim();
            await this.plugin.saveSettings();
          });
      });

    setting.addExtraButton((button) =>
      button
        .setIcon('rotate-ccw')
        .setTooltip('Restore the built-in instructions')
        .onClick(async () => {
          this.plugin.settings.ai.systemPrompt = '';
          await this.plugin.saveSettings();
          this.display();
        }),
    );
  }

  /** The OpenAI-specific block: credentials, then the two model pickers. */
  private renderOpenAi(root: HTMLElement): void {
    const openai = this.plugin.settings.ai.openai;

    new Setting(root)
      .setName('OpenAI API key')
      .setDesc(
        'Stored unencrypted in this plugin’s data.json, which syncs with your vault. Use a key scoped to this purpose and revoke it if the vault is ever shared.',
      )
      .addText((text) => {
        text.inputEl.type = 'password';
        text.inputEl.autocomplete = 'off';
        text
          .setPlaceholder('sk-…')
          .setValue(openai.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.ai.openai.apiKey = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(root)
      .setName('API base URL')
      .setDesc('Change this to use an OpenAI-compatible gateway.')
      .addText((text) =>
        text.setValue(openai.baseUrl).onChange(async (value) => {
          this.plugin.settings.ai.openai.baseUrl = value.trim() || 'https://api.openai.com/v1';
          await this.plugin.saveSettings();
        }),
      );

    new Setting(root)
      .setName(t('refreshModels'))
      .setDesc(t('refreshModelsDesc'))
      .addButton((button) => {
        button.setButtonText(t('refresh')).onClick(() => void this.handleRefreshModels(button));
      });

    this.renderModelDropdown(root, t('generationModel'), openai.generationModel, (value) => {
      this.plugin.settings.ai.openai.generationModel = value;
    });
    this.renderEffortDropdown(root, openai.generationModel, t('thinkingEffortGeneration'), {
      value: openai.generationReasoning,
      set: (value) => (this.plugin.settings.ai.openai.generationReasoning = value),
    });

    this.renderModelDropdown(root, t('questionChatModel'), openai.chatModel, (value) => {
      this.plugin.settings.ai.openai.chatModel = value;
    });
    this.renderEffortDropdown(root, openai.chatModel, t('thinkingEffortChat'), {
      value: openai.chatReasoning,
      set: (value) => (this.plugin.settings.ai.openai.chatReasoning = value),
    });
  }

  /**
   * How hard a reasoning model should think, shown only when one is selected.
   *
   * Hidden rather than disabled for a plain `gpt-4.1`: the setting does not
   * apply to it at all — the parameter is never sent — and a greyed-out row
   * would read as something the user could switch on.
   */
  private renderEffortDropdown(
    root: HTMLElement,
    model: string,
    description: string,
    effort: { value: ReasoningEffort; set: (value: ReasoningEffort) => void },
  ): void {
    if (!isReasoningModel(model)) return;

    const labels: Record<ReasoningEffort, string> = {
      default: t('effortDefault'),
      minimal: t('effortMinimal'),
      low: t('effortLow'),
      medium: t('effortMedium'),
      high: t('effortHigh'),
    };

    new Setting(root)
      .setName(t('thinkingEffort'))
      .setDesc(description)
      .addDropdown((dropdown) => {
        for (const level of REASONING_EFFORTS) {
          // `minimal` is a GPT-5 setting; offering it for an o-series model
          // would silently be downgraded to `low` on the way out.
          if (level === 'minimal' && !supportsMinimalEffort(model)) continue;
          dropdown.addOption(level, labels[level]);
        }
        dropdown.setValue(effort.value).onChange(async (value) => {
          effort.set(value as ReasoningEffort);
          await this.plugin.saveSettings();
        });
      });
  }

  /**
   * One model picker.
   *
   * The currently configured id is always kept in the option list even if it
   * fell out of `availableModels` (stale after switching keys, or never
   * fetched yet) — otherwise saving settings with an empty dropdown would
   * silently blank out a working model choice.
   */
  private renderModelDropdown(
    root: HTMLElement,
    name: string,
    current: string,
    onChange: (value: string) => void,
  ): void {
    const options = [...new Set([...this.plugin.settings.ai.openai.availableModels, current])].filter(
      (id) => id !== '',
    );

    new Setting(root).setName(name).addDropdown((dropdown) => {
      if (options.length === 0) {
        dropdown.addOption('', t('noModelsYet')).setDisabled(true);
        return;
      }
      for (const id of options.sort()) dropdown.addOption(id, id);
      dropdown.setValue(current).onChange(async (value) => {
        onChange(value);
        await this.plugin.saveSettings();
        // Redrawn because whether the thinking-effort row belongs under this
        // dropdown depends on the model just chosen.
        this.display();
      });
    });
  }

  private async handleRefreshModels(button: ButtonComponent): Promise<void> {
    button.setDisabled(true).setButtonText(t('refreshingModels'));
    try {
      const models = await this.plugin.activeProvider().listModels();
      this.plugin.settings.ai.openai.availableModels = models;
      await this.plugin.saveSettings();
      this.display();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
      button.setDisabled(false).setButtonText(t('refresh'));
    }
  }
}
