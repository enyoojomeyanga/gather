import type {
  Attendee,
  Event,
  EventAnalytics,
  EventInput,
  EventSort,
  EventStatus,
  FieldErrors,
  LabMessage,
  MyRegistration,
  Organizer,
  Participant,
  SignupInput,
  TeamCounts,
  TeamId,
  SortOrder,
} from "./types"

export class ApiError extends Error {
  status: number
  fields: FieldErrors

  constructor(message: string, status: number, fields: FieldErrors = {}) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.fields = fields
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response

  try {
    response = await fetch(path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
    })
  } catch {
    throw new ApiError(
      "Can't reach the server. Check that it's running, then try again.",
      0,
    )
  }

  const data = (await response.json().catch(() => null)) as
    | { message?: string; fields?: FieldErrors }
    | null

  if (!response.ok) {
    throw new ApiError(
      data?.message ?? "Something went wrong. Please try again.",
      response.status,
      data?.fields ?? {},
    )
  }

  return data as T
}

export const api = {
  listEvents: (
    includePast = false,
    sort?: { sort: EventSort; order: SortOrder },
  ) => {
    const params = new URLSearchParams()
    if (includePast) params.set("includePast", "true")
    if (sort) {
      params.set("sort", sort.sort)
      params.set("order", sort.order)
    }
    const query = params.toString()
    return request<{ events: Event[] }>(`/api/events${query ? `?${query}` : ""}`)
  },

  getEvent: (id: number) => request<{ event: Event }>(`/api/events/${id}`),

  register: (id: number, input: { name: string; email: string }) =>
    request<{
      registration: Attendee
      seatsRemaining: number
      alreadyRegistered: boolean
    }>(`/api/events/${id}/registrations`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  session: () =>
    request<{ authenticated: boolean; organizer: Organizer | null }>(
      "/api/auth/session",
    ),

  signup: (input: SignupInput) =>
    request<{ authenticated: boolean; organizer: Organizer }>(
      "/api/auth/signup",
      { method: "POST", body: JSON.stringify(input) },
    ),

  login: (input: { email: string; password: string }) =>
    request<{ authenticated: boolean; organizer: Organizer }>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify(input) },
    ),

  forgotPassword: (email: string) =>
    request<{ sent: boolean; message: string; digits: number }>(
      "/api/auth/forgot-password",
      { method: "POST", body: JSON.stringify({ email }) },
    ),

  resetPassword: (input: { email: string; code: string; password: string }) =>
    request<{ reset: boolean }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateProfile: (input: { id: number; name: string; email: string }) =>
    request<{ organizer: Organizer }>("/api/account/profile", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  myRegistrations: () =>
    request<{ registrations: MyRegistration[] }>("/api/account/registrations"),

  createMailbox: () =>
    request<{ address: string; key: string }>("/api/lab/mailboxes", {
      method: "POST",
    }),

  mailbox: (key: string) =>
    request<{ address: string; messages: LabMessage[]; domain: string }>(
      "/api/lab/mailboxes/messages",
      { headers: { "X-Mailbox-Key": key } },
    ),

  attendeesExportUrl: (id: number) =>
    `/api/organizer/events/${id}/attendees/export?eventId=${id}&format=csv`,

  logout: () =>
    request<{ authenticated: boolean }>("/api/auth/logout", { method: "POST" }),

  myParticipant: () =>
    request<{ participant: Participant | null }>("/api/participants/me"),

  saveParticipant: (input: { name: string; team: TeamId }) =>
    request<{ participant: Participant }>("/api/participants", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateParticipant: (input: { name: string; team: TeamId }) =>
    request<{ participant: Participant }>("/api/participants/me", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  teamStats: () =>
    request<{ counts: TeamCounts }>("/api/participants/stats"),

  config: () => request<{ hardened: boolean }>("/api/config"),

  organizerEvents: () =>
    request<{ events: Event[] }>("/api/organizer/events"),

  organizerParticipants: () =>
    request<{ participants: Participant[]; counts: TeamCounts }>(
      "/api/organizer/participants",
    ),

  createEvent: (input: EventInput) =>
    request<{ event: Event }>("/api/organizer/events", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateEvent: (id: number, input: EventInput) =>
    request<{ event: Event }>(`/api/organizer/events/${id}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  setEventStatus: (id: number, status: EventStatus) =>
    request<{ event: Event }>(`/api/organizer/events/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  duplicateEvent: (id: number) =>
    request<{ event: Event }>(`/api/organizer/events/${id}/duplicate`, {
      method: "POST",
    }),

  deleteEvent: (id: number) =>
    request<{ deleted: boolean; alreadyGone: boolean }>(
      `/api/organizer/events/${id}`,
      { method: "DELETE" },
    ),

  eventAnalytics: (id: number, signal?: AbortSignal) =>
    request<{ analytics: EventAnalytics }>(
      `/api/organizer/events/${id}/analytics`,
      { signal },
    ),

  attendees: (id: number) =>
    request<{ event: Event; attendees: Attendee[] }>(
      `/api/organizer/events/${id}/attendees`,
    ),
}
