import React from 'react';
import { Group, Rect, Text } from 'react-konva';
import { LibraryGroupLayout, LIBRARY_GROUP_HEADER_HEIGHT } from '../../utils/libraryLayout';
import { LIBRARY_COLOR } from './ClassNode';

interface LibraryGroupFrameProps {
  group: LibraryGroupLayout;
  onToggle: (library: string) => void;
}

/** The frame around the read-only classes of one imported library. Click the header to show or hide unused classes. */
export const LibraryGroupFrame: React.FC<LibraryGroupFrameProps> = ({ group, onToggle }) => {
  const toggleText = group.expanded
    ? 'Hide unused classes'
    : group.hiddenCount > 0
      ? `Show all classes (${group.hiddenCount} hidden)`
      : '';
  return (
    <Group x={group.x} y={group.y}>
      <Rect
        width={group.width}
        height={group.height}
        fill="rgba(243, 229, 245, 0.35)"
        stroke={LIBRARY_COLOR}
        strokeWidth={1}
        dash={[8, 4]}
        cornerRadius={8}
        listening={false}
      />
      <Group onClick={() => onToggle(group.library.library)} onTap={() => onToggle(group.library.library)}>
        <Rect width={group.width} height={LIBRARY_GROUP_HEADER_HEIGHT} fill="rgba(0, 0, 0, 0)" />
        <Text
          text={`${group.label} (library, read-only)`}
          x={12}
          y={8}
          fontSize={13}
          fontStyle="bold"
          fill={LIBRARY_COLOR}
        />
        {toggleText && (
          <Text text={toggleText} x={12} y={24} fontSize={11} fill={LIBRARY_COLOR} textDecoration="underline" />
        )}
      </Group>
    </Group>
  );
};
