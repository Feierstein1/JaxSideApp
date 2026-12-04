'use client';

import { useState, type CSSProperties } from 'react';
import {
  blankSession,
  COLORS,
  EVENT_CATEGORIES,
  EVENT_CHAT_RADIUS,
  EVENT_FLYERS_MAX,
  EVENT_IMAGES_MAX,
  EVENT_SETTINGS,
  localDate,
  repeatWeekly,
  type EventCategory,
  type EventHostKind,
  type EventSetting,
  type SessionInput,
} from '@jax/shared';
import { adminFetch, csrfToken, ui } from './admin-ui';

/*
 * D230: the admin portal's event forms. The owner seeds the calendar with these before launch
 * (an admin's events are approved at once) and reviews everyone else's.
 */

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    try {
      setDone((await fn()) ?? 'Done.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, done, run };
}

function Feedback({ error, done }: { error?: string; done?: string }) {
  return (
    <>
      {error ? (
        <p role="alert" style={ui.error}>
          {error}
        </p>
      ) : null}
      {done ? <p role="status">{done}</p> : null}
    </>
  );
}

const textarea: CSSProperties = { ...ui.input, minHeight: 110, fontFamily: 'inherit' };
const row: CSSProperties = { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' };
const check: CSSProperties = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  margin: '4px 0 12px',
};

export interface EventFormValues {
  hostKind: EventHostKind;
  title: string;
  description: string;
  category: EventCategory;
  setting: EventSetting;
  free: boolean;
  priceText: string | null;
  adultsOnly: boolean;
  familyFriendly: boolean;
  place: { id: string; name: string; address: string | null } | null;
  /** D236: a business event's own place (kept as it is; the website sets it). */
  hostPlace?: { id: string; name: string } | null;
  /** D236: the host's link button (paid plans); an admin can fix or clear it. */
  linkUrl?: string | null;
  linkLabel?: string | null;
  venueName: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  chatRadiusMeters: number;
  sessions: SessionInput[];
}

const EMPTY: EventFormValues = {
  hostKind: 'community',
  title: '',
  description: '',
  category: 'community',
  setting: 'outdoor',
  free: true,
  priceText: null,
  adultsOnly: false,
  familyFriendly: false,
  place: null,
  venueName: null,
  address: null,
  latitude: null,
  longitude: null,
  chatRadiusMeters: EVENT_CHAT_RADIUS.default,
  sessions: [blankSession(localDate(new Date()))],
};

/** Add an event (no `id`) or change one. */
export function EventForm({ id, initial }: { id?: string; initial?: EventFormValues }) {
  const [v, setV] = useState<EventFormValues>(initial ?? EMPTY);
  const set = <K extends keyof EventFormValues>(k: K, value: EventFormValues[K]) =>
    setV((old) => ({ ...old, [k]: value }));
  const [pin, setPin] = useState(
    v.latitude !== null && v.longitude !== null && !v.place ? `${v.latitude}, ${v.longitude}` : '',
  );
  const [placeQuery, setPlaceQuery] = useState('');
  const [places, setPlaces] = useState<{ id: string; name: string; address: string | null }[]>([]);
  const [repeatUntil, setRepeatUntil] = useState('');
  const geo = useSubmit();
  const save = useSubmit();

  const findPlaces = () =>
    geo.run(async () => {
      const r = await adminFetch<{ places: typeof places }>(
        `/api/v1/admin/events/places?q=${encodeURIComponent(placeQuery)}`,
      );
      setPlaces(r.places);
      return r.places.length ? `${r.places.length} found. Pick one.` : 'No places match.';
    });
  const findAddress = () =>
    geo.run(async () => {
      const r = await adminFetch<{
        match: { latitude: number; longitude: number; matchedAddress: string } | null;
      }>('/api/v1/admin/events/geocode', { method: 'POST', body: { address: v.address ?? '' } });
      if (!r.match) throw new Error('Address not found. Check it, or paste a pin from a map.');
      setPin(`${r.match.latitude.toFixed(6)}, ${r.match.longitude.toFixed(6)}`);
      return `Found: ${r.match.matchedAddress}. Check the pin on a map if unsure.`;
    });

  const setSession = (i: number, patch: Partial<SessionInput>) =>
    set(
      'sessions',
      v.sessions.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    );
  const repeat = () => {
    const first = v.sessions[0];
    if (!first || !repeatUntil) return;
    set('sessions', repeatWeekly(first, repeatUntil));
  };

  const submit = () =>
    save.run(async () => {
      let latitude: number | undefined;
      let longitude: number | undefined;
      if (!v.place) {
        const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(pin);
        if (!m) throw new Error('Pick a place, or set the pin as "latitude, longitude".');
        latitude = Number(m[1]);
        longitude = Number(m[2]);
      }
      const body = {
        hostKind: v.hostKind,
        title: v.title,
        description: v.description,
        category: v.category,
        setting: v.setting,
        free: v.free,
        ...(!v.free && v.priceText?.trim() ? { priceText: v.priceText.trim() } : {}),
        adultsOnly: v.adultsOnly,
        familyFriendly: v.familyFriendly,
        ...(v.place ? { placeId: v.place.id } : { latitude, longitude }),
        ...(v.hostKind === 'business' && v.hostPlace ? { hostPlaceId: v.hostPlace.id } : {}),
        linkUrl: v.linkUrl?.trim() || null,
        linkLabel: v.linkLabel?.trim() || null,
        ...(v.venueName?.trim() ? { venueName: v.venueName.trim() } : {}),
        ...(v.address?.trim() ? { address: v.address.trim() } : {}),
        chatRadiusMeters: v.chatRadiusMeters,
        sessions: v.sessions,
      };
      if (id) {
        await adminFetch(`/api/v1/admin/events/${id}`, { method: 'PATCH', body });
        return 'Saved.';
      }
      const r = await adminFetch<{ id: string }>('/api/v1/admin/events', { method: 'POST', body });
      window.location.href = `/admin/events/${r.id}?created=1`;
    });

  return (
    <div style={{ ...ui.card, maxWidth: 760 }}>
      <h2 style={{ marginTop: 0 }}>{id ? 'Edit event' : 'Add an event'}</h2>
      <label style={ui.label}>
        Title
        <input
          style={ui.input}
          value={v.title}
          maxLength={100}
          onChange={(e) => set('title', e.target.value)}
        />
      </label>
      <div style={row}>
        <label style={{ ...ui.label, flex: 1, minWidth: 180 }}>
          Category
          <select
            style={ui.input}
            value={v.category}
            onChange={(e) => set('category', e.target.value as EventCategory)}
          >
            {Object.entries(EVENT_CATEGORIES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label style={{ ...ui.label, flex: 1, minWidth: 180 }}>
          Who puts it on
          <select
            style={ui.input}
            value={v.hostKind}
            onChange={(e) => set('hostKind', e.target.value as EventHostKind)}
          >
            <option value="community">Community (festival, city, neighborhood)</option>
            <option value="business">A business, at its place</option>
            <option value="organizer">An event organizer</option>
          </select>
        </label>
        <label style={{ ...ui.label, flex: 1, minWidth: 160 }}>
          Setting
          <select
            style={ui.input}
            value={v.setting}
            onChange={(e) => set('setting', e.target.value as EventSetting)}
          >
            {Object.entries(EVENT_SETTINGS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label style={ui.label}>
        Description
        <textarea
          style={textarea}
          value={v.description}
          maxLength={2000}
          onChange={(e) => set('description', e.target.value)}
        />
      </label>
      <div style={row}>
        <label style={check}>
          <input type="checkbox" checked={v.free} onChange={(e) => set('free', e.target.checked)} />
          Free
        </label>
        {!v.free ? (
          <label style={{ ...ui.label, flex: 1, minWidth: 200 }}>
            Price (optional)
            <input
              style={ui.input}
              value={v.priceText ?? ''}
              maxLength={60}
              placeholder="$10, $15–25, Tickets at the door"
              onChange={(e) => set('priceText', e.target.value)}
            />
          </label>
        ) : null}
        <label style={check}>
          <input
            type="checkbox"
            checked={v.adultsOnly}
            onChange={(e) => set('adultsOnly', e.target.checked)}
          />
          21+
        </label>
        <label style={check}>
          <input
            type="checkbox"
            checked={v.familyFriendly}
            onChange={(e) => set('familyFriendly', e.target.checked)}
          />
          Family-friendly
        </label>
      </div>

      <h3>Where</h3>
      {v.place ? (
        <p>
          At <strong>{v.place.name}</strong>
          {v.place.address ? ` · ${v.place.address}` : ''}{' '}
          <button style={ui.buttonSecondary} onClick={() => set('place', null)}>
            Use an address instead
          </button>
        </p>
      ) : (
        <>
          <div style={row}>
            <label style={{ ...ui.label, flex: 1, minWidth: 240 }}>
              A place in the directory
              <input
                style={ui.input}
                value={placeQuery}
                placeholder="Place name"
                onChange={(e) => setPlaceQuery(e.target.value)}
              />
            </label>
            <button
              style={{ ...ui.buttonSecondary, marginBottom: 14 }}
              disabled={geo.busy || placeQuery.trim().length < 2}
              onClick={findPlaces}
            >
              Find place
            </button>
          </div>
          {places.length ? (
            <ul style={{ marginTop: 0 }}>
              {places.map((p) => (
                <li key={p.id}>
                  <button
                    style={{ ...ui.buttonSecondary, padding: '3px 10px', margin: '2px 0' }}
                    onClick={() => {
                      set('place', p);
                      setPlaces([]);
                    }}
                  >
                    {p.name}
                  </button>{' '}
                  {p.address ?? ''}
                </li>
              ))}
            </ul>
          ) : null}
          <p style={ui.muted}>Or an address with a pin (a park, a street, a festival ground):</p>
          <div style={row}>
            <label style={{ ...ui.label, flex: 2, minWidth: 260 }}>
              Address
              <input
                style={ui.input}
                value={v.address ?? ''}
                maxLength={300}
                placeholder="2600 Riverside Ave, Jacksonville FL 32204"
                onChange={(e) => set('address', e.target.value)}
              />
            </label>
            <button
              style={{ ...ui.buttonSecondary, marginBottom: 14 }}
              disabled={geo.busy || (v.address ?? '').trim().length < 5}
              onClick={findAddress}
            >
              Find pin
            </button>
          </div>
          <label style={ui.label}>
            Pin: latitude, longitude (in Google Maps, long-press the spot and copy the numbers)
            <input
              style={ui.input}
              value={pin}
              placeholder="30.3274, -81.6588"
              onChange={(e) => setPin(e.target.value)}
            />
          </label>
        </>
      )}
      <Feedback error={geo.error} done={geo.done} />
      <div style={row}>
        <label style={{ ...ui.label, flex: 2, minWidth: 220 }}>
          Venue name (optional)
          <input
            style={ui.input}
            value={v.venueName ?? ''}
            maxLength={120}
            placeholder="Memorial Park, the Riverside Arts Market lot"
            onChange={(e) => set('venueName', e.target.value)}
          />
        </label>
        <label style={{ ...ui.label, flex: 1, minWidth: 160 }}>
          Chat area (meters around the pin)
          <input
            style={ui.input}
            type="number"
            min={EVENT_CHAT_RADIUS.min}
            max={EVENT_CHAT_RADIUS.max}
            value={v.chatRadiusMeters}
            onChange={(e) => set('chatRadiusMeters', Number(e.target.value))}
          />
        </label>
      </div>
      {/* D236: the host's link (paid plans show it); fix or clear one that breaks the rules. */}
      <div style={row}>
        <label style={{ ...ui.label, flex: 2, minWidth: 220 }}>
          Link (optional, starts with https://)
          <input
            style={ui.input}
            value={v.linkUrl ?? ''}
            maxLength={500}
            placeholder="https://tickets.example.com/show"
            onChange={(e) => set('linkUrl', e.target.value)}
          />
        </label>
        <label style={{ ...ui.label, flex: 1, minWidth: 160 }}>
          Button text
          <input
            style={ui.input}
            value={v.linkLabel ?? ''}
            maxLength={25}
            placeholder="Get tickets"
            onChange={(e) => set('linkLabel', e.target.value)}
          />
        </label>
      </div>

      <h3>Dates and times (Jacksonville time)</h3>
      <p style={ui.muted}>One row per day. An end at or before the start runs past midnight.</p>
      {v.sessions.map((s, i) => (
        <div key={i} style={row}>
          <label style={ui.label}>
            Date
            <input
              style={ui.input}
              type="date"
              value={s.date}
              onChange={(e) => setSession(i, { date: e.target.value })}
            />
          </label>
          <label style={ui.label}>
            Starts
            <input
              style={ui.input}
              type="time"
              value={s.start}
              onChange={(e) => setSession(i, { start: e.target.value })}
            />
          </label>
          <label style={ui.label}>
            Ends
            <input
              style={ui.input}
              type="time"
              value={s.end}
              onChange={(e) => setSession(i, { end: e.target.value })}
            />
          </label>
          {v.sessions.length > 1 ? (
            <button
              style={{ ...ui.buttonSecondary, marginBottom: 14 }}
              onClick={() =>
                set(
                  'sessions',
                  v.sessions.filter((_, j) => j !== i),
                )
              }
            >
              Remove
            </button>
          ) : null}
        </div>
      ))}
      <div style={row}>
        <button
          style={{ ...ui.buttonSecondary, marginBottom: 14 }}
          onClick={() => {
            const last = v.sessions[v.sessions.length - 1] ?? blankSession(localDate(new Date()));
            set('sessions', [...v.sessions, { ...last }]);
          }}
        >
          Add a date
        </button>
        <label style={ui.label}>
          Repeat the first date weekly until
          <input
            style={ui.input}
            type="date"
            value={repeatUntil}
            onChange={(e) => setRepeatUntil(e.target.value)}
          />
        </label>
        <button
          style={{ ...ui.buttonSecondary, marginBottom: 14 }}
          disabled={!repeatUntil}
          onClick={repeat}
        >
          Repeat weekly
        </button>
      </div>

      <button style={ui.button} disabled={save.busy || !v.title.trim()} onClick={submit}>
        {id ? 'Save changes' : 'Add event'}
      </button>
      <Feedback error={save.error} done={save.done} />
    </div>
  );
}

/** Approve, deny, cancel, remove or restore, depending on where the event stands. */
export function EventDecision({
  id,
  status,
  candidates = [],
  unchecked = false,
}: {
  id: string;
  status: string;
  /** D247: live from the website and nobody at JaxSide has looked at it yet. */
  unchecked?: boolean;
  /** D242: events on the calendar that look like this one. */
  candidates?: { id: string; title: string; meters: number | null }[];
}) {
  const [dupId, setDupId] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, done, run } = useSubmit();
  const decide = (action: string, needsReason = false) =>
    run(async () => {
      if (needsReason && reason.trim().length < 3) throw new Error('Give a short reason first.');
      await adminFetch(`/api/v1/admin/events/${id}/decide`, {
        method: 'POST',
        body: needsReason ? { action, reason } : { action },
      });
      window.location.reload();
    });
  const duplicate = (duplicateOfId: string) =>
    run(async () => {
      await adminFetch(`/api/v1/admin/events/${id}/decide`, {
        method: 'POST',
        body: { action: 'duplicate', duplicateOfId },
      });
      window.location.reload();
    });
  const waiting = status === 'SUGGESTED' || status === 'IN_REVIEW';
  return (
    <div style={{ ...ui.card, maxWidth: 760, marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Review</h2>
      <label style={ui.label}>
        Reason (needed to deny, cancel or remove; a denied business sees it)
        <input
          style={ui.input}
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div style={{ ...row, gap: 8 }}>
        {unchecked ? (
          <button style={ui.button} disabled={busy} onClick={() => decide('ok')}>
            Looked at, OK
          </button>
        ) : null}
        {waiting || status === 'DENIED' ? (
          <button style={ui.button} disabled={busy} onClick={() => decide('approve')}>
            Approve
          </button>
        ) : null}
        {waiting ? (
          <button style={ui.buttonSecondary} disabled={busy} onClick={() => decide('deny', true)}>
            Deny
          </button>
        ) : null}
        {status === 'APPROVED' ? (
          <button
            style={ui.buttonSecondary}
            disabled={busy}
            onClick={() => {
              if (confirm('Cancel this event? Everyone following it is told.')) {
                void decide('cancel', true);
              }
            }}
          >
            Cancel event
          </button>
        ) : null}
        {status === 'CANCELLED' || status === 'REMOVED' ? (
          <button style={ui.buttonSecondary} disabled={busy} onClick={() => decide('restore')}>
            Restore
          </button>
        ) : null}
        {status !== 'REMOVED' ? (
          <button style={ui.buttonDanger} disabled={busy} onClick={() => decide('remove', true)}>
            Remove
          </button>
        ) : null}
      </div>
      {waiting ? (
        <div style={{ marginTop: 16 }}>
          <h3 style={{ margin: '0 0 4px' }}>Already on the calendar?</h3>
          <p style={ui.muted}>
            If someone sent an event JaxSide already has, mark it as a copy: no strike, and they’re
            told it’s already listed.
          </p>
          {candidates.length ? (
            <ul style={{ paddingLeft: 18 }}>
              {candidates.map((c) => (
                <li key={c.id} style={{ marginBottom: 6 }}>
                  <a href={`/admin/events/${c.id}`}>{c.title}</a>
                  {c.meters !== null ? ` · ${Math.round(c.meters)} m away` : ''}{' '}
                  <button
                    style={{ ...ui.buttonSecondary, padding: '3px 10px' }}
                    disabled={busy}
                    onClick={() => duplicate(c.id)}
                  >
                    Already on the calendar: this one
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p style={ui.muted}>No look-alikes on the same day nearby.</p>
          )}
          <div style={{ ...row, gap: 8 }}>
            <input
              style={{ ...ui.input, maxWidth: 340, margin: 0 }}
              value={dupId}
              placeholder="Or paste the other event’s ID"
              aria-label="Other event’s ID"
              onChange={(e) => setDupId(e.target.value.trim())}
            />
            <button
              style={ui.buttonSecondary}
              disabled={busy || !dupId}
              onClick={() => duplicate(dupId)}
            >
              Already on the calendar
            </button>
          </div>
        </div>
      ) : null}
      <Feedback error={error} done={done} />
    </div>
  );
}

/** Duplicate (same dates, to edit) or Repeat yearly; the copy waits in review. */
export function EventCopyButtons({ id }: { id: string }) {
  const { busy, error, done, run } = useSubmit();
  const copy = (years: number) =>
    run(async () => {
      const r = await adminFetch<{ id: string }>(`/api/v1/admin/events/${id}/copy`, {
        method: 'POST',
        body: { years },
      });
      window.location.href = `/admin/events/${r.id}`;
    });
  return (
    <div style={{ ...row, gap: 8, margin: '12px 0' }}>
      <button style={ui.buttonSecondary} disabled={busy} onClick={() => copy(0)}>
        Duplicate
      </button>
      <button style={ui.buttonSecondary} disabled={busy} onClick={() => copy(1)}>
        Repeat yearly
      </button>
      <span style={ui.muted}>The copy waits under Waiting until you approve it.</span>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** The event's pictures: add (cleaned on the server) and remove. */
export function EventImages({
  id,
  images,
}: {
  id: string;
  images: { id: string; url: string; kind: 'flyer' | 'photo' }[];
}) {
  const { busy, error, done, run } = useSubmit();
  const flyers = images.filter((i) => i.kind === 'flyer').length;
  const photos = images.length - flyers;
  const upload = (file: File, kind: 'flyer' | 'photo') =>
    run(async () => {
      const res = await fetch(`/api/v1/admin/events/${id}/images?kind=${kind}`, {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-CSRF-Token': csrfToken(),
        },
        body: file,
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error?.message ?? `Upload failed (${res.status})`);
      window.location.reload();
    });
  const remove = (imageId: string) =>
    run(async () => {
      await adminFetch(`/api/v1/admin/events/${id}/images/${imageId}`, { method: 'DELETE' });
      window.location.reload();
    });
  return (
    <div style={{ ...ui.card, maxWidth: 760, marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Pictures</h2>
      <p style={ui.muted}>
        Up to {EVENT_FLYERS_MAX} flyers (the app shows them whole, first) and {EVENT_IMAGES_MAX}{' '}
        photos (the first photo shows on the event’s card). Real photos or the organizer’s own
        flyer; no AI-made pictures (D207).
      </p>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {images.map((img) => (
          <div key={img.id} style={{ textAlign: 'center' }}>
            <img
              src={img.url}
              alt=""
              style={{
                width: 160,
                height: 120,
                objectFit: 'cover',
                borderRadius: 8,
                border: `1px solid ${COLORS.cardBorder}`,
              }}
            />
            <div>
              <span style={{ ...ui.muted, marginRight: 6 }}>
                {img.kind === 'flyer' ? 'Flyer' : 'Photo'}
              </span>
              <button
                style={{ ...ui.buttonSecondary, padding: '3px 10px', marginTop: 4 }}
                disabled={busy}
                onClick={() => remove(img.id)}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
      {(
        [
          ['flyer', 'Add a flyer', flyers < EVENT_FLYERS_MAX],
          ['photo', 'Add a photo', photos < EVENT_IMAGES_MAX],
        ] as const
      ).map(([kind, label, room]) =>
        room ? (
          <label key={kind} style={{ ...ui.label, display: 'block', marginTop: 12 }}>
            {label}
            <input
              type="file"
              accept="image/*"
              disabled={busy}
              style={{ display: 'block', marginTop: 6 }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f, kind);
              }}
            />
          </label>
        ) : null,
      )}
      <Feedback error={error} done={done} />
    </div>
  );
}

/** D237: tick an organizer as checked, close it (with a note it sees), or reopen it. */
export function OrganizerDecision({ accountId, status }: { accountId: string; status: string }) {
  const [note, setNote] = useState('');
  const { busy, error, done, run } = useSubmit();
  const closed = status === 'REJECTED' || status === 'REVOKED';
  const decide = (action: 'approve' | 'reject') =>
    run(async () => {
      if (action !== 'approve' && note.trim().length < 3) {
        throw new Error('Write a short note first (the organizer sees it).');
      }
      await adminFetch(`/api/v1/admin/organizers/${accountId}`, {
        method: 'POST',
        body: action === 'approve' ? { action } : { action, note },
      });
      window.location.reload();
    });
  return (
    <div style={{ minWidth: 220 }}>
      {closed ? null : (
        <input
          style={{ ...ui.input, margin: '0 0 6px' }}
          value={note}
          maxLength={500}
          placeholder="Note (to close it)"
          aria-label="Note"
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {status === 'PENDING' ? (
          <button style={ui.button} disabled={busy} onClick={() => decide('approve')}>
            ✓ Checked
          </button>
        ) : null}
        {closed ? (
          <button style={ui.button} disabled={busy} onClick={() => decide('approve')}>
            Reopen
          </button>
        ) : (
          <button style={ui.buttonDanger} disabled={busy} onClick={() => decide('reject')}>
            Close
          </button>
        )}
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** D242: approve a business's change request, or turn it down with a note it reads. */
export function ChangeDecision({
  kind,
  id,
}: {
  kind: 'place-changes' | 'place-edits' | 'organizer-names';
  id: string;
}) {
  const [note, setNote] = useState('');
  const { busy, error, done, run } = useSubmit();
  const decide = (decision: 'approve' | 'reject') =>
    run(async () => {
      if (decision === 'reject' && note.trim().length < 3) {
        throw new Error('Write a short note first (the business sees it).');
      }
      await adminFetch(`/api/v1/admin/${kind}/${id}`, {
        method: 'POST',
        body: decision === 'approve' ? { decision } : { decision, note },
      });
      window.location.reload();
    });
  return (
    <div style={{ minWidth: 220 }}>
      <input
        style={{ ...ui.input, margin: '0 0 6px' }}
        value={note}
        maxLength={500}
        placeholder="Note (to turn it down)"
        aria-label="Note"
        onChange={(e) => setNote(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button style={ui.button} disabled={busy} onClick={() => decide('approve')}>
          Approve
        </button>
        <button style={ui.buttonSecondary} disabled={busy} onClick={() => decide('reject')}>
          Turn down
        </button>
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}

// ───────────────────────────── D288: event import ─────────────────────────────

const IMPORT_TEMPLATE = [
  'title,description,category,date,start,end,venue,address,free,price,setting,source_name,source_url,adults_only,family_friendly,latitude,longitude',
  '"Free concert in the park","Live music on the lawn.",Music,2026-12-12,18:00,21:00,"Riverside Arts Market","715 Riverside Ave, Jacksonville, FL",yes,,outdoor,"City of Jacksonville",https://www.coj.net/events,no,yes,,',
].join('\n');

/** Upload a CSV list of events to review (nothing goes live until you approve it). */
export function ImportUpload() {
  const [batch, setBatch] = useState('');
  const [csv, setCsv] = useState('');
  const { busy, error, done, run } = useSubmit();
  const upload = () =>
    run(async () => {
      const r = await adminFetch<{
        added: number;
        skippedAlreadyListed: number;
        withProblems: number;
        rowErrors: string[];
      }>('/api/v1/admin/event-imports', { method: 'POST', body: { batch, csv } });
      setTimeout(() => window.location.reload(), 1500);
      return `${r.added} added to review (${r.withProblems} with problems), ${r.skippedAlreadyListed} already listed.${
        r.rowErrors.length ? ` Skipped: ${r.rowErrors.slice(0, 5).join('; ')}` : ''
      }`;
    });
  return (
    <div style={{ ...ui.card, display: 'grid', gap: 10 }}>
      <label style={ui.label}>
        List name (who it's from, e.g. “Visit Jax Dec 2026”)
        <input
          style={ui.input}
          value={batch}
          maxLength={100}
          onChange={(e) => setBatch(e.target.value)}
        />
      </label>
      <label style={ui.label}>
        Choose a .csv file (or paste it below)
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setCsv(await f.text());
          }}
        />
      </label>
      <textarea
        style={{ ...textarea, minHeight: 140, fontFamily: 'monospace' }}
        value={csv}
        aria-label="CSV text"
        onChange={(e) => setCsv(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          style={ui.button}
          disabled={busy || batch.trim().length < 2 || csv.length < 10}
          onClick={upload}
        >
          Add to review
        </button>
        <a
          style={ui.buttonSecondary as CSSProperties}
          download="jaxside-event-import-template.csv"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(IMPORT_TEMPLATE)}`}
        >
          Download the template
        </a>
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** Approve or turn down one listed event. */
export function ImportDecision({ id, blocked }: { id: string; blocked: boolean }) {
  const { busy, error, done, run } = useSubmit();
  const decide = (decision: 'approve' | 'reject') =>
    run(async () => {
      await adminFetch(`/api/v1/admin/event-imports/${id}`, { method: 'POST', body: { decision } });
      window.location.reload();
    });
  return (
    <div style={{ minWidth: 150 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button style={ui.button} disabled={busy || blocked} onClick={() => decide('approve')}>
          Approve
        </button>
        <button style={ui.buttonSecondary} disabled={busy} onClick={() => decide('reject')}>
          Turn down
        </button>
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** Approve the next batch of clean ones (no problems, no look-alike). */
export function ImportApproveAll() {
  const { busy, error, done, run } = useSubmit();
  return (
    <div>
      <button
        style={ui.button}
        disabled={busy}
        onClick={() =>
          run(async () => {
            const r = await adminFetch<{ approved: number; failed: number; left: number }>(
              '/api/v1/admin/event-imports/approve-all',
              { method: 'POST', body: {} },
            );
            setTimeout(() => window.location.reload(), 1500);
            return `Approved ${r.approved}${r.failed ? `, ${r.failed} couldn’t be saved (see the list)` : ''}. ${r.left} still waiting.`;
          })
        }
      >
        Approve the next 40 clean ones
      </button>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** D289: read a public calendar feed (.ics) into the review list. */
export function FeedImport() {
  const [f, setF] = useState({
    batch: '',
    url: '',
    sourceName: '',
    sourceUrl: '',
    category: 'community',
    setting: 'mixed',
    free: true,
    repeatDaily: false,
    autoApprove: false,
  });
  const { busy, error, done, run } = useSubmit();
  const set = (k: string, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const go = () =>
    run(async () => {
      const r = await adminFetch<{
        added: number;
        skippedAlreadyListed: number;
        withProblems: number;
        rowErrors: string[];
      }>('/api/v1/admin/event-imports/feed', {
        method: 'POST',
        body: { ...f, sourceUrl: f.sourceUrl.trim() || null },
      });
      setTimeout(() => window.location.reload(), 1500);
      return `${r.added} added to review (${r.withProblems} with problems), ${r.skippedAlreadyListed} already listed.${
        r.rowErrors.length ? ` Notes: ${r.rowErrors.slice(0, 4).join('; ')}` : ''
      }`;
    });
  const field = (label: string, k: 'batch' | 'url' | 'sourceName' | 'sourceUrl', ph = '') => (
    <label style={ui.label}>
      {label}
      <input
        style={ui.input}
        value={f[k]}
        placeholder={ph}
        onChange={(e) => set(k, e.target.value)}
      />
    </label>
  );
  return (
    <div style={{ ...ui.card, display: 'grid', gap: 10 }}>
      <strong>Read a public calendar feed (.ics)</strong>
      <span style={ui.muted}>
        Many city, library, park and venue calendars have a “subscribe” or “iCal” link. Paste it
        here: its next 150 days of events go to the review list below. Feeds don’t say what kind of
        event or whether it’s free, so you set that for the whole feed.
      </span>
      {field('List name', 'batch', 'City of Jacksonville calendar')}
      {field('Feed address (https://…)', 'url', 'https://…/calendar.ics')}
      {field('Credit shown in the app', 'sourceName', 'City of Jacksonville')}
      {field('Calendar’s public page (optional)', 'sourceUrl', 'https://…')}
      <div style={row}>
        <label style={ui.label}>
          Category{' '}
          <select
            style={ui.input}
            value={f.category}
            onChange={(e) => set('category', e.target.value)}
          >
            {Object.entries(EVENT_CATEGORIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label style={ui.label}>
          Setting{' '}
          <select
            style={ui.input}
            value={f.setting}
            onChange={(e) => set('setting', e.target.value)}
          >
            <option value="mixed">Indoor &amp; outdoor</option>
            <option value="indoor">Indoor</option>
            <option value="outdoor">Outdoor</option>
          </select>
        </label>
        <label style={check}>
          <input type="checkbox" checked={f.free} onChange={(e) => set('free', e.target.checked)} />{' '}
          These events are free
        </label>
        <label style={check}>
          <input
            type="checkbox"
            checked={f.repeatDaily}
            onChange={(e) => set('repeatDaily', e.target.checked)}
          />{' '}
          Read it again every day
        </label>
        <label style={check}>
          <input
            type="checkbox"
            checked={f.autoApprove}
            onChange={(e) => set('autoApprove', e.target.checked)}
          />{' '}
          Approve clean events by itself (saves the feed)
        </label>
      </div>
      <div>
        <button
          style={ui.button}
          disabled={busy || f.batch.length < 2 || f.sourceName.length < 2 || !f.url}
          onClick={go}
        >
          Read the feed
        </button>
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** D290: one saved feed: run it now, turn it on or off, let it approve clean events, delete it. */
export function FeedControls({
  id,
  enabled,
  autoApprove,
}: {
  id: string;
  enabled: boolean;
  autoApprove: boolean;
}) {
  const { busy, error, done, run } = useSubmit();
  const act = (action: string) =>
    run(async () => {
      const r = await adminFetch<{ added?: number; approved?: number; error?: string | null }>(
        `/api/v1/admin/event-imports/feeds/${id}`,
        { method: 'POST', body: { action } },
      );
      setTimeout(() => window.location.reload(), action === 'run' ? 1500 : 0);
      return action === 'run'
        ? r.error
          ? `Failed: ${r.error}`
          : `${r.added ?? 0} new, ${r.approved ?? 0} approved.`
        : undefined;
    });
  return (
    <div style={{ minWidth: 200 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button style={ui.button} disabled={busy} onClick={() => act('run')}>
          Read now
        </button>
        <button
          style={ui.buttonSecondary}
          disabled={busy}
          onClick={() => act(enabled ? 'disable' : 'enable')}
        >
          {enabled ? 'Turn off' : 'Turn on'}
        </button>
        <button
          style={ui.buttonSecondary}
          disabled={busy}
          onClick={() => act(autoApprove ? 'autoApproveOff' : 'autoApproveOn')}
        >
          {autoApprove ? 'Stop auto-approving' : 'Auto-approve clean'}
        </button>
        <button
          style={ui.buttonDanger}
          disabled={busy}
          onClick={() => {
            if (window.confirm('Delete this saved feed? Events already listed stay.'))
              void act('delete');
          }}
        >
          Delete
        </button>
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}

/** D291: answer a request to take down or hand over a listed event. */
export function EventRequestDecision({ id, hasEvent }: { id: string; hasEvent: boolean }) {
  const { busy, error, done, run } = useSubmit();
  const decide = (decision: 'removeEvent' | 'done' | 'deny') =>
    run(async () => {
      await adminFetch(`/api/v1/admin/event-requests/${id}`, { method: 'POST', body: { decision } });
      window.location.reload();
    });
  return (
    <div style={{ minWidth: 200 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {hasEvent ? (
          <button style={ui.button} disabled={busy} onClick={() => decide('removeEvent')}>
            Take the event down
          </button>
        ) : null}
        <button style={ui.buttonSecondary} disabled={busy} onClick={() => decide('done')}>
          Handled
        </button>
        <button style={ui.buttonSecondary} disabled={busy} onClick={() => decide('deny')}>
          Turn down
        </button>
      </div>
      <Feedback error={error} done={done} />
    </div>
  );
}
