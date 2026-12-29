import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CodeGenerator from '../../components/codegeneration/CodeGenerator';
import { ErrorSnackbar } from '../../components/common/ErrorSnackbar';
import { codeGenerationService } from '../../services/codegeneration';
import { OwnFileClashError, TemplateGenerationError } from '../../services/codegeneration/codegen-model-generation.service';

jest.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({ can: () => true, project: { id: 'project' } }),
}));
jest.mock('../../services/model', () => ({
  modelService: { getAllModels: () => [{ id: 'model', name: 'Warehouse', conformsTo: 'mm' }] },
}));
jest.mock('../../services/metamodel', () => ({
  metamodelService: { getAllMetamodels: () => [], getMetamodelById: () => undefined },
}));
jest.mock('../../services/codegeneration', () => ({
  codeGenerationService: {
    getAllProjects: () => [{ id: 'config', name: 'Layout', targetMetamodelId: 'mm', templates: [] }],
    getAllTemplates: () => [],
    loadExampleTemplates: jest.fn(),
    generateProjectCodeFromModel: jest.fn(),
  },
}));
jest.mock('../../components/common', () => ({ ShareDialog: () => null }));
jest.mock('../../components/codegeneration/components/GeneratedFilesTab', () => ({ GeneratedFilesTab: () => null }));
jest.mock('../../components/codegeneration/components/TemplateEditor', () => ({ TemplateEditor: () => null }));
jest.mock('../../components/codegeneration/components/ConfigurationTemplatesTab', () => ({
  ConfigurationTemplatesTab: () => null,
}));
jest.mock('../../components/codegeneration/components/OwnFilesTab', () => ({ OwnFilesTab: () => null }));

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  render(<><ErrorSnackbar /><CodeGenerator /></>);
});

afterEach(() => { jest.restoreAllMocks(); });

it('names the failed template without showing the compiler output', async () => {
  const error = new TemplateGenerationError('Layout', new Error('Parse error on line 1'));
  (codeGenerationService.generateProjectCodeFromModel as jest.Mock).mockRejectedValueOnce(error);
  fireEvent.click(screen.getByText('Generate Code'));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Studio could not generate code. Check the template "Layout".');
  expect(alert).not.toHaveTextContent('Parse error');
});

it('says which file of the user is in the way', async () => {
  const error = new OwnFileClashError('My files has "main.py", but Studio also generates "main.py". Rename one of them.');
  (codeGenerationService.generateProjectCodeFromModel as jest.Mock).mockRejectedValueOnce(error);
  fireEvent.click(screen.getByText('Generate Code'));
  expect(await screen.findByRole('alert')).toHaveTextContent(error.message);
});

it('shows a plain message when a configuration file is invalid', async () => {
  fireEvent.click(screen.getByText('Configurations'));
  const input = document.querySelector('input[type="file"]')!;
  fireEvent.change(input, { target: { files: [{ text: async () => '{' }] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('Studio could not import the generator configuration.');
});
