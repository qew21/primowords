// Artwork maintenance only. Requires Node 22.13+ and playwright-core with
// Chromium available. Neither Playwright nor Chromium is needed for app builds.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire, stripTypeScriptTypes } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const library = new URL('../client/lib/', import.meta.url);
const assets = new URL('../client/assets/', import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
try {
  const page = await browser.newPage();
  for (const file of ['poster-art.web.ts', 'poster-theme.ts']) {
    const source = await readFile(new URL(file, library), 'utf8');
    const code = stripTypeScriptTypes(source);
    await page.evaluate(async js => {
      const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
      try { Object.assign(window, await import(url)); }
      finally { URL.revokeObjectURL(url); }
    }, code);
  }
  const images = await page.evaluate(() => {
    function paint(width, height, draw) {
      const canvas = document.createElement('canvas');
      canvas.width = width * 3;
      canvas.height = height * 3;
      const context = canvas.getContext('2d');
      context.scale(3, 3);
      draw(context);
      return canvas.toDataURL('image/png').split(',')[1];
    }
    const { width, compactLandscapeHeight, gold } = window.posterTheme;
    return {
      book: paint(44, 36, c => window.bookMark(c, 22, 13)),
      star: paint(16, 16, c => window.sparkle(c, 8, 8, 7, gold)),
      hills: paint(width, compactLandscapeHeight, c => window.landscape(c, compactLandscapeHeight, true)),
    };
  });
  for (const [name, content] of Object.entries(images)) {
    const bytes = Buffer.from(content, 'base64');
    await writeFile(new URL('poster-' + name + '.png', assets), bytes);
    console.log('poster-' + name + '.png', bytes.length, 'bytes');
  }
} finally {
  await browser.close();
}
