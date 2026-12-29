import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import JSZip from 'jszip';
import { OwnFilesTab } from '../../components/codegeneration/components/OwnFilesTab';
import { readOwnFiles } from '../../services/codegeneration/own-file-upload';
import { OwnFile, ownFilesProblem } from '../../services/codegeneration/own-files';

const mockValues: string[] = [];
jest.mock('@uiw/react-codemirror', () => ({
  __esModule: true,
  default: ({ value, onChange, editable }: { value: string; onChange: (value: string) => void; editable: boolean }) => {
    mockValues.push(value);
    return <textarea aria-label="Editor" defaultValue={value} readOnly={!editable} onChange={event => onChange(event.target.value)} />;
  },
}));

jest.mock('@codemirror/view', () => ({ EditorView: { lineWrapping: [] } }));
jest.mock('@codemirror/lang-javascript', () => ({ javascript: () => [] }));
jest.mock('@uiw/codemirror-theme-okaidia', () => ({ okaidia: [] }));

const save = jest.fn(async () => undefined as void);
let kept: OwnFile[];

const Tab: React.FC<{ start: OwnFile[]; canEdit?: boolean }> = ({ start, canEdit = true }) => {
  const [files, setFiles] = useState(start);
  kept = files;
  return (
    <OwnFilesTab configurationName="Home code" files={files} canEdit={canEdit} onSave={save} onChange={next => {
      const problem = ownFilesProblem(next);
      if (problem) throw new Error(problem);
      setFiles(next);
    }} />
  );
};
const names = () => within(screen.getByRole('list', { name: 'My files' })).getAllByRole('button').map(item => item.textContent);
const textFile = (name: string, content: string | Uint8Array) => new File([content as BlobPart], name);
const zipFile = async (name: string, content: Record<string, string>) => {
  const zip = new JSZip();
  Object.entries(content).forEach(([path, text]) => zip.file(path, text));
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], name);
};
const upload = (files: File[]) => fireEvent.change(screen.getByLabelText('Choose your files'), { target: { files } });

beforeEach(() => {
  save.mockReset().mockResolvedValue(undefined);
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

it('adds files and the files of a ZIP, and names those that are not text', async () => {
  render(<Tab start={[]} />);
  expect(screen.getByText(/has no files of your own/)).toBeInTheDocument();

  upload([
    textFile('brain.py', 'print("é")\r\n'), textFile('logo.png', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0])),
    await zipFile('more.zip', { 'lib/b.py': 'b', 'lib/.DS_Store': 'x', '__MACOSX/lib/._b.py': 'x' }),
  ]);

  expect(await screen.findByText(/left out: logo\.png\./)).toBeInTheDocument();
  expect(names()).toEqual(['brain.py', 'lib/b.py']);
  expect(kept[0].content).toBe('print("é")\r\n');
});

it('asks before it replaces a file', async () => {
  render(<Tab start={[{ path: 'brain.py', content: 'old' }]} />);
  jest.mocked(window.confirm).mockReturnValueOnce(false);
  upload([textFile('brain.py', 'new')]);
  await waitFor(() => expect(window.confirm).toHaveBeenCalledWith('Replace brain.py?'));
  expect(kept[0].content).toBe('old');

  upload([textFile('brain.py', 'new')]);
  await waitFor(() => expect(kept).toEqual([{ path: 'brain.py', content: 'new' }]));
  await waitFor(() => expect(screen.getByLabelText('Editor')).toHaveValue('new'));
});

it('makes, renames and deletes a file, and refuses a name that is in use', () => {
  render(<Tab start={[{ path: 'a.py', content: 'A' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'New file' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('File name'), { target: { value: 'A.PY' } });
  expect(within(dialog).getByText('There is already a file "a.py".')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Create' })).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText('File name'), { target: { value: 'b.py' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
  expect(names()).toEqual(['a.py', 'b.py']);

  fireEvent.click(screen.getByText('a.py'));
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
  const rename = screen.getAllByRole('dialog').pop()!;
  fireEvent.change(within(rename).getByLabelText('File name'), { target: { value: 'z.py' } });
  fireEvent.click(within(rename).getByRole('button', { name: 'Rename' }));
  expect(kept).toEqual([{ path: 'b.py', content: '' }, { path: 'z.py', content: 'A' }]);

  fireEvent.click(screen.getByRole('button', { name: 'Delete', hidden: true }));
  expect(kept).toEqual([{ path: 'b.py', content: '' }]);
});

it('keeps each change at once and saves it a moment later, or when the user leaves', async () => {
  jest.useFakeTimers();
  mockValues.length = 0;
  const { unmount } = render(<Tab start={[{ path: 'a.py', content: '' }]} />);
  fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'x' } });
  fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'xy' } });
  expect(kept[0].content).toBe('xy');
  // A new value would replace what the user types at that moment.
  expect(new Set(mockValues)).toEqual(new Set(['']));
  expect(save).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent('Saved');

  save.mockRejectedValueOnce(new Error('offline'));
  fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'xyz' } });
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(screen.getByRole('alert')).toHaveTextContent('Studio did not save your files: offline');

  fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'last' } });
  unmount();
  expect(save).toHaveBeenCalledTimes(3);
});

it('can only be read without the right to edit', () => {
  render(<Tab canEdit={false} start={[{ path: 'a.py', content: 'A' }]} />);
  expect(screen.queryByRole('button', { name: 'New file' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Editor')).toHaveAttribute('readonly');
});

it('refuses a file that is too large, and a ZIP that is not one', async () => {
  await expect(readOwnFiles([textFile('big.txt', 'x'.repeat(1024 * 1024 + 1))])).rejects.toThrow('"big.txt" is larger than 1 MB.');
  await expect(readOwnFiles([textFile('a.zip', 'no')])).rejects.toThrow('Studio cannot open "a.zip"');
  expect(await readOwnFiles([textFile('latin1.txt', Uint8Array.from([0x63, 0xe9, 0x20]))])).toEqual({ files: [], notText: ['latin1.txt'] });
});
