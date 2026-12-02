interface Window {
  kotobaStartup?: { ready(): void; fail(stage: string, error?: unknown): void };
  kotobaUpdates?: {
    getStatus(): AppUpdateStatus;
    subscribe(listener: () => void): () => void;
    check(): Promise<void>;
    apply(): void;
  };
}

type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'current'
  | 'available'
  | 'offline'
  | 'unavailable'
  | 'error'
  | 'applying'
  | 'reload';
