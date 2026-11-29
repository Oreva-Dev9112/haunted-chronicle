// Pure test scheduler reducer. No Node imports; time arrives as `nowMs`.
// Requirements 22.2, 22.3, 22.4, 22.6, 22.7.

export const DEBOUNCE_MS = 2000;

export type SchedulerState =
  | { kind: 'idle' }
  | { kind: 'pendingRun'; dueAtMs: number }
  | { kind: 'running'; startedAtMs: number }
  | { kind: 'runningWithFollowUp'; startedAtMs: number; lastChangeMs: number };

export type SchedulerEvent =
  | { type: 'file_changed'; path?: string }
  | { type: 'run_completed' }
  | { type: 'clock_tick' };

export const initialSchedulerState: SchedulerState = { kind: 'idle' };

/** The startup event: behaves like a file change (req 22.3). */
export const startupEvent: SchedulerEvent = { type: 'file_changed' };

/** True when the path is inside a `.haunted` directory (req 22.4). */
export function isHauntedPath(path: string): boolean {
  return path.split(/[\\/]+/).includes('.haunted');
}

/**
 * Pure transition. A run starts when a `clock_tick` moves `pendingRun` to
 * `running`; the shell detects that kind change and launches the runner.
 */
export function reduceScheduler(
  state: SchedulerState,
  event: SchedulerEvent,
  nowMs: number,
): SchedulerState {
  switch (event.type) {
    case 'file_changed': {
      if (event.path !== undefined && isHauntedPath(event.path)) return state;
      switch (state.kind) {
        case 'idle':
        case 'pendingRun':
          return { kind: 'pendingRun', dueAtMs: nowMs + DEBOUNCE_MS };
        case 'running':
        case 'runningWithFollowUp':
          return { kind: 'runningWithFollowUp', startedAtMs: state.startedAtMs, lastChangeMs: nowMs };
      }
      return state;
    }
    case 'run_completed': {
      if (state.kind === 'running') return { kind: 'idle' };
      if (state.kind === 'runningWithFollowUp') {
        return { kind: 'pendingRun', dueAtMs: Math.max(nowMs, state.lastChangeMs + DEBOUNCE_MS) };
      }
      return state;
    }
    case 'clock_tick': {
      if (state.kind === 'pendingRun' && nowMs >= state.dueAtMs) {
        return { kind: 'running', startedAtMs: nowMs };
      }
      return state;
    }
  }
}
