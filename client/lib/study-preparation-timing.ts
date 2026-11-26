import { PERF_DEBUG_ENABLED } from './app-logger';

type Phase = 'cacheRead' | 'widgetRecovery' | 'studySync' | 'favoriteSync' | 'api' | 'examples' | 'queuePreparation' | 'diskWrite';
type Outcome = 'first_card_layout' | 'no_card' | 'failed' | 'cancelled';

export function startStudyPreparation(trigger: 'open' | 'day_change' | 'refresh') {
  const started = PERF_DEBUG_ENABLED ? performance.now() : 0;
  const phases: Partial<Record<Phase, number>> = {};
  let readyAt: number | undefined;
  let finished = false;
  let afterLayout: (() => void) | undefined;
  const add = (phase: Phase, from: number) => {
    if (!PERF_DEBUG_ENABLED) return;
    phases[phase] = (phases[phase] ?? 0) + performance.now() - from;
  };
  return {
    path: 'pending' as 'pending' | 'saved_queue' | 'rebuild_cache' | 'server',
    add,
    async measure<T>(phase: Phase, operation: () => Promise<T>): Promise<T> {
      if (!PERF_DEBUG_ENABLED) return operation();
      const from = performance.now();
      try { return await operation(); }
      finally { add(phase, from); }
    },
    markReady() { readyAt = PERF_DEBUG_ENABLED ? performance.now() : 0; },
    isReady() { return readyAt !== undefined && !finished; },
    afterLayout(callback: () => void) { afterLayout = callback; },
    finish(outcome: Outcome) {
      if (finished) return;
      finished = true;
      if (PERF_DEBUG_ENABLED) {
        const now = performance.now();
        console.info('[study-preparation]', JSON.stringify({
          trigger, path: this.path, outcome, totalMs: Math.round(now - started),
          readyToLayoutMs: readyAt === undefined ? undefined : Math.round(now - readyAt),
          phasesMs: Object.fromEntries(Object.entries(phases).map(([phase, ms]) => [phase, Math.round(ms)])),
        }));
      }
      if (afterLayout && (outcome === 'first_card_layout' || outcome === 'no_card')) {
        requestAnimationFrame(afterLayout);
      }
      afterLayout = undefined;
    },
  };
}

export type StudyPreparationTiming = ReturnType<typeof startStudyPreparation>;
