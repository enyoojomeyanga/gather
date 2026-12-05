import { BarChart3, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { api, ApiError } from "@/lib/api"
import type { Event, EventAnalytics, EventAnalyticsSummary } from "@/lib/types"

const countFormat = new Intl.NumberFormat()
const percentFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
})

function percent(value: number): string {
  return percentFormat.format(value) + "%"
}

function dateLabel(date: string): string {
  return dateFormat.format(new Date(date + "T00:00:00Z"))
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

function FillBar({ item }: { item: EventAnalyticsSummary }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-sm font-medium">{item.title}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{percent(item.fillRate)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary" style={{ width: Math.min(100, item.fillRate) + "%" }} />
      </div>
      <p className="text-xs tabular-nums text-muted-foreground">
        {countFormat.format(item.registered)} of {countFormat.format(item.capacity)} registered
      </p>
    </div>
  )
}

function AnalyticsContent({ data }: { data: EventAnalytics }) {
  const { event, trend, comparison } = data
  const maxDaily = trend.reduce((max, day) => Math.max(max, day.registered), 1)

  return (
    <div className="min-w-0 space-y-6">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric label="Registrations" value={countFormat.format(event.registered)} />
        <Metric label="Capacity" value={countFormat.format(event.capacity)} />
        <Metric label="Seats left" value={countFormat.format(event.seatsRemaining)} />
        <Metric label="Fill rate" value={percent(event.fillRate)} />
      </dl>
      <section aria-label="Capacity utilization">
        <FillBar item={event} />
      </section>
      <section className="min-w-0 space-y-3" aria-label="Registrations over time">
        <div>
          <h3 className="text-sm font-semibold">Registrations over time</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Daily sign-ups (UTC), with cumulative totals. Only current registrations and days with sign-ups are shown.
          </p>
        </div>
        {trend.length === 0 ? (
          <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
            No registrations yet. Trends will appear when people reserve seats.
          </div>
        ) : (
          <ul className="space-y-3 rounded-lg border p-3">
            {trend.map((day) => (
              <li key={day.date} className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap justify-between gap-x-2 text-xs">
                  <time dateTime={day.date} className="font-medium">{dateLabel(day.date)}</time>
                  <span className="tabular-nums text-muted-foreground">
                    +{countFormat.format(day.registered)} · {countFormat.format(day.cumulative)} total
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className="h-full rounded-full bg-primary" style={{ width: (day.registered / maxDaily) * 100 + "%" }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="min-w-0 space-y-3" aria-label="Event comparison">
        <div>
          <h3 className="text-sm font-semibold">Compare your events</h3>
          <p className="mt-1 text-xs text-muted-foreground">Fill rate across your other published events, including past events. Drafts are excluded from comparisons.</p>
        </div>
        {comparison.length === 0 ? (
          <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
            Create another event to compare performance.
          </div>
        ) : (
          <ul className="divide-y rounded-lg border px-3">
            {comparison.map((item) => (
              <li key={item.eventId} className="min-w-0 py-3"><FillBar item={item} /></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: EventAnalytics }

function AnalyticsView({ eventId }: { eventId: number }) {
  const [state, setState] = useState<LoadState>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setState({ status: "loading" })
    api.eventAnalytics(eventId, controller.signal).then(({ analytics }) => {
      if (active) setState({ status: "ready", data: analytics })
    }).catch((cause: unknown) => {
      if (!active) return
      setState({
        status: "error",
        message: cause instanceof ApiError ? cause.message : "Couldn't load analytics. Please try again.",
      })
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [eventId, attempt])

  if (state.status === "loading") {
    return (
      <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading analytics…
      </div>
    )
  }
  if (state.status === "error") {
    return (
      <div className="space-y-3">
        <Alert variant="destructive"><AlertDescription>{state.message}</AlertDescription></Alert>
        <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
      </div>
    )
  }
  return (
    <>
      <AnalyticsContent data={state.data} />
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>Refresh analytics</Button>
      </div>
    </>
  )
}

export function AnalyticsDialog({ event }: { event: Event }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Analytics for ${event.title}`}>
          <BarChart3 className="h-4 w-4" aria-hidden="true" />
          Analytics
        </Button>
      </DialogTrigger>
      <DialogContent className="min-w-0 p-4 sm:max-w-2xl sm:p-6">
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle>Event analytics</DialogTitle>
          <DialogDescription className="break-words">{event.title}</DialogDescription>
        </DialogHeader>
        {open && <AnalyticsView key={event.id} eventId={event.id} />}
      </DialogContent>
    </Dialog>
  )
}
