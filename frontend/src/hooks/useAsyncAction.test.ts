import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAsyncAction } from './useAsyncAction';

describe('useAsyncAction', () => {
  it('вмикає індикатор на час дії та передає аргументи', async () => {
    let finish!: () => void;
    const action = vi.fn((_value: number) => new Promise<void>((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useAsyncAction(action, vi.fn()));

    let running!: Promise<void>;
    act(() => {
      running = result.current.run(42);
    });
    expect(result.current.loading).toBe(true);
    expect(action).toHaveBeenCalledWith(42);

    await act(async () => {
      finish();
      await running;
    });
    expect(result.current.loading).toBe(false);
  });

  it('передає помилку в onError і вимикає індикатор', async () => {
    const error = new Error('збій');
    const onError = vi.fn();
    const { result } = renderHook(() => useAsyncAction(() => Promise.reject(error), onError));

    await act(() => result.current.run());

    expect(onError).toHaveBeenCalledWith(error);
    expect(result.current.loading).toBe(false);
  });
});
