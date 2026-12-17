export type WordTarget = { node: Node; start: number; word: string; rect: DOMRect };
const tokenPattern = /[A-Za-z]+(?:['’‐‑‒–—−-][A-Za-z]+)*/g;

export type PointerPosition = { clientX: number; clientY: number };

export function wordUnderPointer(text: Element, { clientX, clientY }: PointerPosition): WordTarget | null {
  const caretDocument = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  const position = caretDocument.caretPositionFromPoint?.(clientX, clientY);
  const range = position ? null : document.caretRangeFromPoint?.(clientX, clientY);
  const node = position?.offsetNode ?? range?.startContainer;
  const offset = position?.offset ?? range?.startOffset;
  if (!node || node.nodeType !== Node.TEXT_NODE || !text.contains(node) || offset === undefined) return null;
  for (const match of (node.textContent ?? '').matchAll(tokenPattern)) {
    const start = match.index;
    if (offset < start || offset > start + match[0].length) continue;
    const token = document.createRange();
    token.setStart(node, start);
    token.setEnd(node, start + match[0].length);
    const rect = Array.from(token.getClientRects()).find(box => clientX >= box.left && clientX <= box.right
      && clientY >= box.top && clientY <= box.bottom);
    if (rect) return { node, start, word: match[0], rect };
  }
  return null;
}
