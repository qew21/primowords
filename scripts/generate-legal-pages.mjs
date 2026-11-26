import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CURRENT_LEGAL_VERSION, LEGAL_PRODUCT_NAME_ZH, getLegalDocument } from '../shared/legal.ts';

export function renderLegalHtml(document, locale) {
  const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const sections = document.sections.map((section) => `<section><h2>${escape(section.heading)}</h2>${section.paragraphs.map((paragraph) => `<p>${escape(paragraph)}</p>`).join('')}</section>`).join('\n');
  return `<!doctype html>
<html lang="${locale === 'zh' ? 'zh-CN' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="legal-version" content="${CURRENT_LEGAL_VERSION}"><title>${escape(document.title)} · ${escape(LEGAL_PRODUCT_NAME_ZH)}</title>
<style>html{color-scheme:light dark}body{margin:0;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;background:#f4f7f6;color:#0f172a}main{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1{font-size:28px;line-height:1.4;margin:0 0 12px}h2{font-size:20px;line-height:1.5;margin:28px 0 12px}p{font-size:16px;line-height:1.85;overflow-wrap:anywhere;margin:0 0 14px}.date{font-size:14px;color:#526461}@media(prefers-color-scheme:dark){body{background:#0b1214;color:#e7efee}.date{color:#a7b8b4}}@media print{body{background:white;color:black}main{padding:0}}</style></head>
<body><main><h1>${escape(document.title)}</h1><p class="date">${escape(document.effectiveDate)}</p>
${sections}
</main></body></html>
`;
}

export async function generateLegalPages({ verify = false } = {}) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  for (const locale of ['zh', 'en']) {
    for (const type of ['privacy', 'terms']) {
      const filename = `${type}${locale === 'en' ? '.en' : ''}.html`;
      const html = renderLegalHtml(getLegalDocument(locale, type), locale);
      for (const relative of [filename, `legal/${CURRENT_LEGAL_VERSION}/${filename}`]) {
        const target = path.join(root, 'public', relative);
        if (verify) {
          const existing = await fs.readFile(target, 'utf8');
          if (existing !== html) throw new Error(`Privacy/terms content mismatch: ${relative}. Run npm run legal:generate and ship the generated pages with the App.`);
        } else {
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, html);
        }
      }
    }
  }
  console.log(`[legal] ${verify ? 'Verified' : 'Generated'} standalone policy pages, version ${CURRENT_LEGAL_VERSION}.`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await generateLegalPages({ verify: process.argv.includes('--verify') });
}
