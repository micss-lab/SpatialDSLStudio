import fs from 'fs';
import path from 'path';
import { Metamodel, Model, RepresentationDescription, Viewpoint } from '../../models/types';
import { concreteSyntaxResolver } from '../../services/diagram/concrete-syntax.resolver';
import { withImports } from '../../services/libraries';
import metamodelData from '../../examples/data/smart-warehouse-metamodel.json';
import modelData from '../../examples/data/smart-warehouse-model.json';
import viewpointsData from '../../examples/data/smart-warehouse-viewpoints.json';
import omniverseProject from '../../examples/data/smart-warehouse-omniverse-project.json';
import uploadsData from '../../examples/data/smart-warehouse-uploads.json';

const metamodel = withImports(metamodelData as unknown as Metamodel);
const model = modelData as unknown as Model;
const viewpoints = viewpointsData as unknown as Viewpoint[];
const uploads = uploadsData as Array<{ file: string; metaClassId?: string; elementId?: string }>;
const defaults = omniverseProject.assets.defaults as Record<string, { asset: string }>;
const className = (id: string) => metamodel.classes.find(metaClass => metaClass.id === id)!.name;

/** The .glb the 3D view draws for a library asset: the same model, converted with Studio's USD to glTF converter. */
const VIEW_MODELS: Record<string, string> = {
  'nvidia-f1tenth-amr/f1tenth_amr_collision.usda': '/models/library/f1tenth_amr.glb',
};
const viewModelOf = (asset: string) => VIEW_MODELS[asset] || `/models/library/${path.basename(asset, '.usda')}.glb`;

const diagrams = viewpoints.flatMap(viewpoint => viewpoint.representationDescriptions
  .filter(representation => representation.kind === 'diagram')
  .map(representation => ({ viewpoint, representation: representation as RepresentationDescription })));

describe('Smart Warehouse starter 3D models', () => {
  it('draws every class in the 3D view with the library model the export uses', () => {
    const drawn: string[] = [];
    diagrams.forEach(({ viewpoint, representation }) => {
      representation.visibleMetaClassIds!.forEach(metaClassId => {
        const binding = defaults[className(metaClassId)];
        const element = { id: 'probe', modelElementId: metaClassId, style: {}, references: {} } as any;
        const resolved = concreteSyntaxResolver.resolve3D(element, metamodel, representation, viewpoint);
        expect([representation.name, className(metaClassId), resolved.modelUrl])
          .toEqual([representation.name, className(metaClassId), binding ? viewModelOf(binding.asset) : undefined]);
        if (resolved.modelUrl) drawn.push(resolved.modelUrl);
      });
    });
    Array.from(new Set(drawn)).forEach(url => expect(fs.existsSync(path.join(process.cwd(), 'public', url))).toBe(true));
  });

  it('draws uploaded models in the 3D view, as the export does', () => {
    uploads.forEach(upload => {
      expect(fs.existsSync(path.join(process.cwd(), 'public', upload.file))).toBe(true);
      const withUpload = JSON.parse(JSON.stringify(metamodel)) as Metamodel;
      const metaClass = withUpload.classes.find(candidate => candidate.id === upload.metaClassId);
      if (metaClass) metaClass.concreteSyntax = { ...metaClass.concreteSyntax, three_d: { modelFileId: 'uploaded' } };
      const element = upload.elementId
        ? { ...model.elements.find(candidate => candidate.id === upload.elementId)!, presentation: { appearance: { modelFileId: 'uploaded' } } }
        : { id: 'probe', modelElementId: upload.metaClassId!, style: {}, references: {} };

      diagrams.filter(({ representation }) => representation.visibleMetaClassIds!.includes(element.modelElementId))
        .forEach(({ viewpoint, representation }) => {
          expect(concreteSyntaxResolver.resolve3D(element as any, withUpload, representation, viewpoint).modelFileId).toBe('uploaded');
        });
    });
  });
});
