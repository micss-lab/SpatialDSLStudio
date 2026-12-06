import { CodeGenerationProject, Model } from '../../../models/types';

/**
 * Picks the model a generator configuration runs against: the requested model
 * when the page was opened for one, otherwise the first model a template names,
 * otherwise the first model of the configuration's metamodel.
 */
export const pickInputModel = (
  project: CodeGenerationProject,
  candidates: Model[],
  requestedModel?: Model | null
): Model => {
  if (candidates.length === 0) {
    throw new Error(`No models found for metamodel: ${project.targetMetamodelId}`);
  }
  if (requestedModel) {
    if (!candidates.some(model => model.id === requestedModel.id)) {
      throw new Error(`Selected generator configuration does not target the model's metamodel: ${requestedModel.conformsTo}`);
    }
    return requestedModel;
  }
  for (const template of project.templates) {
    const named = candidates.find(model => template.templateContent.includes(model.name));
    if (named) return named;
  }
  return candidates[0];
};
