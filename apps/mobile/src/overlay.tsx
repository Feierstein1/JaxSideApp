import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { log } from './diag';

/**
 * D293: full-screen layers (pop-ups, sheets, guides, the photo viewer, the email and
 * maintenance gates) drawn inside the app instead of through React Native's `Modal`.
 *
 * Why: on iPhone every `Modal` is a separate native screen. Opening one while another is
 * opening or closing (a guide over the compose screen, a pop-up closing as a picker opens)
 * makes iOS drop the request and leave an invisible layer that swallows every tap: the app
 * looks frozen. A layer drawn in the app's own view tree can't get stuck that way.
 *
 * `<Overlay visible>…</Overlay>` is used like `Modal`; one `<OverlayHost />` at the app root
 * draws whatever is visible, on top of the whole app. Android's Back button closes the top one.
 */

type Entry = { id: number; layer: number; node: ReactNode; close: () => void };

let entries: Entry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function put(entry: Entry) {
  const i = entries.findIndex((e) => e.id === entry.id);
  const next = i === -1 ? [...entries, entry] : entries.map((e, k) => (k === i ? entry : e));
  // Higher layers sit on top; same layer keeps the order they opened in.
  entries = next
    .map((e, k) => ({ e, k }))
    .sort((a, b) => a.e.layer - b.e.layer || a.k - b.k)
    .map((x) => x.e);
  if (i === -1) log('overlay', `open #${entry.id} (layer ${entry.layer})`);
  emit();
}

function drop(id: number) {
  if (!entries.some((e) => e.id === id)) return;
  entries = entries.filter((e) => e.id !== id);
  log('overlay', `close #${id}`);
  emit();
}

export function Overlay({
  visible,
  onRequestClose,
  layer = 0,
  children,
}: {
  visible: boolean;
  /** Android Back button. Gates that can't be closed pass a function that does nothing. */
  onRequestClose?: () => void;
  /** Gates that must stay in front of everything use a higher layer. */
  layer?: number;
  children?: ReactNode;
}) {
  const id = useRef(nextId++).current;
  const close = useRef(onRequestClose);
  close.current = onRequestClose;
  // Runs after every render so the layer always shows the owner's latest content.
  useEffect(() => {
    if (visible) put({ id, layer, node: children, close: () => close.current?.() });
    else drop(id);
  });
  useEffect(() => () => drop(id), [id]);
  return null;
}

/** Mount once at the app root, inside every provider and after the navigator. */
export function OverlayHost() {
  const list = useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  );
  const top = list.length ? list[list.length - 1] : undefined;
  useEffect(() => {
    if (!top) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      top.close();
      return true;
    });
    return () => sub.remove();
  }, [top]);
  if (!list.length) return null;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {list.map((e, i) => (
        <View
          key={e.id}
          style={StyleSheet.absoluteFill}
          // VoiceOver reads only the top layer, like a modal.
          accessibilityViewIsModal={i === list.length - 1}
        >
          {e.node}
        </View>
      ))}
    </View>
  );
}
