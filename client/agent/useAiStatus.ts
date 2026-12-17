// The native host controls availability through its build configuration.
export function useAiStatus(available: boolean): 'loading' | 'enabled' | 'disabled' | 'error' {
  return available ? 'enabled' : 'disabled';
}
