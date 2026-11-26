let revision = 0;
export const getLocalContentRevision = () => revision;
export function invalidateLocalContentReaders() { revision += 1; }
