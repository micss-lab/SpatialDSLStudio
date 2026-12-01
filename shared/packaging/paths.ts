export const normalizePath = (path: string): string => {
  const parts: string[] = [];
  path.replace(/\\/g, '/').split('/').forEach(part => {
    if (!part || part === '.') return;
    if (part === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') {
      parts.pop();
    } else {
      parts.push(part);
    }
  });
  return parts.join('/');
};

export const dirnameOf = (path: string): string => {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
};

export const basenameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Resolves an asset path written in `fromFile`, keeping the result inside the package. */
export const resolveAssetPath = (fromFile: string, assetPath: string): string => {
  if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(assetPath)) {
    throw new Error(`${fromFile} refers to ${assetPath}; only relative asset paths can be packed`);
  }
  const resolved = normalizePath(`${dirnameOf(fromFile)}/${assetPath}`);
  if (!resolved || resolved === '..' || resolved.startsWith('../')) {
    throw new Error(`${fromFile} refers to ${assetPath}, which is outside the package`);
  }
  return resolved;
};
