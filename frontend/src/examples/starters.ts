/**
 * The starters that a new project can include. The page reads this list, and
 * `starter-data.ts` has the artifacts of each one. They are apart because the
 * page loads the large data only when a starter is imported.
 */
export const STARTERS = [
  {
    key: 'smart-warehouse',
    name: 'Smart Warehouse',
    description: 'Imports the metamodel, model, viewpoints, saved views, and both Visual Components and Omniverse generator configurations into this project.',
  },
  {
    key: 'smart-home',
    name: 'Smart Home',
    description: 'Imports a smart home language with spatial rules and behaviours, a five-room home with 13 devices, floor-plan, 3D and behaviour views, a device configuration generator, and a pretend home in Python that tests the behaviours.',
  },
  {
    key: 'smart-farm',
    name: 'Smart Farm',
    description: 'Imports a farm language with spatial rules and behaviours, a farm with four fields, valves that share a pump, and two field robots, map, 3D and behaviour views, and a pretend farm in Python with a brain that gives the robots their jobs.',
  },
  {
    key: 'uml-activity',
    name: 'UML Activity',
    description: 'Imports the UML activity-diagram language, an order-processing model, and its two saved activity views.',
  },
] as const;

export type StarterKey = typeof STARTERS[number]['key'];
