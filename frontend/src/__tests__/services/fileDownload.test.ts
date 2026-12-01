import { downloadFile, downloadAllFilesAsZip, downloadGeneratedFile } from '../../components/codegeneration/utils/fileDownload';
import { base64Encode } from '../../services/codegeneration/packaging/bytes';

// Mock JSZip — all new JSZip() calls return the same shared instance
jest.mock('jszip', () => {
  const sharedInstance = {
    file: jest.fn(),
    generateAsync: jest.fn().mockResolvedValue(new Blob(['zip content'])),
  };
  const MockJSZip = jest.fn().mockReturnValue(sharedInstance);
  (MockJSZip as any)._instance = sharedInstance;
  return {
    __esModule: true,
    default: MockJSZip,
  };
});

// Mock DOM APIs
let mockLink: any;
beforeEach(() => {
  // Reset JSZip mock instance methods between tests
  // CRA's resetMocks:true clears mockReturnValue between tests — restore it
  const JSZip = (require('jszip') as any).default;
  JSZip.mockReturnValue(JSZip._instance);
  JSZip._instance.file.mockReset();
  JSZip._instance.generateAsync.mockReset();
  JSZip._instance.generateAsync.mockResolvedValue(new Blob(['zip content']));
  mockLink = {
    href: '',
    download: '',
    click: jest.fn(),
  };

  const originalCreateElement = document.createElement.bind(document);
  jest.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    if (tag === 'a') return mockLink as any;
    return originalCreateElement(tag);
  });

  jest.spyOn(document.body, 'appendChild').mockImplementation((_el) => _el as any);
  jest.spyOn(document.body, 'removeChild').mockImplementation((_el) => _el as any);

  // Mock URL.createObjectURL and revokeObjectURL
  (window.URL as any).createObjectURL = jest.fn(() => 'blob:mocked-url');
  (window.URL as any).revokeObjectURL = jest.fn();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('downloadFile', () => {
  it('creates a download link and clicks it', () => {
    downloadFile('file content here', 'test.txt');

    expect(document.createElement).toHaveBeenCalledWith('a');
    expect(mockLink.download).toBe('test.txt');
    expect(mockLink.href).toBe('blob:mocked-url');
    expect(mockLink.click).toHaveBeenCalled();
  });

  it('appends and removes link from document body', () => {
    downloadFile('content', 'file.txt');

    expect(document.body.appendChild).toHaveBeenCalled();
    expect(document.body.removeChild).toHaveBeenCalled();
  });
});

describe('downloadAllFilesAsZip', () => {
  it('does nothing when files array is empty', async () => {
    await downloadAllFilesAsZip([]);

    expect(mockLink.click).not.toHaveBeenCalled();
  });

  it('does nothing when files is null/undefined', async () => {
    await downloadAllFilesAsZip(null as any);

    expect(mockLink.click).not.toHaveBeenCalled();
  });

  it('creates zip and triggers download', async () => {
    const JSZip = (require('jszip') as any).default;
    const mockZipInstance = JSZip._instance;

    await downloadAllFilesAsZip(
      [
        { filename: 'file1.ts', content: 'export const x = 1;' },
        { filename: 'file2.ts', content: 'export const y = 2;' },
      ],
      'output.zip'
    );

    expect(mockZipInstance.file).toHaveBeenCalledTimes(2);
    expect(mockZipInstance.file).toHaveBeenCalledWith('file1.ts', 'export const x = 1;');
    expect(mockZipInstance.generateAsync).toHaveBeenCalledWith({ type: 'blob' });
    expect(mockLink.download).toBe('output.zip');
    expect(mockLink.click).toHaveBeenCalled();
    expect((window.URL as any).revokeObjectURL).toHaveBeenCalled();
  });

  it('stores packed files in the zip as their bytes', async () => {
    const JSZip = (require('jszip') as any).default;

    await downloadAllFilesAsZip([
      { filename: 'warehouse_ar.usda', content: '#usda 1.0' },
      { filename: 'warehouse_ar.usdz', content: base64Encode(Uint8Array.of(9, 8, 7)), kind: 'packed' },
    ]);

    expect(JSZip._instance.file).toHaveBeenCalledWith('warehouse_ar.usda', '#usda 1.0');
    expect(JSZip._instance.file).toHaveBeenCalledWith('warehouse_ar.usdz', Uint8Array.of(9, 8, 7));
  });

  it('uses default filename when not specified', async () => {
    await downloadAllFilesAsZip([
      { filename: 'file1.ts', content: 'content' },
    ]);

    expect(mockLink.download).toBe('generated-artifacts.zip');
  });
});

describe('downloadGeneratedFile', () => {
  it('saves a packed file as its decoded bytes with its media type', () => {
    downloadGeneratedFile({ filename: 'warehouse_ar.glb', content: base64Encode(Uint8Array.of(1, 2, 3)), kind: 'packed' });

    const blob = (window.URL.createObjectURL as jest.Mock).mock.calls[0][0] as Blob;
    expect(blob.type).toBe('model/gltf-binary');
    expect(blob.size).toBe(3);
    expect(mockLink.download).toBe('warehouse_ar.glb');
    expect(mockLink.click).toHaveBeenCalled();
  });

  it('saves a text file as text', () => {
    downloadGeneratedFile({ filename: 'warehouse_ar.usda', content: '#usda 1.0' });

    const blob = (window.URL.createObjectURL as jest.Mock).mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/plain');
    expect(blob.size).toBe(9);
  });
});
