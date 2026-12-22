interface Window {
  kotobaStartup?: {
    ready(): void;
    /** Shows the launch panel; after `ready` it reports a problem to the open application. */
    fail(stage: string, error?: unknown): void;
    isReady(): boolean;
    onProblem(listener: (stage: string, error?: unknown) => void): () => void;
  };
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
