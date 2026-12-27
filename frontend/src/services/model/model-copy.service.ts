import { v4 as uuidv4 } from 'uuid';
import { Diagram, Model } from '../../models/types';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Replaces each text and each key that is one of the IDs, at any depth. */
function withNewIds<T>(value: T, ids: Map<string, string>): T {
  if (typeof value === 'string') return (ids.get(value) ?? value) as unknown as T;
  if (Array.isArray(value)) return value.map(item => withNewIds(item, ids)) as unknown as T;
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [ids.get(key) ?? key, withNewIds(item, ids)])) as T;
}

/** A copy of a model and its views. All its parts get new IDs, because an ID is unique in the database. */
export function copyOfModel(model: Model, views: Diagram[], name: string): { model: Model; views: Diagram[] } {
  const parts = [model, ...model.elements, ...(model.connections || []), ...views, ...views.flatMap(view => view.elements)];
  const ids = new Map(parts.filter(({ id }) => id).map(({ id }) => [id, uuidv4()]));
  const { isOwner, ownerEmail, ...own } = model;
  return { model: { ...withNewIds(own, ids), name }, views: withNewIds(views, ids) };
}
