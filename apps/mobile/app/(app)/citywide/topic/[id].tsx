import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import {
  DARK,
  TOPIC_CATEGORIES,
  type HomeSort,
  type PostTypeFilter,
  type ReportTarget,
  type TopicView,
} from '@jax/shared';
import { ApiRequestError } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useGuest } from '@/auth/guest';
import { showAlert } from '@/dialog';
import { PostList } from '@/discussion/PostList';
import { PostTypeTabs } from '@/discussion/PostTypeTabs';
import { SortButton } from '@/discussion/SortButton';
import { AdminTag } from '@/profile/AdminTag';
import { ReportSheet } from '@/report/ReportSheet';
import {
  deleteTopic,
  fetchTopicPosts,
  setFollow,
  setShowCreator,
  topicActivity,
} from '@/topics/api';
import { Text } from '@/text';
import { SPACE, TYPE } from '@/tokens';
import { Banner, Button, FloatingButton, IconButton, SearchField, openMenu } from '@/ui';

/**
 * D125 / D133: one topic (city, or near me): its title and description, Follow and a menu
 * to report it (D134: for its creator, show/hide their name or delete it), then its posts (Latest / Top), and + to post in it. Closed: read-only.
 */
export default function TopicScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useAuth();
  const { isGuest, promptAccount } = useGuest();
  // D284: Home's sorts, type tabs and search, for this topic's posts only.
  const [sort, setSort] = useState<HomeSort>('new');
  const [type, setType] = useState<PostTypeFilter>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim().length >= 2 ? typed.trim() : ''), 400);
    return () => clearTimeout(t);
  }, [typed]);
  const [topic, setTopic] = useState<TopicView | null>(null);
  const [reporting, setReporting] = useState<ReportTarget>();
  const [followBusy, setFollowBusy] = useState(false);

  // D134: the creator's only change: show or hide their username.
  async function toggleShowCreator() {
    if (!topic) return;
    try {
      setTopic(await setShowCreator(topic.id, !topic.showCreator));
    } catch (e) {
      showAlert('Couldn’t update', e instanceof ApiRequestError ? e.message : 'Try again.');
    }
  }

  // D134: deleting hides it for everyone right away; it can't be undone.
  function confirmDelete() {
    if (!topic) return;
    showAlert(
      'Delete this topic?',
      'It disappears for everyone right away, along with the posts in it. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () =>
            void deleteTopic(topic.id).then(
              () => router.back(),
              (e) =>
                showAlert(
                  'Couldn’t delete',
                  e instanceof ApiRequestError ? e.message : 'Try again.',
                ),
            ),
        },
      ],
    );
  }

  async function toggleFollow() {
    if (!topic) return;
    if (isGuest) return promptAccount('follow topics');
    setFollowBusy(true);
    try {
      const r = await setFollow(topic.id, !topic.following);
      setTopic({ ...topic, ...r });
    } catch (e) {
      showAlert('Couldn’t update', e instanceof ApiRequestError ? e.message : 'Try again.');
    } finally {
      setFollowBusy(false);
    }
  }

  const load = useCallback(
    async (cursor?: string) => {
      const page = await fetchTopicPosts(id, sort, cursor, type, q || undefined);
      if (!cursor) setTopic(page.topic);
      return page;
    },
    [id, sort, type, q],
  );
  const verified = state.status === 'signedIn' && state.user.emailVerified;
  const open = topic?.status === 'open';

  function compose() {
    if (isGuest) return promptAccount('post in topics');
    if (!verified) {
      showAlert('Confirm your email first', 'Enter the 6-digit code from your email in Account.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Go to Account', onPress: () => router.push('/account') },
      ]);
      return;
    }
    router.push({
      pathname: '/citywide/compose',
      params: { topicId: id, topicTitle: topic?.title ?? '' },
    });
  }

  const menu = () => {
    if (!topic) return;
    openMenu(
      'Topic',
      topic.isMine
        ? [
            {
              label: topic.showCreator
                ? 'Hide my name as the creator'
                : 'Show my name as the creator',
              icon: topic.showCreator ? 'eye-off-outline' : 'person-outline',
              onPress: () => void toggleShowCreator(),
            },
            {
              label: 'Delete this topic',
              icon: 'trash-outline',
              destructive: true,
              onPress: confirmDelete,
            },
          ]
        : [
            {
              label: 'Report this topic',
              icon: 'flag-outline',
              destructive: true,
              onPress: () => setReporting({ type: 'topic', id: topic.id }),
            },
          ],
    );
  };

  /*
   * D285: a compact header: category, ADMIN tag and menu on one line; the title; activity
   * with a small Follow button; then one filter row (search, post type, sort).
   */
  const header = (
    <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons
          name={topic?.scope === 'local' ? 'navigate' : 'globe-outline'}
          size={13}
          color={DARK.accent}
        />
        <Text
          numberOfLines={1}
          style={[
            TYPE.caption,
            { flexShrink: 1, color: DARK.accent, fontWeight: '800', letterSpacing: 0.6 },
          ]}
        >
          {topic
            ? `${topic.scope === 'local' ? 'NEAR YOU' : 'CITY'} · ${TOPIC_CATEGORIES[topic.category].toUpperCase()}`
            : 'TOPIC'}
        </Text>
        {/* D283: a topic started by staff shows the ADMIN tag instead of a name. */}
        {topic?.admin ? (
          <View style={{ marginTop: -2 }}>
            <AdminTag small />
          </View>
        ) : null}
        <View style={{ flex: 1 }} />
        {topic ? (
          <IconButton icon="ellipsis-horizontal" label="More options" size={30} onPress={menu} />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
        <Text
          accessibilityRole="header"
          style={{ flex: 1, fontSize: 21, lineHeight: 26, fontWeight: '800', letterSpacing: -0.3 }}
        >
          {topic?.title ?? ' '}
        </Text>
        {topic?.isMine ? (
          <Ionicons
            name="star"
            size={16}
            color={DARK.accent}
            accessibilityLabel="You started this"
            style={{ marginTop: 5 }}
          />
        ) : null}
      </View>
      {/* D280: the creator's own post under the title, like a Reddit post. */}
      {topic?.description ? (
        <View
          style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: DARK.card,
            borderLeftWidth: 3,
            borderLeftColor: DARK.accent,
          }}
        >
          <Text style={TYPE.body}>{topic.description}</Text>
        </View>
      ) : null}
      {topic ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
          <Text numberOfLines={1} style={[TYPE.caption, { flex: 1, color: DARK.textMuted }]}>
            {!topic.admin && topic.creator ? `by @${topic.creator} · ` : ''}
            {topicActivity(topic)}
            {topic.closesAt && open
              ? ` · ends ${new Date(topic.closesAt).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}`
              : ''}
          </Text>
          <Button
            size="sm"
            variant={topic.following ? 'secondary' : 'primary'}
            icon={topic.following ? 'checkmark' : 'add'}
            title={`${topic.following ? 'Following' : 'Follow'} · ${topic.followerCount}`}
            onPress={() => void toggleFollow()}
            busy={followBusy}
            style={{ marginTop: 0 }}
          />
        </View>
      ) : null}
      {topic && !open ? (
        <Banner icon="lock-closed-outline" style={{ marginBottom: 0 }}>
          This topic is closed. You can still read it.
        </Banner>
      ) : null}
      {/* D284 / D285: search and sort in one row, then the type tabs as on Home and place
          pages (the list keeps its header while reloading, so typing keeps focus). */}
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <SearchField
            label="Search this topic"
            placeholder="Search posts or @username"
            value={typed}
            onChangeText={setTyped}
            maxLength={50}
            compact
          />
          <SortButton value={sort} onChange={setSort} />
        </View>
        <PostTypeTabs value={type} onChange={setType} />
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: DARK.page }}>
      <PostList
        load={load}
        reloadKey={`${id}:${sort}:${type}:${q}`}
        adContext={q ? undefined : { kind: 'topic', id }} // D206; none in search results
        onOpen={(p) => router.push(`/citywide/post/${p.id}`)}
        header={header}
        emptyIcon={q ? 'search-outline' : type === 'voice' ? 'mic-outline' : 'chatbubbles-outline'}
        emptyTitle={
          q
            ? `No posts in this topic match “${q}”`
            : type !== 'all'
              ? `No ${type} posts in this topic yet`
              : 'No posts in this topic yet'
        }
        emptyBody={
          q
            ? 'Try different words, or a @username.'
            : open
              ? topic?.scope === 'local'
                ? 'Start the conversation. People within half a mile can join.'
                : 'Start the conversation. Everyone in Jacksonville can join.'
              : 'Nothing was posted.'
        }
        emptyAction={
          open && !q && type === 'all'
            ? { label: 'Write the first post', onPress: compose }
            : undefined
        }
        fab={
          open ? (
            <FloatingButton title="Add Post" label="Post in this topic" onPress={compose} />
          ) : undefined
        }
      />
      <ReportSheet target={reporting} onClose={() => setReporting(undefined)} />
    </View>
  );
}
