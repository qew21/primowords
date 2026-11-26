export function startLocalQuestSpeech(
  text: string,
  language: string,
  rate: number,
  callbacks: { onDone: () => void; onError: (error: Error) => void },
) {
  if (typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
    throw new Error('当前浏览器不支持任务朗读。');
  }
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language;
  utterance.rate = rate;
  utterance.onend = callbacks.onDone;
  utterance.onerror = (event) => callbacks.onError(new Error(`任务朗读未能继续（${event.error}），可点击重试。`));
  synth.speak(utterance);
  return () => {
    // Chrome may report cancellation as an error on this utterance.
    utterance.onend = null;
    utterance.onerror = null;
    synth.cancel();
  };
}
