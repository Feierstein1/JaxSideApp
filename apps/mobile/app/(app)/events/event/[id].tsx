import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  DARK,
  fitLines,
  dateLabel,
  EVENT_CATEGORIES,
  EVENT_SETTINGS,
  type EventDetail,
  type ReportTarget,
} from '@jax/shared';
import { ApiRequestError } from '@/api/client';
import { useGuest } from '@/auth/guest';
import { DecoBox } from '@/deco';
import { showAlert } from '@/dialog';
import { photoUri } from '@/discussion/photos';
import { PhotoViewer } from '@/discussion/PhotoViewer';
import { eventLinkTapped, fetchEvent, setEventFollow } from '@/events/api';
import { HostedAt, HostLine, Tag, timeRange } from '@/events/EventCard';
import { EventChatEntry } from '@/events/EventChatEntry';
import { openOutsideLink } from '@/links';
import { haptic } from '@/motion';
import { ReportSheet } from '@/report/ReportSheet';
import { Text } from '@/text';
import { RADIUS, SPACE, TYPE } from '@/tokens';
import { Button, ErrorState } from '@/ui';

/**
 * D230: an event's page: pictures, what and when, where, who puts it on, the description,
 * every date still to come, Follow (reminders in the bell), Report, and, while it's on and
 * you're there, its chat. D236: the host's link (tickets, info) and "Confirmed by [place]".
 * D265: one picture per event, shown whole on top (a flyer or a photo, scaled to fit); tap it to
 * see it full screen.
 */
export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [e, setE] = useState<EventDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ReportTarget>();
  /** D265: the picture in its full-screen window. */
  const [viewing, setViewing] = useState(false);
  const { isGuest, promptAccount } = useGuest();
  const { width, height: screenH } = useWindowDimensions();

  const load = useCallback(async () => {
    setError(null);
    try {
      setE(await fetchEvent(id));
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.status === 404
          ? 'This event isn’t on the calendar any more.'
          : err instanceof ApiRequestError
            ? err.message
            : 'Couldn’t load this event.',
      );
    }
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function toggleFollow() {
    if (!e) return;
    if (isGuest) return promptAccount('follow events');
    const next = !e.following;
    setBusy(true);
    setE({ ...e, following: next });
    try {
      const r = await setEventFollow(e.id, next);
      setE((cur) =>
        cur ? { ...cur, following: r.following, followerCount: r.followerCount } : cur,
      );
      haptic.select();
    } catch (err) {
      setE(e);
      showAlert('Couldn’t update', err instanceof ApiRequestError ? err.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!e) {
    return (
      <View style={{ flex: 1, backgroundColor: DARK.page, justifyContent: 'center' }}>
        <ActivityIndicator color={DARK.accent} />
      </View>
    );
  }
  const imgW = width - 24;
  // D265: one picture per event (an older event may have more: the first). Shown whole, as big
  // as fits the screen width and about two thirds of its height, centered, never cropped.
  const top = e.images[0] ?? null;
  const topRatio = top ? top.width / top.height : 1;
  const topW = Math.min(imgW, screenH * 0.65 * topRatio);
  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: DARK.page }}
        contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: SPACE.md }}
      >
        {/* D265: the event's one picture, whole. Tap to see it big. */}
        {top ? (
          <Pressable
            accessibilityRole="imagebutton"
            accessibilityLabel="Picture, tap to see it full screen"
            onPress={() => setViewing(true)}
            style={{ alignSelf: 'center' }}
          >
            <Image
              source={{ uri: photoUri(top.url) }}
              style={{
                width: topW,
                aspectRatio: topRatio,
                borderRadius: RADIUS.lg,
                backgroundColor: DARK.raised,
              }}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
          </Pressable>
        ) : null}

        <View style={{ gap: 6 }}>
          <Text style={[TYPE.caption, { color: DARK.accent, fontWeight: '700' }]}>
            {EVENT_CATEGORIES[e.category]}
          </Text>
          <Text
            accessibilityRole="header"
            style={[TYPE.title, { textDecorationLine: e.cancelled ? 'line-through' : 'none' }]}
          >
            {e.title}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {e.cancelled ? <Tag text="Cancelled" tone="alert" /> : null}
            {e.happeningNow ? <Tag text="Happening now" tone="accent" /> : null}
            <Tag text={e.free ? 'Free' : (e.priceText ?? 'Paid')} />
            <Tag text={EVENT_SETTINGS[e.setting]} />
            {e.adultsOnly ? <Tag text="21+" /> : null}
            {e.familyFriendly ? <Tag text="Family-friendly" /> : null}
          </View>
        </View>

        {e.cancelled ? null : (
          <View style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
            <Button
              title={e.following ? 'Following' : 'Follow'}
              icon={e.following ? 'checkmark' : 'add'}
              variant={e.following ? 'secondary' : 'primary'}
              busy={busy}
              onPress={() => void toggleFollow()}
              style={{ flex: 1, marginTop: 0 }}
            />
            {e.followerCount !== null ? (
              <Text style={[TYPE.caption, { color: DARK.textMuted }]}>
                {e.followerCount} following
              </Text>
            ) : null}
          </View>
        )}

        {e.link && !e.cancelled ? (
          <Button
            variant="secondary"
            icon="open-outline"
            title={e.link.label}
            onPress={() => openOutsideLink(e.link!.url, () => void eventLinkTapped(e.id))}
            style={{ marginTop: 0 }}
          />
        ) : null}

        {e.hostedAt ? (
          <HostedAt
            place={e.hostedAt}
            onPress={() => router.push(`/places/${e.hostedAt!.placeId}`)}
          />
        ) : null}

        <EventChatEntry event={e} />

        <DecoBox shape="chamfer" fill={DARK.card} style={{ padding: SPACE.md, gap: SPACE.sm }}>
          <Row icon="time-outline" text={`${dateLabel(e.date)} · ${timeRange(e)}`} />
          {e.venue || e.address ? (
            <Row
              icon="location-outline"
              text={[e.venue, e.address && e.address !== e.venue ? e.address : null]
                .filter(Boolean)
                .join('\n')}
            />
          ) : null}
          {e.listedBy ? (
            <Row
              icon="information-circle-outline"
              text={`Listed by JaxSide · Source: ${e.listedBy.source}`}
            />
          ) : null}
          {e.listedBy?.url ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Open ${e.listedBy.source}'s listing`}
              onPress={() => openOutsideLink(e.listedBy!.url!, () => undefined)}
            >
              <Text style={[TYPE.callout, { color: DARK.accent, marginLeft: 26 }]}>
                See the original listing
              </Text>
            </Pressable>
          ) : null}
          {e.venueConfirmedBy && !e.hostedAt ? (
            <Row icon="checkmark-circle-outline" text={`Confirmed by ${e.venueConfirmedBy}`} />
          ) : null}
          {e.neighborhood ? (
            <Row
              icon="navigate-outline"
              text={`${e.neighborhood}${e.zip ? ` · ${e.zip}` : ''} · ${e.distanceMiles} mi away`}
            />
          ) : null}
          {e.host.kind === 'business' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${e.host.name ?? 'the business'}`}
              onPress={() => e.host.placeId && router.push(`/places/${e.host.placeId}`)}
            >
              <HostLine e={e} />
            </Pressable>
          ) : e.host.kind === 'organizer' ? (
            <HostLine e={e} />
          ) : null}
        </DecoBox>

        {/* D262 (hub): at most 5 lines; older text past that is folded onto the fifth. */}
        <Text style={TYPE.body}>{fitLines(e.description)}</Text>

        {e.sessions.length > 1 ? (
          <View style={{ gap: SPACE.xs }}>
            <Text accessibilityRole="header" style={[TYPE.label, { color: DARK.textMuted }]}>
              All dates
            </Text>
            {e.sessions.map((s) => (
              <Text key={s.id} style={TYPE.callout}>
                {dateLabel(s.date)} · {timeRange(s)}
              </Text>
            ))}
          </View>
        ) : null}

        {e.listedBy && !isGuest ? (
          <Button
            variant="link"
            icon="person-circle-outline"
            title="Is this your event?"
            onPress={() =>
              router.push({
                pathname: '/events/request',
                params: { eventId: e.id, title: e.title },
              })
            }
          />
        ) : null}
        {isGuest ? null : (
          <Button
            variant="link"
            icon="flag-outline"
            title="Report this event"
            onPress={() => setReport({ type: 'event', id: e.id })}
          />
        )}
      </ScrollView>
      <ReportSheet target={report} onClose={() => setReport(undefined)} />
      <PhotoViewer
        photos={top ? [top] : []}
        start={viewing ? 0 : null}
        onClose={() => setViewing(false)}
      />
    </>
  );
}

function Row({
  icon,
  text,
}: {
  icon:
    | 'time-outline'
    | 'location-outline'
    | 'navigate-outline'
    | 'checkmark-circle-outline'
    | 'information-circle-outline';
  text: string;
}) {
  return (
    <View style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={18} color={DARK.accent} style={{ marginTop: 2 }} />
      <Text style={[TYPE.callout, { flex: 1 }]}>{text}</Text>
    </View>
  );
}
