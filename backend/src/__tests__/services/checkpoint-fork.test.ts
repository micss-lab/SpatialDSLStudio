import { ProjectArtifactSnapshot, ProjectArtifactType } from '../../../../shared/types';
import { artifactsForFork } from '../../services/lifecycle/checkpoint-fork';

const snapshot = (type: ProjectArtifactType, id: string, data: ProjectArtifactSnapshot['data'] = {}): ProjectArtifactSnapshot => ({
  type, id, name: id, data, dependencies: [], contentHash: 'fixture',
});

it('remaps file references in saved appearance and notation while preserving semantic literals and element IDs', () => {
  const source = [
    snapshot('epackage', 'core'),
    snapshot('file', 'asset', { dataBase64: 'Ynl0ZXM=' }),
    snapshot('metamodel', 'dsl', { conformsToId: 'core', classes: [{ id: 'rack', concreteSyntax: { three_d: { modelFileId: 'asset' } } }] }),
    snapshot('model', 'floor', {
      conformsToId: 'dsl', metamodelId: 'dsl',
      elements: [{
        id: 'element', modelElementId: 'rack',
        style: { description: 'asset', appearance: '{"imageFileId":"asset"}' },
        presentation: { appearance: { modelFileId: 'asset' } },
      }],
    }),
  ];

  const [core, file, dsl, floor] = artifactsForFork(source, 'new-owner');
  expect(new Set([core.id, file.id, dsl.id, floor.id]).size).toBe(4);
  expect(file.id).not.toBe('asset');
  expect(file.data.dataBase64).toBe('Ynl0ZXM=');
  expect(dsl.data).toMatchObject({ conformsToId: core.id, userId: 'new-owner' });
  expect(dsl.data.classes[0]).toEqual({ id: 'rack', concreteSyntax: { three_d: { modelFileId: file.id } } });
  expect(floor.data).toMatchObject({ conformsToId: dsl.id, metamodelId: dsl.id });
  expect(floor.data.elements[0]).toEqual({
    id: 'element', modelElementId: 'rack',
    style: { description: 'asset', appearance: JSON.stringify({ imageFileId: file.id }) },
    presentation: { appearance: { modelFileId: file.id } },
  });
  expect(source[3].data.elements[0].style.appearance).toBe('{"imageFileId":"asset"}');
});

it('rejects a file reference outside the saved graph', () => {
  const source = [snapshot('epackage', 'core'), snapshot('metamodel', 'dsl', {
    conformsToId: 'core', classes: [{ concreteSyntax: { two_d: { imageFileId: 'outside' } } }],
  })];
  expect(() => artifactsForFork(source, 'new-owner')).toThrow('dsl references a file missing from this checkpoint.');
});
