import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TemplateOutputOptions } from '../../components/codegeneration/components/TemplateOutputOptions';
import { GeneratedFilesTab } from '../../components/codegeneration/components/GeneratedFilesTab';
import { ProjectTemplate } from '../../components/codegeneration/types';

// CodeMirror ships untranspiled ESM dependencies that CRA's jest cannot load.
jest.mock('@uiw/react-codemirror', () => ({ __esModule: true, default: () => null }));
jest.mock('@codemirror/lang-javascript', () => ({ javascript: () => [] }));
jest.mock('@uiw/codemirror-theme-okaidia', () => ({ okaidia: [] }));

const arTemplate: ProjectTemplate = {
  id: 'ar',
  name: 'Generate AR Scene',
  language: 'plaintext',
  content: '#usda 1.0',
  outputPattern: 'warehouse_ar.usda',
  settings: { scale: '0.01' },
  packages: ['usdz'],
};

describe('TemplateOutputOptions', () => {
  it('edits settings and the packed files written from the output', () => {
    const onChange = jest.fn();
    render(<TemplateOutputOptions template={arTemplate} onChange={onChange} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /\.glb/ }));
    expect(onChange).toHaveBeenLastCalledWith({ packages: ['usdz', 'glb'] });
    fireEvent.click(screen.getByRole('checkbox', { name: /\.usdz/ }));
    expect(onChange).toHaveBeenLastCalledWith({ packages: undefined });

    fireEvent.change(screen.getByDisplayValue('0.01'), { target: { value: '0.02' } });
    expect(onChange).toHaveBeenLastCalledWith({ settings: { scale: '0.02' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add setting' }));
    const names = screen.getAllByRole('textbox', { name: 'Name' });
    fireEvent.change(names[1], { target: { value: '2fast' } });
    expect(screen.getByText('Letters, digits and _ only, not starting with a digit')).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({ settings: { scale: '0.02' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove setting scale' }));
    expect(onChange).toHaveBeenLastCalledWith({ settings: undefined });
  });
});

describe('GeneratedFilesTab', () => {
  it('lists what a packed file holds and downloads it whole', () => {
    const packed = {
      filename: 'warehouse_ar.usdz',
      content: 'AAAA',
      kind: 'packed' as const,
      entries: ['warehouse_ar.usda', 'omniverse-assets/warehouse-kit/dock.usda'],
    };
    const onDownloadFile = jest.fn();
    render(
      <GeneratedFilesTab files={[packed]} selectedIndex={0} onSelectFile={jest.fn()}
        onDownloadFile={onDownloadFile} onDownloadAll={jest.fn()} />
    );

    expect(screen.getByText(/AR package for iPhone and iPad/)).toBeInTheDocument();
    expect(screen.getByText('Built from 2 files:')).toBeInTheDocument();
    expect(screen.getByText('omniverse-assets/warehouse-kit/dock.usda')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download warehouse_ar.usdz' }));
    expect(onDownloadFile).toHaveBeenCalledWith(packed);
  });

  it('offers View on phone only when the page passes a handler', () => {
    const file = { filename: 'warehouse_ar.glb', content: 'AAAA', kind: 'packed' as const };
    const onViewOnPhone = jest.fn();
    const { rerender } = render(
      <GeneratedFilesTab files={[file]} selectedIndex={0} onSelectFile={jest.fn()}
        onDownloadFile={jest.fn()} onDownloadAll={jest.fn()} />
    );
    expect(screen.queryByRole('button', { name: 'View on phone' })).not.toBeInTheDocument();

    rerender(
      <GeneratedFilesTab files={[file]} selectedIndex={0} onSelectFile={jest.fn()}
        onDownloadFile={jest.fn()} onDownloadAll={jest.fn()} onViewOnPhone={onViewOnPhone} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'View on phone' }));
    expect(onViewOnPhone).toHaveBeenCalled();
  });
});
