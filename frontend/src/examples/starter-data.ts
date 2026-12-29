import { StarterKey } from './starters';
import smartWarehouseMetamodel from './data/smart-warehouse-metamodel.json';
import smartWarehouseModel from './data/smart-warehouse-model.json';
import smartWarehouseViews from './data/smart-warehouse-views.json';
import smartWarehouseViewpoints from './data/smart-warehouse-viewpoints.json';
import smartWarehouseProject from './data/smart-warehouse-project.json';
import smartWarehouseOmniverseProject from './data/smart-warehouse-omniverse-project.json';
import smartWarehouseArProject from './data/smart-warehouse-ar-project.json';
import smartWarehouseUploads from './data/smart-warehouse-uploads.json';
import smartHomeMetamodel from './data/smart-home-metamodel.json';
import smartHomeModel from './data/smart-home-model.json';
import smartHomeViews from './data/smart-home-views.json';
import smartHomeViewpoints from './data/smart-home-viewpoints.json';
import smartHomeProject from './data/smart-home-project.json';
import smartHomeBrainProject from './data/smart-home-brain-project.json';
import smartFarmMetamodel from './data/smart-farm-metamodel.json';
import smartFarmModel from './data/smart-farm-model.json';
import smartFarmViews from './data/smart-farm-views.json';
import smartFarmViewpoints from './data/smart-farm-viewpoints.json';
import smartFarmBrainProject from './data/smart-farm-brain-project.json';
import activityDiagramMetamodel from './data/activity-diagram-metamodel.json';
import activityDiagramModel from './data/activity-diagram-model.json';
import activityDiagramViews from './data/activity-diagram-views.json';
import activityDiagramViewpoints from './data/activity-diagram-viewpoints.json';

/** The artifacts of a starter as the files hold them, with fixed IDs. */
export interface StarterData {
  metamodel: { id: string };
  model: { id: string };
  views: Array<{ id: string }>;
  viewpoints: Array<{ id: string }>;
  /** Generator configurations. One without templates gets those of the behaviour controller. */
  projects: Array<{ id: string; targetMetamodelId: string; templates?: unknown[] }>;
  uploads?: Array<{ file: string; metaClassId?: string; elementId?: string }>;
}

export const STARTER_DATA: Record<StarterKey, StarterData> = {
  'smart-warehouse': {
    metamodel: smartWarehouseMetamodel,
    model: smartWarehouseModel,
    views: smartWarehouseViews,
    viewpoints: smartWarehouseViewpoints,
    projects: [smartWarehouseProject, smartWarehouseOmniverseProject, smartWarehouseArProject],
    uploads: smartWarehouseUploads,
  },
  'smart-home': {
    metamodel: smartHomeMetamodel,
    model: smartHomeModel,
    views: smartHomeViews,
    viewpoints: smartHomeViewpoints,
    projects: [smartHomeProject, smartHomeBrainProject],
  },
  'smart-farm': {
    metamodel: smartFarmMetamodel,
    model: smartFarmModel,
    views: smartFarmViews,
    viewpoints: smartFarmViewpoints,
    projects: [smartFarmBrainProject],
  },
  'uml-activity': {
    metamodel: activityDiagramMetamodel,
    model: activityDiagramModel,
    views: activityDiagramViews,
    viewpoints: activityDiagramViewpoints,
    projects: [],
  },
};
