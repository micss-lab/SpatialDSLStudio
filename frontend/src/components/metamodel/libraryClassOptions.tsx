import React from 'react';
import { Chip, ListSubheader, MenuItem } from '@mui/material';
import { MetaClass } from '../../models/types';
import { libraryLabel } from '../../services/libraries';
import { LIBRARY_COLOR } from './components/canvas/ClassNode';

/** The chip that marks a read-only class or enum of an imported library, for example "Behaviour v1". */
export const LibraryChip: React.FC<{ label: string; size?: 'small' | 'medium' }> = ({ label, size = 'small' }) => (
  <Chip
    size={size}
    variant="outlined"
    label={label}
    sx={{ borderColor: LIBRARY_COLOR, color: LIBRARY_COLOR, fontWeight: 500 }}
  />
);

/** The library label of a class, or undefined for an own class. */
export const classLibraryLabel = (metaClass: Pick<MetaClass, 'importedFrom'> | null | undefined): string | undefined => (
  metaClass?.importedFrom ? libraryLabel(metaClass.importedFrom) : undefined
);

/**
 * The menu items of a class picker: the own classes first, then the classes
 * of each imported library under a header with the library name.
 */
export function classMenuItems(classes: MetaClass[]): React.ReactNode[] {
  const option = (metaClass: MetaClass) => (
    <MenuItem key={metaClass.id} value={metaClass.id}>
      {metaClass.name}{metaClass.abstract ? ' (abstract)' : ''}
    </MenuItem>
  );
  const own = classes.filter(metaClass => !metaClass.importedFrom);
  const byLibrary = new Map<string, MetaClass[]>();
  classes.filter(metaClass => metaClass.importedFrom).forEach(metaClass => {
    const label = classLibraryLabel(metaClass)!;
    byLibrary.set(label, [...(byLibrary.get(label) || []), metaClass]);
  });
  return [
    ...own.map(option),
    ...Array.from(byLibrary.entries()).flatMap(([label, libraryClasses]) => [
      <ListSubheader key={`library-${label}`} sx={{ color: LIBRARY_COLOR, lineHeight: '32px' }}>
        {label} (library)
      </ListSubheader>,
      ...libraryClasses.map(option),
    ]),
  ];
}
