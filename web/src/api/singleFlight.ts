import type { MutateOptions, UseMutationResult } from "@tanstack/react-query";
import { useRef } from "react";

/**
 * Wraps a mutation so `mutate` ignores calls while one is still in flight.
 * A second tap can land before React re-renders with `isPending`, so the disabled button alone isn't enough.
 */
export function useSingleFlight<TData, TError, TVariables, TContext>(
  m: UseMutationResult<TData, TError, TVariables, TContext>,
): UseMutationResult<TData, TError, TVariables, TContext> {
  const busy = useRef(false);
  type Options = MutateOptions<TData, TError, TVariables, TContext>;
  const run = m.mutate as (vars: TVariables, opts?: Options) => void;
  const mutate = ((vars: TVariables, opts?: Options) => {
    if (busy.current) return;
    busy.current = true;
    run(vars, {
      ...opts,
      onSettled: (...args) => {
        busy.current = false;
        opts?.onSettled?.(...args);
      },
    });
  }) as typeof m.mutate;
  return { ...m, mutate } as UseMutationResult<TData, TError, TVariables, TContext>;
}
