import { Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { DARK, type HomeSort, type PostTypeFilter } from '@jax/shared';
import { showMenu } from '@/dialog';

/** D270: the filter button's choices (Home and, D284, topics). */
export const SORT_LABELS: Record<HomeSort, string> = {
  new: 'Newest first',
  old: 'Oldest first',
  top: 'Most up-votes',
  down: 'Most down-votes',
  comments: 'Most comments',
};
const SORT_ICONS: Record<
  HomeSort,
  | 'time-outline'
  | 'hourglass-outline'
  | 'arrow-up-circle-outline'
  | 'arrow-down-circle-outline'
  | 'chatbubble-outline'
> = {
  new: 'time-outline',
  old: 'hourglass-outline',
  top: 'arrow-up-circle-outline',
  down: 'arrow-down-circle-outline',
  comments: 'chatbubble-outline',
};

/**
 * D270: a square filter button that opens the sort menu. Gold when a sort other than
 * newest first is picked, so you can tell the list is reordered.
 */
export function SortButton({
  value,
  onChange,
}: {
  value: HomeSort;
  onChange: (s: HomeSort) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Sort posts, now ${SORT_LABELS[value]}`}
      onPress={() =>
        showMenu(
          'Sort posts',
          (Object.keys(SORT_LABELS) as HomeSort[]).map((s) => ({
            label: SORT_LABELS[s],
            icon: s === value ? 'checkmark' : SORT_ICONS[s],
            onPress: () => onChange(s),
          })),
        )
      }
      hitSlop={6}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: value === 'new' ? DARK.raised : DARK.accent,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name="filter" size={18} color={value === 'new' ? DARK.accent : DARK.onAccent} />
    </Pressable>
  );
}

type IconName = ComponentProps<typeof Ionicons>['name'];
const TYPE_CHOICES: { key: PostTypeFilter; label: string; icon: IconName }[] = [
  { key: 'all', label: 'All posts', icon: 'albums-outline' },
  { key: 'text', label: 'Text', icon: 'chatbox-outline' },
  { key: 'media', label: 'Photos', icon: 'image-outline' },
  { key: 'voice', label: 'Voice', icon: 'mic-outline' },
  { key: 'video', label: 'Video', icon: 'videocam-outline' },
];

/**
 * D285: the post-type filter as one square button (topic pages), instead of the row of
 * tabs. Shows the chosen type's icon, gold when it isn't "All posts".
 */
export function TypeButton({
  value,
  onChange,
}: {
  value: PostTypeFilter;
  onChange: (t: PostTypeFilter) => void;
}) {
  const current = TYPE_CHOICES.find((t) => t.key === value) ?? TYPE_CHOICES[0]!;
  const on = value !== 'all';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Show post type, now ${current.label}`}
      onPress={() =>
        showMenu(
          'Show',
          TYPE_CHOICES.map((t) => ({
            label: t.label,
            icon: t.key === value ? 'checkmark' : t.icon,
            onPress: () => onChange(t.key),
          })),
        )
      }
      hitSlop={6}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: on ? DARK.accent : DARK.raised,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons
        name={on ? (current.icon.replace('-outline', '') as IconName) : 'albums-outline'}
        size={18}
        color={on ? DARK.onAccent : DARK.accent}
      />
    </Pressable>
  );
}
