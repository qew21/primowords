const paths = {
  back: 'M15 5.5 9 12l6 6.5',
  forward: 'M9 5.5 15 12l-6 6.5',
  close: 'M6 6l12 12M18 6 6 18',
};

export function ReaderControlIcon({ kind, size = 22, color }: { kind: keyof typeof paths; size?: number; color: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ display: 'block', flexShrink: 0 }}>
    <path d={paths[kind]} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
