import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const fromWeb = createRequire(new URL('../web/package.json', import.meta.url));
const metroPackage = fromWeb.resolve('metro/package.json');
const fromMetro = createRequire(metroPackage);
const metro = fromMetro('./package.json');
const imageSizeEntry = fromMetro.resolve('image-size');
let imageSizeDirectory = path.dirname(imageSizeEntry);
let imageSizePackage = '';
while (imageSizeDirectory !== path.dirname(imageSizeDirectory)) {
  const candidate = path.join(imageSizeDirectory, 'package.json');
  try {
    const packageValue = JSON.parse(await fs.readFile(candidate, 'utf8'));
    if (packageValue.name === 'image-size') {
      imageSizePackage = candidate;
      break;
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  imageSizeDirectory = path.dirname(imageSizeDirectory);
}
if (!imageSizePackage) throw new Error('Could not locate the resolved image-size package manifest.');
const imageSize = JSON.parse(await fs.readFile(imageSizePackage, 'utf8'));
if (metro.version !== '0.83.3' || imageSize.version !== '2.0.3') {
  throw new Error('Review the Metro image-size compatibility patch after changing either dependency.');
}

const assetsPath = fromMetro.resolve('./src/Assets.js');
const original = [
  '  const isImageInput = assetInfo.files[0].includes(".zip/")',
  '    ? _fs.default.readFileSync(assetInfo.files[0])',
  '    : assetInfo.files[0];',
  '  const dimensions = isImage ? (0, _imageSize.default)(isImageInput) : null;',
].join('\n');
// image-size 2 takes bytes rather than a path. Leave non-image assets alone.
const patched = [
  '  const dimensions = isImage',
  '    ? (0, _imageSize.default)(await _fs.default.promises.readFile(assetInfo.files[0]))',
  '    : null;',
].join('\n');
const source = await fs.readFile(assetsPath, 'utf8');
if (!source.includes(patched)) {
  if (!source.includes(original)) {
    throw new Error('Metro Assets.js no longer matches the reviewed image-size compatibility patch.');
  }
  await fs.writeFile(assetsPath, source.replace(original, patched), 'utf8');
}
