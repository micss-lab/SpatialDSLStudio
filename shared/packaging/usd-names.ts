/**
 * Finds physics properties that USD does not know. A simulator ignores such a
 * property without a message, so the scene loads and behaves wrong.
 */

const PROPERTIES = new Set([
  'angularVelocity', 'approximation', 'axis', 'body0', 'body1', 'breakForce', 'breakTorque', 'centerOfMass',
  'collisionEnabled', 'coneAngle0Limit', 'coneAngle1Limit', 'density', 'diagonalInertia', 'dynamicFriction',
  'excludeFromArticulation', 'filteredGroups', 'filteredPairs', 'gravityDirection', 'gravityMagnitude',
  'invertFilteredGroups', 'jointEnabled', 'kinematicEnabled', 'localPos0', 'localPos1', 'localRot0', 'localRot1',
  'lowerLimit', 'mass', 'maxDistance', 'mergeGroup', 'minDistance', 'principalAxes', 'restitution',
  'rigidBodyEnabled', 'simulationOwner', 'startsAsleep', 'staticFriction', 'upperLimit', 'velocity',
].map(name => `physics:${name}`));

const DRIVE = /^drive:\w+:physics:(damping|maxForce|stiffness|targetPosition|targetVelocity|type)$/;
const LIMIT = /^limit:\w+:physics:(high|low)$/;
const BINDING = /^material:binding(:(full|preview|physics))?$|^material:binding:collection:/;

const isKnown = (name: string): boolean => PROPERTIES.has(name) || DRIVE.test(name) || LIMIT.test(name) || BINDING.test(name);

/** A property line of USD text: a type or `rel`, then a name with a namespace. */
const PROPERTY = /^\s*(?:(?:prepend|append|add|delete)\s+)?(?:uniform\s+|varying\s+)?(?!custom\b)[A-Za-z]\w*(?:\[\])?\s+((?:physics|drive|limit|material):[\w:]+)/;

/** The same words in the order that USD knows. */
function suggestion(name: string): string | undefined {
  const parts = name.split(':');
  const rotations = parts.map((_, i) => [...parts.slice(i), ...parts.slice(0, i)]);
  const moved = parts[0] === 'physics' && parts.length === 4 ? [[parts[1], parts[2], 'physics', parts[3]]] : [];
  return [...moved, ...rotations].map(words => words.join(':')).find(isKnown);
}

export function usdNameWarnings(filename: string, text: string): string[] {
  const lines = new Map<string, number[]>();
  text.split('\n').forEach((line, index) => {
    const name = PROPERTY.exec(line)?.[1];
    if (name && !isKnown(name)) lines.set(name, [...(lines.get(name) || []), index + 1]);
  });
  return Array.from(lines, ([name, at]) => {
    const better = suggestion(name);
    return `${filename}, line ${at[0]}${at.length > 1 ? ` and ${at.length - 1} more` : ''}: USD has no physics property "${name}", `
      + `so a simulator ignores it.${better ? ` Use "${better}".` : ''}`;
  });
}
