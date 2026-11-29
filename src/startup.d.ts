interface Window {
  kotobaStartup?: { ready(): void; fail(stage: string, error?: unknown): void };
}
