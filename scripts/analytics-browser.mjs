import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import { performance } from "node:perf_hooks"
import { chromium } from "playwright"

const base = process.env.GATHER_TEST_URL || "http://127.0.0.1:8788"
const browser = await chromium.launch({ headless: true })
await mkdir("artifacts/task-7", { recursive: true })

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(base + "/login")
  // Public lab account, exclusively against the disposable local database.
  await page.getByLabel("Email", { exact: true }).fill("organizer@gather.local")
  await page.getByLabel("Password", { exact: true }).fill("organizer")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.waitForURL("**/organizer")
  const eventsResponse = await page.request.get(base + "/api/organizer/events")
  assert.equal(eventsResponse.status(), 200)
  const { events } = await eventsResponse.json()
  assert.ok(events.length > 0, "Seed has organizer events")
  const event = events.find((item) => item.registered > 0) || events[0]
  const trigger = page.getByRole("button", { name: "Analytics for " + event.title, exact: true })

  await trigger.waitFor()
  await page.screenshot({ path: "artifacts/task-7/organizer-desktop.png", fullPage: true })
  const start = performance.now()
  const responsePromise = page.waitForResponse((response) =>
    response.url().endsWith("/events/" + event.id + "/analytics"))
  await trigger.click()
  const response = await responsePromise
  assert.equal(response.status(), 200)
  const { analytics } = await response.json()
  const dialog = page.getByRole("dialog")
  await dialog.getByText("Compare your events", { exact: true }).waitFor()
  const elapsed = performance.now() - start
  console.log("Local D1 analytics click-to-render: " + Math.round(elapsed) + " ms")
  assert.ok(elapsed < 2000, "Local analytics must render in under 2 seconds")
  const attendeesResponse = await page.request.get(base + "/api/organizer/events/" + event.id + "/attendees")
  assert.equal(attendeesResponse.status(), 200)
  const { attendees } = await attendeesResponse.json()
  assert.equal(analytics.event.registered, attendees.length)
  assert.equal(analytics.event.capacity, event.capacity)
  assert.equal(analytics.event.seatsRemaining, event.capacity - attendees.length)
  assert.ok(analytics.comparison.every((item) => events.some((owned) => owned.id === item.eventId)))
  await page.screenshot({ path: "artifacts/task-7/analytics-desktop.png" })

  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "hidden" })
  assert.equal(await trigger.evaluate((element) => document.activeElement === element), true)
  await page.setViewportSize({ width: 320, height: 740 })
  await trigger.focus()
  assert.equal(await trigger.evaluate((element) => document.activeElement === element), true)
  await page.keyboard.press("Enter")
  await dialog.getByText("Compare your events", { exact: true }).waitFor()
  const sizes = await dialog.evaluate((element) => ({
    width: element.clientWidth, content: element.scrollWidth,
    viewport: window.innerWidth, pageWidth: document.documentElement.scrollWidth,
  }))
  assert.ok(sizes.content <= sizes.width + 1, "Analytics dialog overflows horizontally: " + JSON.stringify(sizes))
  assert.ok(sizes.pageWidth <= sizes.viewport + 1, "Organizer page overflows horizontally: " + JSON.stringify(sizes))
  await page.screenshot({ path: "artifacts/task-7/analytics-mobile-320.png" })
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "hidden" })

  const analyticsRoute = "**/api/organizer/events/*/analytics"
  await page.route(analyticsRoute, async (route) => {
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Test unavailable" }) })
  })
  await trigger.click()
  await dialog.getByText("Test unavailable", { exact: true }).waitFor()
  await page.unroute(analyticsRoute)
  await dialog.getByRole("button", { name: "Retry", exact: true }).click()
  await dialog.getByText("Compare your events", { exact: true }).waitFor()
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "hidden" })

  const emptyTitle = "Analytics browser test — empty"
  const created = await page.request.post(base + "/api/organizer/events", { data: {
    title: emptyTitle, description: "Disposable test event for verifying analytics empty states.",
    date: "2030-01-01T12:00:00.000Z", location: "Test location", category: "Workshop", capacity: 10,
  } })
  assert.equal(created.status(), 201)
  await page.reload()
  await page.getByRole("button", { name: "Analytics for " + emptyTitle, exact: true }).click()
  await dialog.getByText("No registrations yet. Trends will appear when people reserve seats.").waitFor()
  await page.screenshot({ path: "artifacts/task-7/analytics-empty-mobile.png" })
  console.log("Browser analytics acceptance checks passed.")
} finally {
  await browser.close()
}
