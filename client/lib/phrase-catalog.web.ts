import { hydratePhraseStudyCatalog } from './phrase-catalog-core';
import { getWebContentPhraseCatalogData, initializeWebContentStudyData } from './web-content-study-data';

let initialization: Promise<void> | null = null;

export async function initializePhraseStudyCatalog(): Promise<void> {
  if (!initialization) {
    const pending = initializeWebContentStudyData('word-knowledge').then(() => {
      hydratePhraseStudyCatalog(getWebContentPhraseCatalogData());
    });
    initialization = pending;
    void pending.catch(() => {
      if (initialization === pending) initialization = null;
    });
  }
  await initialization;
}

export * from './phrase-catalog-core';
