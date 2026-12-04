import { listFeeds } from '@/server/events/calendar-feed';
import { listImports } from '@/server/events/import';
import { ui } from '../../admin-ui';
import {
  FeedControls,
  FeedImport,
  ImportApproveAll,
  ImportDecision,
  ImportUpload,
} from '../../event-forms';
import { requireAdminPage } from '../../require-admin-page';
import { Pill, Table, td, when } from '../admin-table';

export const dynamic = 'force-dynamic';

/**
 * D288: events JaxSide lists itself from public information. Upload a list (CSV), look over
 * each event, approve it: it goes live as a community event credited to its source.
 */
export default async function EventImportPage() {
  await requireAdminPage();
  const { total, rows } = await listImports('PENDING');
  const feeds = await listFeeds();
  const clean = rows.filter((r) => r.problems.length === 0 && !r.similarTo).length;
  return (
    <>
      <h1>Event import</h1>
      <p style={ui.muted}>
        Add events from public sources (official calendars, venue sites, APIs) as a spreadsheet
        (CSV). Each one waits here until you approve it; then it shows in the app as “Listed by
        JaxSide · Source: …” with a link to where it came from. Only use sources that allow it, put
        in your own short description (don’t paste theirs), and no copied pictures. Facts (title,
        date, time, place, price) are fine. JaxSide never posts a ticket or sales link: the “See the
        original listing” link shows on free events only.
      </p>
      <FeedImport />
      {feeds.length ? (
        <>
          <h2>Saved feeds ({feeds.length})</h2>
          <p style={ui.muted}>
            Read again every morning (about 5:30). Five failed days in a row turn a feed off.
          </p>
          <Table head={['Feed', 'Last read', 'Status', '']}>
            {feeds.map((f) => (
              <tr key={f.id}>
                <td style={td}>
                  <strong>{f.name}</strong>
                  <div style={ui.muted}>
                    {f.sourceName} · {f.free ? 'free' : 'paid'}
                  </div>
                </td>
                <td style={td}>
                  {f.lastRunAt ? when(f.lastRunAt.toISOString()) : 'not yet'}
                  <div style={ui.muted}>{f.lastAdded} new</div>
                </td>
                <td style={td}>
                  <Pill tone={f.enabled ? 'ok' : 'muted'}>{f.enabled ? 'On' : 'Off'}</Pill>
                  {f.autoApprove ? <Pill tone="muted">Auto-approves clean</Pill> : null}
                  {f.lastError ? (
                    <div>
                      <Pill tone="alert">Problem</Pill> {f.lastError}
                    </div>
                  ) : null}
                </td>
                <td style={td}>
                  <FeedControls id={f.id} enabled={f.enabled} autoApprove={f.autoApprove} />
                </td>
              </tr>
            ))}
          </Table>
        </>
      ) : null}
      <ImportUpload />
      <h2>Waiting for you ({total})</h2>
      {total === 0 ? (
        <p style={ui.muted}>Nothing waiting.</p>
      ) : (
        <>
          {clean > 0 ? <ImportApproveAll /> : null}
          <Table head={['Event', 'When', 'Where', 'Source', 'Notes', '']}>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={td}>
                  <strong>{r.data.title}</strong>
                  <div style={ui.muted}>
                    {r.data.category} · {r.data.free ? 'Free' : (r.data.priceText ?? 'Paid')}
                  </div>
                  <div style={ui.muted}>{r.data.description.slice(0, 120)}</div>
                </td>
                <td style={td}>
                  {r.data.sessions.slice(0, 3).map((s) => (
                    <div key={s.date + s.start}>
                      {s.date} {s.start}–{s.end}
                    </div>
                  ))}
                  {r.data.sessions.length > 3 ? (
                    <div style={ui.muted}>+{r.data.sessions.length - 3} more dates</div>
                  ) : null}
                </td>
                <td style={td}>
                  {r.data.venueName ?? ''}
                  <div style={ui.muted}>{r.data.address ?? ''}</div>
                </td>
                <td style={td}>
                  {r.data.sourceUrl ? (
                    <a href={r.data.sourceUrl} target="_blank" rel="noreferrer">
                      {r.data.sourceName}
                    </a>
                  ) : (
                    r.data.sourceName
                  )}
                  <div style={ui.muted}>{r.batch}</div>
                </td>
                <td style={td}>
                  {r.problems.map((p) => (
                    <div key={p}>
                      <Pill tone="alert">Problem</Pill> {p}
                    </div>
                  ))}
                  {r.similarTo ? (
                    <div>
                      <Pill tone="alert">Looks like a duplicate</Pill>{' '}
                      <a href={`/admin/events/${r.similarTo.id}`}>{r.similarTo.title}</a>
                    </div>
                  ) : null}
                </td>
                <td style={td}>
                  <ImportDecision id={r.id} blocked={r.problems.length > 0} />
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  );
}
