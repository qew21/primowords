// Stable across Node and Hermes, independent of catalog order.
export function archiveBucket(id) {
  let hash = 0;
  for (let i=0;i<id.length;i++) hash=(Math.imul(hash,31)+id.charCodeAt(i))>>>0;
  return 'settings-text/'+(hash%512)+'.json';
}
