import { Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { DARK, type HomeSort } from '@jax/shared';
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
