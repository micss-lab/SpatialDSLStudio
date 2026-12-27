import warehouseModel from '../../examples/data/smart-warehouse-model.json';
import warehouseViews from '../../examples/data/smart-warehouse-views.json';
import { Diagram, Model } from '../../models/types';
import { copyOfModel } from '../../services/model/model-copy.service';

it('copies a model and its views with new IDs and the same contents', () => {
  const model = { ...warehouseModel, isOwner: false, ownerEmail: 'other' } as unknown as Model;
  const views = (warehouseViews as unknown as Diagram[]).filter(view => view.modelId === model.id);
  const copy = copyOfModel(model, views, 'Second layout');

  expect(copy.model).toMatchObject({ name: 'Second layout', conformsTo: model.conformsTo });
  expect(copy.model).not.toHaveProperty('ownerEmail');
  expect(copy.model.elements.map(element => element.placement)).toEqual(model.elements.map(element => element.placement));
  expect(copy.model.elements.map(element => element.modelElementId)).toEqual(model.elements.map(element => element.modelElementId));
  expect(copy.views).toHaveLength(views.length);
  copy.views.forEach(view => expect(view.modelId).toBe(copy.model.id));

  const text = JSON.stringify(copy);
  [model, ...model.elements, ...views].forEach(({ id }) => expect(text).not.toContain(id));
});
