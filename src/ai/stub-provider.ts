import { LlmError, type ChatRequest, type CompletionRequest, type LlmProvider } from './llm-provider';

/**
 * Placeholder for a provider whose real integration has not landed yet.
 *
 * Selectable in settings so the option exists and reads as "coming soon"
 * rather than being absent, but every call fails with a message that points
 * back at the one provider that actually works. `isConfigured` is always
 * false, which is what makes `startGeneration` in `main.ts` show that message
 * before ever reaching the network.
 */
export class StubProvider implements LlmProvider {
  constructor(readonly name: string) {}

  isConfigured(): boolean {
    return false;
  }

  async complete(_request: CompletionRequest): Promise<unknown> {
    throw this.notYetAvailable();
  }

  async chat(_request: ChatRequest): Promise<string> {
    throw this.notYetAvailable();
  }

  async listModels(): Promise<string[]> {
    throw this.notYetAvailable();
  }

  private notYetAvailable(): LlmError {
    return new LlmError(`${this.name} support is coming soon — switch to OpenAI in settings.`);
  }
}
