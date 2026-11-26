// Long local preparation must return control to React and native UI regularly.
export function yieldToStartupUi() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}
