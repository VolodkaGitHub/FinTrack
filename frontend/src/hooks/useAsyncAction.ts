import { useState } from 'react';

/**
 * Асинхронна дія з індикатором виконання: loading увімкнено, поки дія триває;
 * помилку отримує onError, після чого індикатор вимикається.
 */
export function useAsyncAction<Args extends unknown[]>(
  action: (...args: Args) => Promise<void>,
  onError: (error: unknown) => void | Promise<void>,
) {
  const [loading, setLoading] = useState(false);
  const run = async (...args: Args) => {
    setLoading(true);
    try {
      await action(...args);
    } catch (error) {
      await onError(error);
    } finally {
      setLoading(false);
    }
  };
  return { run, loading };
}
