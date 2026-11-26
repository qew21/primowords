import siteConfig from '../../../shared/public-site-config.json';
import { defaultLocale, getTranslation } from '../i18n';

describe('getTranslation', () => {
  it('returns string for existing key in en', () => {
    expect(getTranslation('en', 'app.title')).toBe(siteConfig.productTitleEn);
    expect(getTranslation('en', 'study.showAnswer')).toBe('Show Answer');
  });

  it('returns string for existing key in zh', () => {
    expect(getTranslation('zh', 'app.title')).toBe(siteConfig.productNameZh);
    expect(getTranslation('zh', 'study.difficulty.again')).toBe('重来');
  });

  it('replaces placeholders with params', () => {
    expect(getTranslation('en', 'study.cardProgress', { current: 2, total: 10 })).toBe('Card 2 of 10');
    expect(getTranslation('zh', 'study.cardProgress', { current: 1, total: 5 })).toBe('第 1 张，共 5 张');
  });

  it('returns key when key is missing', () => {
    expect(getTranslation('en', 'missing.key')).toBe('missing.key');
    expect(getTranslation('zh', 'not.found')).toBe('not.found');
  });

  it('uses defaultLocale when needed', () => {
    expect(defaultLocale).toBe('zh');
    expect(getTranslation(defaultLocale, 'app.study')).toBe('学习');
  });
});
