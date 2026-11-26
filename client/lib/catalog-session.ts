// Keep a successfully loaded catalog across reader opens; a new search/filter
// or content/access revision still invalidates it. No timer or network polling.
export class CatalogSession {
  private loadedKey: string | null = null;

  needsLoad(key: string) { return this.loadedKey !== key; }
  didLoad(key: string) { this.loadedKey = key; }
}
