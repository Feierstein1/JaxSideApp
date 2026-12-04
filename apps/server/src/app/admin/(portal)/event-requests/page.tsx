import { listEventOwnerRequests } from '@/server/events/owner-requests';
import { ui } from '../../admin-ui';
import { EventRequestDecision } from '../../event-forms';
import { requireAdminPage } from '../../require-admin-page';
import { Pill, Table, td, when } from '../admin-table';

export const dynamic = 'force-dynamic';

/**
 * D291: people asking JaxSide to take down, or hand over, an event it listed from public
 * information. Answer removals within a day. "Take the event down" removes it from the app and
 * closes the request; email them first if you need to (their details are wiped once decided).
 */
export default async function EventRequestsPage() {
  await requireAdminPage();
  const { total, rows } = await listEventOwnerRequests();
  return (
    <>
      <h1>Event requests</h1>
      <p style={ui.muted}>
        People who say an event JaxSide listed is theirs. To take an event over, they post it
        themselves as an organizer on the website; take JaxSide’s listing down once they do. Answer
        removals within a day. Their name, email and message are deleted when you decide.
      </p>
      <h2>Waiting ({total})</h2>
      {total === 0 ? (
        <p style={ui.muted}>Nothing waiting.</p>
      ) : (
        <Table head={['Event', 'Asks', 'Who', 'Message', 'Sent', '']}>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={td}>
                {r.eventId ? (
                  <a href={`/admin/events/${r.eventId}`}>{r.eventTitle}</a>
                ) : (
                  r.eventTitle
                )}
              </td>
              <td style={td}>
                <Pill tone={r.kind === 'REMOVE' ? 'alert' : 'muted'}>
                  {r.kind === 'REMOVE' ? 'Take it down' : 'Take it over'}
                </Pill>
              </td>
              <td style={td}>
                {r.name}
                <div>
                  <a href={`mailto:${r.contactEmail}`}>{r.contactEmail}</a>
                </div>
                <div style={ui.muted}>@{r.from ?? 'deleted'}</div>
              </td>
              <td style={td}>{r.message ?? ''}</td>
              <td style={td}>{when(r.createdAt.toISOString())}</td>
              <td style={td}>
                <EventRequestDecision id={r.id} hasEvent={!!r.eventId} />
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
