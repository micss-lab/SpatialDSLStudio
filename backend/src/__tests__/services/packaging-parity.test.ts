import fs from 'fs';
import path from 'path';

// The frontend cannot import shared/, so the packaging folder is mirrored.
// Frontend files are read at run time: the backend image has no frontend/ folder.
const repoRoot = path.resolve(__dirname, '../../../..');
const sharedDir = path.join(repoRoot, 'shared/packaging');
const frontendDir = path.join(repoRoot, 'frontend/src/services/codegeneration/packaging');

describe('packaging parity between shared/ and the frontend mirror', () => {
  const sharedFiles = fs.readdirSync(sharedDir).filter(name => name.endsWith('.ts')).sort();

  it('mirrors the same files', () => {
    expect(sharedFiles.length).toBeGreaterThanOrEqual(7);
    expect(fs.readdirSync(frontendDir).filter(name => name.endsWith('.ts')).sort()).toEqual(sharedFiles);
  });

  it.each(sharedFiles)('keeps %s identical', name => {
    expect(fs.readFileSync(path.join(frontendDir, name), 'utf8')).toBe(fs.readFileSync(path.join(sharedDir, name), 'utf8'));
  });
});
