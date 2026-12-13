import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MetaClassNotationEditor from '../../components/metamodel/MetaClassNotationEditor';
import { fileStorageService } from '../../services/core';
import { metamodelService } from '../../services/metamodel';

jest.mock('../../services/core', () => ({ fileStorageService: { uploadFile: jest.fn() } }));
jest.mock('../../services/metamodel', () => ({
  metamodelService: { updateMetaClass: jest.fn(), getMetamodelById: jest.fn() },
}));

const robot = { id: 'robot', name: 'MobileRobot', placement: '3d', attributes: [], references: [], concreteSyntax: { three_d: { fallbackShape: 'box' } } } as any;
const metamodel = { id: 'warehouse', name: 'Warehouse', classes: [robot] } as any;

const renderEditor = (selectedClass = robot) => render(
  <MetaClassNotationEditor
    metamodel={metamodel}
    selectedClass={selectedClass}
    selectedReference={null}
    readOnly={false}
    onUpdateMetamodel={jest.fn()}
    onUpdateSelectedClass={jest.fn()}
    onUpdateSelectedReference={jest.fn()}
  />
);

const chooseFile = (file: File) => {
  const input = screen.getByText('Upload GLB').querySelector('input[type=file]')!;
  fireEvent.change(input, { target: { files: [file] } });
};

describe('MetaClassNotationEditor 3D model upload', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stores an uploaded .glb as the class model that the 3D view and code generation use', async () => {
    jest.mocked(fileStorageService.uploadFile).mockResolvedValue('file-1');
    jest.mocked(metamodelService.getMetamodelById).mockReturnValue(metamodel);
    renderEditor();

    chooseFile(new File([new Uint8Array([1, 2, 3])], 'robot.glb', { type: 'model/gltf-binary' }));

    await waitFor(() => expect(metamodelService.updateMetaClass).toHaveBeenCalledWith('warehouse', 'robot', {
      concreteSyntax: { three_d: { fallbackShape: 'box', modelFileId: 'file-1' } },
    }));
  });

  it('refuses a file that is not a .glb', async () => {
    renderEditor();

    chooseFile(new File(['x'], 'robot.obj'));

    expect(await screen.findByText('Upload a .glb 3D model file.')).toBeInTheDocument();
    expect(fileStorageService.uploadFile).not.toHaveBeenCalled();
  });

  it('removes the uploaded model', () => {
    renderEditor({ ...robot, concreteSyntax: { three_d: { modelFileId: 'file-1' } } });

    fireEvent.click(screen.getByText('Remove upload'));

    expect(metamodelService.updateMetaClass).toHaveBeenCalledWith('warehouse', 'robot', {
      concreteSyntax: { three_d: { modelFileId: undefined } },
    });
  });
});

describe('MetaClassNotationEditor 3D section', () => {
  it('shows 3D notation only for classes with placement 3D', () => {
    const task = { id: 'task', name: 'Task', attributes: [], references: [] } as any;
    const flat = { id: 'mark', name: 'FloorMark', placement: '2d', attributes: [], references: [] } as any;
    const withOthers = { ...metamodel, classes: [robot, task, flat] };
    const renderFor = (selectedClass: any) => render(
      <MetaClassNotationEditor
        metamodel={withOthers}
        selectedClass={selectedClass}
        selectedReference={null}
        readOnly={false}
        onUpdateMetamodel={jest.fn()}
        onUpdateSelectedClass={jest.fn()}
        onUpdateSelectedReference={jest.fn()}
      />
    );

    const { unmount } = renderFor(robot);
    expect(screen.getByText('Upload GLB')).toBeInTheDocument();
    expect(screen.queryByTestId('three-d-notation-hidden')).not.toBeInTheDocument();
    unmount();

    renderFor(flat);
    expect(screen.queryByText('Upload GLB')).not.toBeInTheDocument();
    expect(screen.getByTestId('three-d-notation-hidden')).toHaveTextContent('placement 3D');
  });
});
