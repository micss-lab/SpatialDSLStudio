import fs from 'fs';
import path from 'path';

// The frontend cannot import shared/, so these folders are mirrored.
// Frontend files are read at run time: the backend image has no frontend/ folder.
const repoRoot = path.resolve(__dirname, '../../../..');
const mirrors: Array<[string, string, number]> = [
  ['shared/packaging', 'frontend/src/services/codegeneration/packaging', 7],
  ['shared/behaviour', 'frontend/src/services/behaviour', 6],
  ['shared/system-net', 'frontend/src/services/system-net', 5],
];

describe.each(mirrors)('parity between %s and the frontend mirror %s', (shared, frontend, leastFiles) => {
  const sharedDir = path.join(repoRoot, shared);
  const frontendDir = path.join(repoRoot, frontend);
  const sharedFiles = fs.readdirSync(sharedDir).filter(name => name.endsWith('.ts')).sort();

  it('mirrors the same files', () => {
    expect(sharedFiles.length).toBeGreaterThanOrEqual(leastFiles);
    expect(fs.readdirSync(frontendDir).filter(name => name.endsWith('.ts')).sort()).toEqual(sharedFiles);
  });

  it.each(sharedFiles)('keeps %s identical', name => {
    expect(fs.readFileSync(path.join(frontendDir, name), 'utf8')).toBe(fs.readFileSync(path.join(sharedDir, name), 'utf8'));
  });
});
