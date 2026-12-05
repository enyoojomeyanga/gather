import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import app from "./app"
import { getEventAnalytics } from "./analytics"
import { hashToken, type D1Database, type D1Meta, type D1PreparedStatement, type D1Result, type Env } from "./d1"

let sqlite: DatabaseSync
let db: D1Database
let env: Env

const meta: D1Meta = {
  duration: 0, changes: 0, last_row_id: 0, rows_read: 0,
  rows_written: 0, changed_db: false, size_after: 0,
}

/** Read-only D1 test adapter; executes actual SQLite against the real migrations. */
function readAdapter(database: DatabaseSync): D1Database {
  function prepare(sql: string, args: Array<string | number | null> = []): D1PreparedStatement {
    return {
      bind(...values: unknown[]) {
        return prepare(sql, values.map((value) => {
          if (typeof value === "string" || typeof value === "number" || value === null) return value
          throw new Error("Unsupported test binding")
        }))
      },
      async first<T>() {
        return (database.prepare(sql).get(...args) as T | undefined) ?? null
      },
      async all<T>(): Promise<D1Result<T>> {
        return { results: database.prepare(sql).all(...args) as T[], success: true, meta }
      },
      async run() { throw new Error("Unexpected write in analytics test") },
    }
  }
  return {
    prepare,
    async batch() { throw new Error("Unexpected batch in analytics test") },
    async exec() { throw new Error("Unexpected exec in analytics test") },
  }
}

async function requestAnalytics(id: string, accountId?: number, hardened = true) {
  const headers = new Headers()
  if (accountId !== undefined) {
    const token = "synthetic-test-session-" + accountId
    sqlite.prepare("INSERT OR REPLACE INTO sessions (token_hash, organizer_id, expires_at) VALUES (?, ?, ?)")
      .run(await hashToken(token), accountId, Date.now() + 60_000)
    headers.set("Cookie", "gather_session=" + token)
  }
  return app.request("/api/organizer/events/" + id + "/analytics", { headers }, {
    ...env, HARDENED: hardened ? "true" : "false",
  })
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:")
  for (const migration of ["0001_init.sql", "0003_accounts_and_recovery.sql", "0004_event_status.sql"]) {
    sqlite.exec(readFileSync(new URL("../migrations/" + migration, import.meta.url), "utf8"))
  }
  sqlite.exec(`
    INSERT INTO organizers (id, name, email, password_hash, role) VALUES
      (1, 'Owner A', 'a@example.test', 'unused', 'organizer'),
      (2, 'Owner B', 'b@example.test', 'unused', 'organizer'),
      (3, 'Attendee', 'c@example.test', 'unused', 'attendee');
    INSERT INTO events (id, organizer_id, title, description, date, location, capacity) VALUES
      (10, 1, 'Selected', 'Test', '2030-01-01T00:00:00Z', 'Test', 4),
      (11, 1, 'Full', 'Test', '2030-01-01T00:00:00Z', 'Test', 1),
      (12, 1, 'Empty', 'Test', '2030-01-01T00:00:00Z', 'Test', 5),
      (20, 2, 'Other owner', 'Test', '2030-01-01T00:00:00Z', 'Test', 8),
      (30, 3, 'No organizer role', 'Test', '2030-01-01T00:00:00Z', 'Test', 2);
    INSERT INTO registrations (event_id, name, email, created_at) VALUES
      (10, 'Test 1', 'one@example.test', '2026-12-05T10:00:00.000Z'),
      (10, 'Test 2', 'two@example.test', '2026-12-03T23:59:59.000Z'),
      (10, 'Test 3', 'three@example.test', '2026-12-05T14:00:00.000Z'),
      (11, 'Test 4', 'four@example.test', '2026-12-05T14:00:00.000Z'),
      (20, 'Test 5', 'five@example.test', '2026-12-05T14:00:00.000Z');
  `)
  db = readAdapter(sqlite)
  env = { DB: db, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }
})

afterEach(() => sqlite.close())

describe("organizer analytics (real SQLite)", () => {
  it("counts registrations and groups UTC dates in chronological order", async () => {
    const data = await getEventAnalytics(db, 10, 1)
    expect(data?.event).toEqual({
      eventId: 10, title: "Selected", capacity: 4, registered: 3, seatsRemaining: 1, fillRate: 75,
    })
    expect(data?.trend).toEqual([
      { date: "2026-12-03", registered: 1, cumulative: 1 },
      { date: "2026-12-05", registered: 2, cumulative: 3 },
    ])
    expect(data?.comparison.map((event) => [event.eventId, event.fillRate])).toEqual([[11, 100], [12, 0]])
  })

  it("keeps draft analytics accessible to owners but excludes drafts from comparisons", async () => {
    sqlite.prepare("UPDATE events SET status = 'draft' WHERE id = ?").run(12)
    const data = await getEventAnalytics(db, 10, 1)
    expect(data?.comparison.map((item) => item.eventId)).toEqual([11])
    const draft = await getEventAnalytics(db, 12, 1)
    expect(draft?.event).toMatchObject({ registered: 0, seatsRemaining: 5 })
    expect(await getEventAnalytics(db, 12, 2)).toBeNull()
  })

  it("returns useful zero and full capacity metrics", async () => {
    const empty = await getEventAnalytics(db, 12, 1)
    expect(empty?.event).toMatchObject({ registered: 0, seatsRemaining: 5, fillRate: 0 })
    expect(empty?.trend).toEqual([])
    const full = await getEventAnalytics(db, 11, 1)
    expect(full?.event).toMatchObject({ registered: 1, seatsRemaining: 0, fillRate: 100 })
  })

  it("matches the current attendee list after a registration is removed", async () => {
    sqlite.prepare("DELETE FROM registrations WHERE event_id = ? AND email = ?").run(10, "two@example.test")
    const data = await getEventAnalytics(db, 10, 1)
    expect(data?.event).toMatchObject({ registered: 2, seatsRemaining: 2, fillRate: 50 })
    expect(data?.trend).toEqual([{ date: "2026-12-05", registered: 2, cumulative: 2 }])
  })

  it("returns no data when the selected event belongs to another organizer or does not exist", async () => {
    expect(await getEventAnalytics(db, 20, 1)).toBeNull()
    expect(await getEventAnalytics(db, 999, 1)).toBeNull()
    const data = await getEventAnalytics(db, 20, 2)
    expect(data?.comparison).toEqual([])
  })
})

describe("analytics endpoint authorization", () => {
  it("requires a session and organizer role", async () => {
    expect((await requestAnalytics("10")).status).toBe(401)
    expect((await requestAnalytics("30", 3)).status).toBe(403)
  })

  it("rejects invalid IDs and hides foreign events in either security mode", async () => {
    expect((await requestAnalytics("abc", 1)).status).toBe(400)
    for (const hardened of [true, false]) {
      expect((await requestAnalytics("20", 1, hardened)).status).toBe(404)
      expect((await requestAnalytics("999", 1, hardened)).status).toBe(404)
    }
  })

  it("returns only aggregate data for the owner without caching", async () => {
    const response = await requestAnalytics("10", 1, false)
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    const body = await response.text()
    expect(JSON.parse(body)).toMatchObject({ analytics: { event: { eventId: 10, registered: 3 } } })
    expect(body).not.toContain("Other owner")
    expect(body).not.toContain("@example.test")
  })
})
