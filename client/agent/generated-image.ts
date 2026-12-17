import site from '../../shared/public-site-config.json';

// PNG iTXt: keyword, uncompressed flag, method, empty language and translated keyword.
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Only accepts a freshly rendered PNG. The opaque output identifier contains no account or dialogue data.
export function markGeneratedImage(png: Uint8Array, id: string) {
  if (!id || !site.legalOperatorName || png.length < 45
    || ![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i) => png[i] === v)
    || ![73,69,78,68].every((v,i) => png[png.length - 8 + i] === v)) {
    throw new Error('无法添加 AI 图片标识，请重新生成图片。');
  }
  const metadata = { AIGC: { Label: '1', ContentProducer: site.legalOperatorName, ProduceID: id,
    ReservedCode1: '', ContentPropagator: '', PropagateID: '', ReservedCode2: '' } };
  const payload = new TextEncoder().encode('iTXtAIGC\0\0\0\0\0' + JSON.stringify(metadata));
  const output = new Uint8Array(png.length + payload.length + 8);
  const header = 33; // Signature and IHDR
  output.set(png.subarray(0, header));
  const view = new DataView(output.buffer);
  view.setUint32(header, payload.length - 4);
  output.set(payload, header + 4);
  view.setUint32(header + 4 + payload.length, crc32(payload));
  output.set(png.subarray(header), header + 8 + payload.length);
  return output;
}
