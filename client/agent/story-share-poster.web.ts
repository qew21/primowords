import siteConfig from '../../shared/public-site-config.json';
import type { StoryShareContent } from './story-share';
import { bookMark, landscape, sparkle } from '../lib/poster-art.web';
import { posterTheme } from '../lib/poster-theme';
import { footerHeight, labelHeight, layoutStoryShare, margin, posterWidth, styles, top } from './story-share-layout';

const { ink, gold } = posterTheme;
const ui = 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif';
const scale = 3;

export function prepareStoryPoster(content: StoryShareContent) {
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('Canvas unavailable');
  const pages = layoutStoryShare(content, (font, text) => {
    if (measure.font !== font) measure.font = font;
    return measure.measureText(text).width;
  });

  // Draw only the page being viewed. The download reads this exact canvas.
  function draw(canvas: HTMLCanvasElement, index: number) {
    const page = pages[index];
    const height = Math.max(448, top + page.height + footerHeight);
    canvas.width = posterWidth * scale;
    canvas.height = height * scale;
    const c = canvas.getContext('2d');
    if (!c) throw new Error('Canvas unavailable');
    c.scale(scale, scale);
    c.fillStyle = posterTheme.paper;
    c.fillRect(0, 0, posterWidth, height);
    c.textBaseline = 'middle';

    bookMark(c, margin + 20, 36);
    c.fillStyle = ink;
    c.font = 'bold 16px ' + ui;
    c.fillText(siteConfig.productNameZh, margin + 52, 39);
    c.font = '15px Georgia, serif';
    c.fillText(siteConfig.productNameEn, margin + 124, 40);
    const category = content.practice ? (content.english ? 'Reading practice' : '读后练习')
      : content.sources.length ? (content.english ? 'Story Q&A' : '剧情问答') : (content.english ? 'AI chat' : 'AI 对话');
    c.font = 'bold 14px ' + ui;
    c.textAlign = 'right';
    c.fillText(category + (pages.length > 1 ? '   ' + (index + 1) + ' / ' + pages.length : ''), posterWidth - margin, 40);
    c.textAlign = 'left';
    c.fillStyle = posterTheme.hairline;
    c.fillRect(margin, 71, posterWidth / 2 - margin - 12, 1);
    c.fillRect(posterWidth / 2 + 12, 71, posterWidth / 2 - margin - 12, 1);
    sparkle(c, posterWidth / 2, 71.5, 7, gold);

    let y = top;
    for (const { kind, gap, label, lines } of page.blocks) {
      y += gap;
      const style = styles[kind];
      if (label) {
        const isAI = kind === 'reply' || kind === 'example';
        if (isAI) {
          sparkle(c, margin + 7, y + 10, 9, ink);
          sparkle(c, margin + 15, y + 4, 4, gold);
        }
        c.font = 'bold 14px ' + ui;
        c.fillStyle = kind === 'learner' ? '#946726' : ink;
        c.fillText(label, margin + (isAI ? 24 : 0), y + 10);
        if (kind === 'source') {
          const start = margin + c.measureText(label).width + 12;
          c.fillStyle = '#d9dfd3';
          c.fillRect(start, y + 9, posterWidth - margin - start, 1);
        }
        y += labelHeight;
      }
      if (kind === 'learner') {
        c.fillStyle = '#debd84';
        c.fillRect(margin, y + 2, 3, lines.length * style.height - 4);
      }
      c.fillStyle = style.color;
      c.font = style.font;
      for (const line of lines) {
        c.fillText(line, margin + style.inset, y + style.height / 2);
        y += style.height;
      }
    }
    landscape(c, height);
  }
  return { count: pages.length, draw };
}
