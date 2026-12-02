import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  DARK,
  discussionAdSlots,
  type AdCard as Ad,
  type AdContext,
  type PostView,
} from '@jax/shared';
import { AdCard } from '@/ads/AdCard';
import { adSeen, fetchAds } from '@/ads/api';
import { adsFromPool, loadPool } from '@/ads/pool';
import { ApiRequestError } from '@/api/client';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/text';
import { Button, EmptyState, ErrorState, type IconName } from '@/ui';
import { offersReviewSignIn, ReviewSignIn } from '@/location/ReviewSignIn';
import { takeFeedsDirty, type PostPage } from './api';
import { stopMediaNotIn } from './media-focus';
import { PostCard, PostSkeleton } from './PostCard';

type Row = { kind: 'post'; post: PostView } | { kind: 'ad'; ad: Ad; after: number };

/** D206: an ad counts as seen when half of it has been on screen for a second. */
const AD_VIEWABILITY = { itemVisiblePercentThreshold: 50, minimumViewTime: 1000 };

/**
 * A paginated list of posts (P3.5, P3.11): one page (30, D112), then a "Load more posts"
 * button for the next; pull down to refresh. Shared by the area feed, place rooms and topics.
 * D206: with `adContext`, ads sit between posts (the server picks them). D240: under the 2nd
 * post, then every 3 posts, and one at the end of a finished list (`discussionAdSlots`).
 */
export function PostList({
  load,
  onOpen,
  header,
  emptyTitle,
  emptyBody,
  emptyIcon = 'chatbubbles-outline',
  emptyAction,
  reloadKey,
  fab,
  onScrollY,
  adContext,
}: {
  load: (cursor?: string) => Promise<PostPage>;
  onOpen: (post: PostView) => void;
  header?: ReactElement | null;
  emptyTitle: string;
  emptyBody?: string;
  emptyIcon?: IconName;
  emptyAction?: { label: string; onPress: () => void };
  /** Change to force a reload (e.g. sort changed). */
  reloadKey?: string;
  /**
   * D80: the floating + button. Shown only once there are posts; an empty feed offers its
   * own "Start a post" button instead, so there's one way to post, not two.
   */
  fab?: ReactElement;
  /** D201: the list's scroll position, for a sticky title. */
  onScrollY?: (y: number) => void;
  /** D206: which screen this is, for its ads (none when left out). */
  adContext?: AdContext;
}) {
  const [posts, setPosts] = useState<PostView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'refreshing' | 'more' | 'idle'>('loading');
  const [error, setError] = useState<string>();
  /** D268: outside Duval while store review mode is on: offer the review sign-in. */
  const [reviewSignIn, setReviewSignIn] = useState(false);
  const req = useRef(0);
  /** D206: post count → the ad that follows that post. */
  const [ads, setAds] = useState<Record<number, Ad>>({});
  /** D240: the ads already placed, by position (for variety: the server's or the pool's). */
  const placed = useRef<Record<number, Ad>>({});
  /** D278: placements already counted as seen (scrolling back to one doesn't count again). */
  const counted = useRef(new Set<string>());
  /** D265: a business's remaining ads at the end of its own place page (all of them are shown). */
  const [tail, setTail] = useState<Ad[]>([]);
  const adContextKey = adContext ? JSON.stringify(adContext) : null;

  /**
   * Fills the ad slots between posts `from` and `to` (a new page, or the first one);
   * `complete` when no more posts will load (only then does the end-of-list ad go in).
   */
  const placeAds = useCallback(
    async (from: number, to: number, forRequest: number, complete: boolean) => {
      if (!adContextKey) return;
      const context = JSON.parse(adContextKey) as AdContext;
      const slots = discussionAdSlots({ from, to, complete });
      // D265: once a place's list is complete, ask for the business's ads that had no slot.
      const wantTail = complete && context.kind === 'place';
      if (!slots.length && !wantTail) return;
      if (from === 0) placed.current = {};
      const inList = Object.entries(placed.current)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, ad]) => ad);
      try {
        // D278: the feed and topics rotate the phone's pool; place pages ask the server each time.
        let got: Ad[];
        let showcase = false;
        if (context.kind === 'place') {
          ({ ads: got, showcase } = await fetchAds(
            context,
            Math.min(slots.length, 10),
            inList.map((a) => a.id),
            wantTail ? 5 : 0,
          ));
        } else {
          got = await adsFromPool(context, slots.length, inList);
        }
        if (forRequest !== req.current || !got.length) return;
        if (showcase && got.length > slots.length) setTail(got.slice(slots.length));
        slots.forEach((after, i) => {
          if (got[i]) placed.current[after] = got[i];
        });
        setAds((prev) => {
          const next = { ...prev };
          slots.forEach((after, i) => {
            if (got[i]) next[after] = got[i];
          });
          return next;
        });
      } catch {
        // No ads this time; the posts are what matter.
      }
    },
    [adContextKey],
  );

  const fetchPage = useCallback(
    async (mode: 'loading' | 'refreshing' | 'more', after?: string) => {
      const id = ++req.current;
      setState(mode);
      setError(undefined);
      setReviewSignIn(false);
      // D278: the feed's and topics' ad pool loads alongside the first page (new on pull to refresh).
      if (!after && adContextKey) {
        const c = JSON.parse(adContextKey) as AdContext;
        if (c.kind !== 'place') void loadPool(c, mode === 'refreshing').catch(() => undefined);
      }
      try {
        const page = await load(after);
        if (id !== req.current) return;
        let from = 0;
        let to = page.posts.length;
        setPosts((prev) => {
          if (!after) return page.posts;
          const added = page.posts.filter((p) => !prev.some((q) => q.id === p.id));
          from = prev.length;
          to = prev.length + added.length;
          return [...prev, ...added];
        });
        if (!after) {
          setAds({});
          setTail([]);
          placed.current = {};
          counted.current = new Set();
        }
        setCursor(page.nextCursor);
        void placeAds(from, to, id, page.nextCursor === null);
      } catch (e) {
        if (id !== req.current) return;
        // D77: a failed reload clears the old list, so posts from somewhere else never
        // look current. Loading more keeps what's already there.
        if (!after) {
          setPosts([]);
          setCursor(null);
        }
        setError(e instanceof ApiRequestError ? e.message : 'Couldn’t get your location.');
        setReviewSignIn(offersReviewSignIn(e));
      } finally {
        if (id === req.current) setState('idle');
      }
    },
    [load, placeAds, adContextKey],
  );

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    posts.forEach((post, i) => {
      out.push({ kind: 'post', post });
      const ad = ads[i + 1];
      if (ad) out.push({ kind: 'ad', ad, after: i + 1 });
    });
    // D265: the rest of a business's ads, one after another below its posts.
    tail.forEach((ad, i) => out.push({ kind: 'ad', ad, after: -(i + 1) }));
    return out;
  }, [posts, ads, tail]);

  // FlatList needs the same callback for its whole life.
  const viewabilityPairs = useRef([
    {
      viewabilityConfig: AD_VIEWABILITY,
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: { item: Row }[] }) => {
        for (const v of viewableItems) {
          if (v.item.kind !== 'ad') continue;
          const key = `${v.item.after}:${v.item.ad.id}`;
          if (counted.current.has(key)) continue;
          counted.current.add(key);
          adSeen(v.item.ad.id);
        }
      },
    },
    {
      // D203: a clip or video stops and resets as soon as its post has scrolled out of view.
      viewabilityConfig: { itemVisiblePercentThreshold: 1 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: { item: Row }[] }) =>
        stopMediaNotIn(
          new Set(viewableItems.flatMap((v) => (v.item.kind === 'post' ? [v.item.post.id] : []))),
        ),
    },
  ]).current;

  useEffect(() => {
    void fetchPage('loading');
  }, [fetchPage, reloadKey]);

  // Coming back after posting: refresh so the new post shows at the top.
  useFocusEffect(
    useCallback(() => {
      if (takeFeedsDirty()) void fetchPage('refreshing');
    }, [fetchPage]),
  );

  const empty = (
    <EmptyState
      icon={emptyIcon}
      title={emptyTitle}
      body={emptyBody}
      action={
        emptyAction
          ? { label: emptyAction.label, onPress: emptyAction.onPress, icon: 'add' }
          : undefined
      }
    />
  );

  return (
    <>
      <FlatList
        // D70: dark grey behind the white post cards, a step lighter than the black header.
        style={{ backgroundColor: DARK.page }}
        contentContainerStyle={{ paddingTop: 4, paddingBottom: 110, flexGrow: 1 }}
        data={rows}
        viewabilityConfigCallbackPairs={viewabilityPairs}
        onScroll={onScrollY ? (e) => onScrollY(e.nativeEvent.contentOffset.y) : undefined}
        scrollEventThrottle={32}
        keyExtractor={(r) => (r.kind === 'post' ? r.post.id : `ad:${r.after}:${r.ad.id}`)}
        renderItem={({ item }) =>
          item.kind === 'ad' ? (
            <AdCard ad={item.ad} />
          ) : (
            <PostCard post={item.post} onOpen={() => onOpen(item.post)} onError={setError} />
          )
        }
        ListHeaderComponent={
          <>
            {header}
            {posts.length === 0 && tail.length > 0 && state === 'idle' && !error ? empty : null}
            {error ? (
              <ErrorState message={error} onRetry={() => void fetchPage('loading')} />
            ) : null}
            {error && reviewSignIn ? <ReviewSignIn /> : null}
          </>
        }
        ListEmptyComponent={
          state === 'idle' && !error ? (
            empty
          ) : state === 'loading' ? (
            // D78: placeholders shaped like posts instead of a spinner.
            <View>
              <PostSkeleton />
              <PostSkeleton />
              <PostSkeleton />
            </View>
          ) : undefined
        }
        ListFooterComponent={
          state === 'more' ? (
            <ActivityIndicator style={{ margin: 16 }} color={DARK.accent} />
          ) : cursor && state === 'idle' ? (
            // D112: more only when asked for, so the list stays a sensible length.
            <Button
              variant="secondary"
              title="Load more posts"
              icon="chevron-down"
              onPress={() => void fetchPage('more', cursor)}
              style={{ marginHorizontal: 16, marginVertical: 12 }}
            />
          ) : posts.length > 2 && !cursor && state === 'idle' ? (
            // D78: the end of the list says so, instead of just stopping.
            <View
              style={{ alignItems: 'center', paddingVertical: 20, gap: 4 }}
              accessibilityRole="text"
            >
              <Ionicons name="checkmark-circle-outline" size={22} color={DARK.textMuted} />
              <Text style={{ color: DARK.textMuted, fontWeight: '600' }}>You’re all caught up</Text>
            </View>
          ) : undefined
        }

        refreshControl={
          <RefreshControl
            refreshing={state === 'refreshing'}
            onRefresh={() => void fetchPage('refreshing')}
            tintColor={DARK.accent}
            colors={[DARK.onAccent]}
            progressBackgroundColor={DARK.accent}
          />
        }
      />
      {posts.length > 0 ? fab : null}
    </>
  );
}
