export type ConnectivityState = 'connecting' | 'online' | 'offline';

export type ConnectivityMonitorOptions = {
  probe: () => Promise<unknown>;
  onStateChange: (state: ConnectivityState) => void;
  intervalMs?: number;
  timeoutMs?: number;
  recoverySuccesses?: number;
};

export function createConnectivityMonitor(options: ConnectivityMonitorOptions) {
  const intervalMs = Math.max(2_000, options.intervalMs ?? 8_000);
  const timeoutMs = Math.max(1_000, options.timeoutMs ?? 3_500);
  const recoverySuccesses = Math.max(2, options.recoverySuccesses ?? 2);
  let state: ConnectivityState = 'connecting';
  let successes = 0;
  let failures = 0;
  let running = false;
  let inFlight = false;
  let intervalId: ReturnType<typeof setInterval> | undefined;

  const publish = (next: ConnectivityState) => {
    if (state === next) return;
    state = next;
    options.onStateChange(next);
  };

  const probe = async () => {
    if (!running || inFlight) return;
    inFlight = true;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        options.probe(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Connectivity probe timed out.')), timeoutMs);
        })
      ]);
      failures = 0;
      successes += 1;
      if (state === 'offline' && successes === 1) publish('connecting');
      if (state !== 'online' && successes >= recoverySuccesses) publish('online');
    } catch {
      successes = 0;
      failures += 1;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        publish('offline');
      } else if (failures >= 2) {
        publish('offline');
      } else {
        publish('connecting');
      }
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      inFlight = false;
    }
  };

  const handleOffline = () => {
    successes = 0;
    failures = 0;
    publish('offline');
  };
  const handleOnline = () => {
    successes = 0;
    failures = 0;
    publish('connecting');
    void probe();
  };

  return {
    getState: () => state,
    start() {
      if (running) return;
      running = true;
      if (typeof window !== 'undefined') {
        window.addEventListener('offline', handleOffline);
        window.addEventListener('online', handleOnline);
      }
      successes = 0;
      failures = 0;
      publish('connecting');
      void probe();
      intervalId = setInterval(() => void probe(), intervalMs);
    },
    stop() {
      running = false;
      if (intervalId !== undefined) clearInterval(intervalId);
      intervalId = undefined;
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('online', handleOnline);
      }
    }
  };
}
