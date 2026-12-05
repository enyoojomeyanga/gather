import type { EventAnalytics, EventAnalyticsSummary } from "@shared/types"

import { all, type D1Database } from "./d1"

interface AnalyticsRow {
  kind: "summary" | "day"
  event_id: number
  title: string
  capacity: number
  day: string
  registered: number
}

/**
 * One statement supplies a consistent read snapshot. Both branches are gated
 * on ownership of the selected event; no attendee details leave D1.
 */
export const ANALYTICS_SQL = `
  WITH owned AS (
    SELECT id, title, capacity, status FROM events WHERE organizer_id = ?
  ), selected AS (
    SELECT id FROM owned WHERE id = ?
  )
  SELECT 'summary' AS kind, e.id AS event_id, e.title, e.capacity,
         '' AS day, COUNT(r.id) AS registered
    FROM owned e
    LEFT JOIN registrations r ON r.event_id = e.id
   WHERE EXISTS (SELECT 1 FROM selected)
     AND (e.status = 'published' OR e.id IN (SELECT id FROM selected))
   GROUP BY e.id, e.title, e.capacity
  UNION ALL
  SELECT 'day' AS kind, s.id AS event_id, '' AS title, 0 AS capacity,
         substr(r.created_at, 1, 10) AS day, COUNT(r.id) AS registered
    FROM selected s
    JOIN registrations r ON r.event_id = s.id
   GROUP BY s.id, substr(r.created_at, 1, 10)
  ORDER BY kind, day, event_id
`

function summarize(row: AnalyticsRow): EventAnalyticsSummary {
  return {
    eventId: row.event_id,
    title: row.title,
    capacity: row.capacity,
    registered: row.registered,
    seatsRemaining: Math.max(0, row.capacity - row.registered),
    fillRate: (row.registered / row.capacity) * 100,
  }
}

export async function getEventAnalytics(
  db: D1Database,
  eventId: number,
  organizerId: number,
): Promise<EventAnalytics | null> {
  const rows = await all<AnalyticsRow>(db, ANALYTICS_SQL, organizerId, eventId)
  const summaries = rows.filter((row) => row.kind === "summary").map(summarize)
  const event = summaries.find((item) => item.eventId === eventId)
  if (!event) return null

  let cumulative = 0
  const trend = rows.filter((row) => row.kind === "day").map((row) => {
    cumulative += row.registered
    return { date: row.day, registered: row.registered, cumulative }
  })

  return {
    event,
    trend,
    comparison: summaries
      .filter((item) => item.eventId !== eventId)
      .sort((a, b) => b.fillRate - a.fillRate || a.eventId - b.eventId),
  }
}
