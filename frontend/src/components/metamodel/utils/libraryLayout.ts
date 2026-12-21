import { LibraryMetamodel, MetaClass, Metamodel } from '../../../models/types';
import { importedLibraries, libraryLabel } from '../../../services/libraries';
import { CLASS_WIDTH, getClassHeight } from './geometryUtils';

export const LIBRARY_GROUP_HEADER_HEIGHT = 40;
const GROUP_PADDING = 24;
const GROUP_GAP = 60;
const GROUP_MIN_WIDTH = 320;
const COLUMN_GAP = 50;
const ROW_GAP = 60;
const COLUMNS = 3;

/** One imported library as the class diagram shows it: a frame to the right of the own classes. */
export interface LibraryGroupLayout {
  library: LibraryMetamodel;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  expanded: boolean;
  /** The library classes in the frame, each a copy with its position in the frame. */
  classes: MetaClass[];
  hiddenCount: number;
}

/**
 * The frames of the imported libraries. Library classes have no stored
 * position, so the diagram places them in a grid inside a frame for each
 * library. A collapsed frame shows only the library classes that own classes
 * extend or refer to.
 */
export function layoutLibraryGroups(
  metamodel: Pick<Metamodel, 'classes' | 'imports'>,
  expanded: Record<string, boolean>
): LibraryGroupLayout[] {
  const own = metamodel.classes.filter(metaClass => !metaClass.importedFrom);
  const placed = own.filter(metaClass => metaClass.position);
  const startX = placed.length > 0
    ? Math.max(...placed.map(metaClass => metaClass.position!.x + CLASS_WIDTH)) + 120
    : 50;
  let nextY = placed.length > 0 ? Math.min(...placed.map(metaClass => metaClass.position!.y)) : 50;
  const usedIds = new Set(own.flatMap(metaClass => [
    ...(metaClass.superTypes || []),
    ...(metaClass.references || []).map(reference => reference.target),
  ]));

  return importedLibraries(metamodel).map(library => {
    const isExpanded = Boolean(expanded[library.library]);
    const libraryClasses = metamodel.classes.filter(metaClass => metaClass.importedFrom?.library === library.library);
    const shown = isExpanded ? libraryClasses : libraryClasses.filter(metaClass => usedIds.has(metaClass.id));
    const columns = Math.max(1, Math.min(COLUMNS, shown.length));
    const top = nextY + LIBRARY_GROUP_HEADER_HEIGHT;
    const classes: MetaClass[] = [];
    let rowTop = top;
    for (let start = 0; start < shown.length; start += columns) {
      const row = shown.slice(start, start + columns);
      const y = rowTop + 20;
      classes.push(...row.map((metaClass, column) => ({
        ...metaClass,
        position: { x: startX + GROUP_PADDING + column * (CLASS_WIDTH + COLUMN_GAP), y },
      })));
      rowTop += Math.max(...row.map(getClassHeight)) + ROW_GAP;
    }
    const width = Math.max(GROUP_MIN_WIDTH, columns * CLASS_WIDTH + (columns - 1) * COLUMN_GAP + 2 * GROUP_PADDING);
    const contentHeight = shown.length > 0 ? rowTop - ROW_GAP + 20 - top : 0;
    const height = LIBRARY_GROUP_HEADER_HEIGHT + contentHeight + GROUP_PADDING;
    const group: LibraryGroupLayout = {
      library,
      label: libraryLabel(library),
      x: startX,
      y: nextY,
      width,
      height,
      expanded: isExpanded,
      classes,
      hiddenCount: libraryClasses.length - shown.length,
    };
    nextY += height + GROUP_GAP;
    return group;
  });
}
