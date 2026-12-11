/**
 * Writes the warehouse kit and robot 3D models of examples/omniverse-assets as
 * .glb files into Assets/Models, or into the folder given, with the same USD
 * to glTF conversion Studio uses for Android AR, so Unity shows the models the
 * other simulators show. Studio's starter 3D view uses the same files, from
 * frontend/public/models/library.
 *
 *   ../../backend/node_modules/.bin/ts-node --transpile-only --project ../../backend/tsconfig.json Tools/export_models.ts [folder]
 */
import fs from 'fs';
import path from 'path';
import { composeStage } from '../../../shared/packaging/usd-stage';
import { stageToGlb } from '../../../shared/packaging/gltf';

const assetRoot = path.resolve(__dirname, '../../omniverse-assets');
const modelDir = path.resolve(process.argv[2] || path.join(__dirname, '../Assets/Models'));
const MODELS = [
  'nvidia-f1tenth-amr/f1tenth_amr.usda',
  'warehouse-kit/charging_station.usda',
  'warehouse-kit/conveyor.usda',
  'warehouse-kit/dock.usda',
  'warehouse-kit/inspection_drone.usda',
  'warehouse-kit/no_go_area.usda',
  'warehouse-kit/output_location.usda',
  'warehouse-kit/pathway_area.usda',
  'warehouse-kit/storage_rack.usda',
];

fs.mkdirSync(modelDir, { recursive: true });
MODELS.forEach(model => {
  const stage = composeStage(model, layerPath => fs.readFileSync(path.join(assetRoot, layerPath), 'utf8'));
  const glb = stageToGlb(stage, 'SpatialDSL Studio');
  const target = path.join(modelDir, `${path.basename(model, '.usda')}.glb`);
  fs.writeFileSync(target, glb);
  process.stdout.write(`${model} -> ${path.relative(process.cwd(), target)} (${glb.byteLength} bytes)\n`);
});
