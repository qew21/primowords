export type WordAudioResult = 'completed' | 'cancelled' | 'failed';
export type WordAudioRequest = { word: string; filename: string };
type Callbacks = { onStart: () => void; onDone: () => void; onCancel: () => void; onError: (error: unknown) => void };
export type WordAudioEvent = {
  phase: 'loading' | 'recording' | 'speech' | 'speech-started' | 'completed' | 'failed';
  reason?: 'slow-recording' | 'no-recording' | 'recording-error';
  error?: unknown;
};
type Dependencies = {
  load: (request: WordAudioRequest) => Promise<string | null>;
  recording: (uri: string, callbacks: Callbacks) => () => void;
  speech?: (word: string, callbacks: Callbacks) => void;
  stop: () => Promise<void> | void;
  report: (request: WordAudioRequest, event: WordAudioEvent) => void;
  recordingWaitMs?: number;
  speechStartWaitMs?: number;
};

/** One request owns both its completion and callbacks. Late downloads never play. */
export function createStudyWordAudio(deps: Dependencies) {
  let active: { cancel: () => void } | null = null;
  let stopping = Promise.resolve();
  const stopNative = () => {
    // Focus/visit cleanup and replay can request stop in the same render. Drain
    // every earlier native stop before starting new speech, so a late stop
    // cannot silence the new word. Each caller still observes its own failure.
    stopping = stopping.catch(() => undefined).then(() => deps.stop());
    return stopping;
  };

  function cancel() {
    active?.cancel();
    active = null;
  }

  async function stop() {
    cancel();
    await stopNative();
  }

  function play(request: WordAudioRequest): Promise<WordAudioResult> {
    cancel();
    return new Promise(resolve => {
      let mode: 'loading' | 'recording' | 'speech' = 'loading';
      let settled = false;
      let removeRecordingListener: (() => void) | undefined;
      const timers = new Set<ReturnType<typeof setTimeout>>();
      const current = () => active === run && !settled;
      const clear = () => {
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        removeRecordingListener?.();
        removeRecordingListener = undefined;
      };
      const finish = (result: WordAudioResult) => {
        if (!current()) return;
        settled = true;
        clear();
        active = null;
        if (result === 'completed') deps.report(request, { phase: 'completed' });
        resolve(result);
      };
      const run = { cancel: () => finish('cancelled') };
      active = run;
      const later = (callback: () => void, ms: number) => {
        const timer = setTimeout(() => { timers.delete(timer); if (current()) callback(); }, ms);
        timers.add(timer);
      };
      const failSpeech = (error: unknown, reason?: WordAudioEvent['reason']) => {
        if (!current()) return;
        deps.report(request, reason ? { phase: 'failed', reason, error } : { phase: 'failed', error });
        finish('failed');
        void stopNative().catch(() => undefined);
      };
      const speak = async (reason: WordAudioEvent['reason'], error?: unknown) => {
        if (!current() || mode === 'speech') return;
        mode = 'speech';
        clear();
        const speech = deps.speech;
        if (!speech) {
          failSpeech(error ?? new Error('未找到单词录音。'), reason);
          return;
        }
        try {
          await stopNative();
          if (!current()) return;
          deps.report(request, { phase: 'speech', reason, error });
          let started = false;
          later(() => { if (!started) failSpeech(new Error('设备英语语音未能启动，请检查系统语音设置后重试。')); }, deps.speechStartWaitMs ?? 5000);
          speech(request.word, {
            onStart: () => {
              if (!current() || started) return;
              started = true;
              deps.report(request, { phase: 'speech-started' });
              const completionTimer = setTimeout(() => {
                timers.delete(completionTimer);
                if (current()) failSpeech(new Error('设备英语语音未能完成，请点击发音按钮重试。'));
              }, 30_000);
              timers.add(completionTimer);
            },
            onDone: () => { if (mode === 'speech') finish('completed'); },
            onCancel: () => finish('cancelled'),
            onError: failSpeech,
          });
        } catch (caught) { failSpeech(caught); }
      };
      const recording = (uri: string) => {
        if (!current() || mode !== 'loading') return;
        mode = 'recording';
        clear();
        let started = false;
        later(() => { if (!started) void speak('recording-error', new Error('单词录音未能开始播放')); }, 5000);
        later(() => { void speak('recording-error', new Error('单词录音未能完成播放')); }, 30_000);
        try {
          removeRecordingListener = deps.recording(uri, {
            onStart: () => { if (current() && mode === 'recording') { started = true; deps.report(request, { phase: 'recording' }); } },
            onDone: () => { if (mode === 'recording') finish('completed'); },
            onCancel: () => finish('cancelled'),
            onError: error => { if (mode === 'recording') void speak('recording-error', error); },
          });
          // A synchronous adapter callback may already have finished/cancelled.
          if (!current() || mode !== 'recording') { removeRecordingListener?.(); removeRecordingListener = undefined; }
        } catch (error) { void speak('recording-error', error); }
      };
      void (async () => {
        try {
          await stopNative();
          if (!current()) return;
          deps.report(request, { phase: 'loading' });
          // A prefetch may already be downloading with a longer timeout. Bound
          // the audible wait separately; keep the shared download/cache intact.
          if (deps.speech) later(() => { void speak('slow-recording'); }, deps.recordingWaitMs ?? 1500);
          const uri = await deps.load(request);
          if (!current() || mode !== 'loading') return;
          if (uri) recording(uri);
          else await speak('no-recording');
        } catch (error) {
          if (current() && mode === 'loading') await speak('recording-error', error);
        }
      })();
    });
  }

  return { play, stop, cancel };
}

export async function afterStudyWordAudio(
  completion: Promise<WordAudioResult> | undefined,
  isCurrent: () => boolean,
  play: () => Promise<void> | void,
) {
  if (!isCurrent()) return;
  if (completion && await completion !== 'completed') return;
  if (isCurrent()) await play();
}
