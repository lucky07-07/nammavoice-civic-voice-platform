# NammaVoice

**Voice-first civic complaint intake for Bengaluru.** A citizen speaks in Kannada,
Telugu, Hindi, English or the code-mixed speech people actually use. NammaVoice
turns the utterance into a routed civic ticket, checks whether someone already
reported the same problem within 30 metres, and reads the status back out loud.

**Live:** <https://nammavoice-bengaluru.vercel.app> · API reference at
<https://nammavoice-bengaluru.vercel.app/api/docs>

![FastAPI](https://img.shields.io/badge/FastAPI-0.120-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)
![PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-336791?logo=postgresql&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-server-8b5cf6)
![Languages](https://img.shields.io/badge/languages-kn%20%C2%B7%20te%20%C2%B7%20hi%20%C2%B7%20en-b2543a)
![three.js](https://img.shields.io/badge/three.js-backdrop-44683d)

![The citizen side](docs/screenshot-citizen.jpg)

> Theme: public infrastructure and civic services.
>
> The page is set on paper, in a Lalbagh palette — lime-wash, leaf, gulmohar clay,
> jacaranda. Behind it stands **Vidhana Soudha**, modelled and rendered with
> three.js: the dome on its ringed drum, the portico, the wings and their corner
> pavilions. It is lit softly, tinted into the palette, masked so its edges
> dissolve into the paper, and given the lower right of the viewport so it is
> never behind a paragraph. It does not move — one render at mount, one more on
> resize — and three.js loads on its own chunk, after the interface is usable.

---

## What it gets right

| | |
| --- | --- |
| **Code-mixed speech** | Kannada, Telugu, Hindi and English, including sentences that switch mid-phrase. Language is detected from script first, then from romanised cue words |
| **Duplicate detection** | Same category within 30 m, via `ST_DWithin` on PostGIS or an identical Haversine predicate on SQLite |
| **Nothing invented** | Coordinates, landmarks, ticket ids and portal acknowledgements are all structurally impossible for the model to fabricate — see the table below |
| **Honest degradation** | When a speech or reasoning provider is down, the app keeps working and says exactly what it fell back to |
| **One tool layer, two surfaces** | The civic tools are an MCP server over stdio and the agent's in-process toolset |
| **Evidence, not just words** | A citizen can attach photos or video; any GPS tags in a file are recorded against the file, never applied to the ticket |
| **A desk that shows the shape of the work** | Tickets by category as a ring, an eight-month report-volume series, and the tickets that have waited longest |
| **Drawn, not decorated** | The backdrop is a three.js model of Vidhana Soudha, lit like late afternoon and given its own corner of the page; the interface is hairlines and type, with one accent and no emoji |
| **A map that carries data** | Colour is the category, radius the severity, resolved fades back and duplicates are hollow; the legend doubles as a live filter |

![The department desk](docs/screenshot-admin.jpg)

---

## What it does

**Citizen Voice App** — press the microphone, speak, and get a ticket.
Five states: ready, listening, transcribing, understanding, done. The agent
reply comes back in the language you spoke, the reasoning trace is shown rather
than hidden, and the Voice Tracker reads a ticket status back from its number.

**Admin Dashboard** — KPIs, filters by category, status and free text, an
interactive Leaflet map of every located ticket, a duplicate-cluster merger,
and forward-only status controls.

**Three categories, nothing else:**

| category | department |
| --- | --- |
| `pothole_road_damage` | `road_infrastructure` |
| `garbage_overflow` | `sanitation` |
| `streetlight_failure` | `electrical` |

**Five verified statuses:** `draft_created` → `submitted_successfully` →
`acknowledgement_received` → `under_review` → `resolved`. Status moves forward
only; a 409 is returned for anything else, because a citizen told "resolved"
must never later be shown "under review" with no explanation.

---

## The honesty rules, and where they are enforced

These are not prompt suggestions. Each one is enforced in code, so a model that
tries to break them fails rather than succeeds quietly.

| Rule | Where it is enforced |
| --- | --- |
| Never invent GPS coordinates | The model cannot pass `latitude`/`longitude`: `create_civic_complaint` is intercepted in `app/agent.py` and the server attaches device coordinates itself |
| A coordinate must say where it came from | `location_source` is required whenever coordinates exist — Pydantic validator in `app/schemas.py`, CHECK constraint `coordinates_have_provenance` in `schema.sql` |
| Never invent landmarks | `location_text` is a verbatim quotation of the citizen clause (`extract_place` in `app/agent.py`), never a composed address |
| Never invent ticket ids | Ticket ids are generated by `_next_ticket_id` in `app/mcp_server.py` |
| Never claim a portal acknowledged a ticket | Every ticket carries `NammaVoice Verified Demo Bridge (Simulated Administrative Updates)`, shown in the citizen UI, the dashboard and the API description |
| Only three categories | `StrEnum` in schemas, enum type plus `department_matches_category` CHECK in `schema.sql` |
| No silent fallbacks | When speech or the reasoning model is unavailable, the response says so in `notice`, the UI shows an amber pill, and the thinking trace carries the real error |

If the agent does not know the category or the place, it asks one short
question and files nothing. That is the intended behaviour, not a failure.

---

## Quick start

### Docker for judges

From the repository root, run:

```sh
docker compose up --build
```

Open [NammaVoice](http://localhost:3000). The [API reference](http://localhost:3000/api/docs) and [health endpoint](http://localhost:3000/api/health) use the same origin. The first boot loads ten labelled demo tickets, including two Whitefield pothole reports that the app groups using its 30 m rule.

Open **report** and use the microphone, or enter `There is a pothole near Indiranagar BDA Complex` using the text field. Keep the ticket number and select **track**, then switch to **desk** to see the map, tickets and duplicate cluster. The demo bridge simulates administrative updates in NammaVoice.

Compose uses an embedded SQLite database in the API container with a named volume for tickets and local attachments. Run `docker compose down` to stop it. The named volume keeps the data on the next launch.

The default starts without a `.env` file or API keys. Without Bodhan keys, voice input uses browser speech recognition where supported, and replies use browser text-to-speech. Browser speech may require internet access, a compatible browser and installed voices. Text entry and written status work without speech services. The app uses its deterministic classifier when OpenRouter is unavailable. Map tiles require internet access. To enable optional integrations, copy the root `.env.example` to `.env` and fill in the desired credentials.

### Native development


### 1. Backend

```powershell
cd nammavoice\backend
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env   # then fill in your keys
.\.venv\Scripts\python.exe -m app.seed
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

API reference (Scalar): <http://localhost:8000/docs> ·
Health and live capabilities: <http://localhost:8000/health>

#### 2. Frontend

```powershell
cd nammavoice\frontend
npm install
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` to port 8000, so no URL
configuration is needed in development.

---

## Configuration

All secrets live in `backend/.env`, which is git-ignored. `backend/.env.example`
lists every variable.

| Variable | Purpose |
| --- | --- |
| `BODHAN_API_KEY` | Shared Bodhan key. `BODHAN_STT_API_KEY` and `BODHAN_TTS_API_KEY` override it per service and fall back to it when unset |
| `BODHAN_STT_MODEL` / `BODHAN_TTS_MODEL` | `indic-transcribe` and `indic-speak` |
| `BODHAN_TTS_ENABLED` | Set `false` when your key is scoped to `indic-transcribe` only; replies are then spoken by the browser voice |
| `OPENROUTER_API_KEY` | Key for the reasoning agent |
| `OPENROUTER_MODEL` | Default `google/gemma-4-31b-it` (Gemma 4, thinking enabled) |
| `DATABASE_URL` | PostgreSQL + PostGIS URL. Leave blank for the SQLite fallback |
| `DUPLICATE_RADIUS_METERS` | Duplicate radius, default `30` |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob store token. Without it, attachments go to a local directory |
| `MEDIA_ROOT` | Overrides where local attachments are written |

`/health` and `/voice/capabilities` report which of these are actually live, so
the UI shows the real state instead of claiming every feature works.

---

## Architecture

```
Citizen speech
   │
   ├─ POST /voice/transcribe ─────► Bodhan indic-transcribe  (STT)
   │                                   └─ fallback: browser Web Speech API
   │
   ├─ POST /voice/chat ───────────► app/agent.py
   │      │                            ├─ OpenRouter, Gemma 4, thinking on
   │      │                            ├─ tools from app/mcp_server.py
   │      │                            └─ fallback: deterministic keyword classifier
   │      │
   │      ├─ find_duplicate_complaints  ─► 30 m ST_DWithin / Haversine
   │      └─ create_civic_complaint     ─► intercepted; server writes the row
   │
   └─ POST /voice/respond ────────► Bodhan indic-speak       (TTS)
                                       └─ fallback: browser speechSynthesis
```

### The MCP server

`backend/app/mcp_server.py` is one tool layer exposed twice: as a real MCP
server over stdio (`python -m app.mcp_server`), and in process to the agent.
Tools: `list_civic_categories`, `find_duplicate_complaints`,
`create_civic_complaint`, `get_complaint_status`, `list_recent_complaints`,
`list_duplicate_clusters`, plus a `nammavoice://rules` resource. The
citizen-facing agent gets only the first four.

### Wispr Flow is deliberately isolated

Wispr Flow (`https://api.wisprflow.ai/connect/mcp`, read-only OAuth) is an
**internal developer and team tool** for meeting notes and calendar queries. It
is documented in `.mcp.json.example` for use from your own editor or desktop
client. It is never connected to citizen conversations: the agent builds its
tool list from `AGENT_TOOL_NAMES` in `app/mcp_server.py` and from nothing else,
so a citizen utterance cannot reach a team calendar and team data cannot leak
into a civic ticket.

### Duplicate detection

Two reports are candidate duplicates when they share a category and sit within
30 m. On PostgreSQL the predicate is pushed into
`ST_DWithin(geography, geography, 30)` against a GiST index; on SQLite the same
predicate runs as a Haversine distance after a bounding-box prefilter, so the
result is identical either way. A report with no coordinates is never
clustered.

Clustering proposes; an administrator decides. Merging records who merged and
when, marks the others as duplicates of the chosen primary, and deletes
nothing — every citizen can still track the ticket they raised.

---

## Database

SQLite is the zero-setup default. For production use PostgreSQL with PostGIS:

```powershell
createdb nammavoice
psql -d nammavoice -f backend\schema.sql
# then set DATABASE_URL and install the driver
.\.venv\Scripts\python.exe -m pip install "psycopg[binary]"
```

`schema.sql` adds what the ORM cannot express: enum types, generated
`geography` columns, GiST indexes, the `department_matches_category` and
`coordinates_have_provenance` CHECK constraints, a `find_nearby_complaints`
function and a `complaint_dashboard` view that folds duplicates away.

---

## API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/complaints/{id}/media` | Attach a photo or video (max 4 per ticket) |
| GET | `/complaints/media/{media_id}` | Serve one attachment |
| GET | `/complaints/stats/volume` | Reports per month, open and resolved |
| POST | `/voice/transcribe` | Audio in, transcript out |
| POST | `/voice/chat` | Utterance in; draft, reply, thinking trace, and a ticket when enough is known |
| POST | `/voice/respond` | Reply text in, spoken audio out |
| GET | `/voice/capabilities` | What speech and reasoning are actually live |
| GET/POST | `/complaints` | List with filters; create directly |
| GET | `/complaints/stats` | Dashboard KPIs |
| GET | `/complaints/ticket/{ticket_id}` | Citizen lookup by ticket number |
| PATCH | `/complaints/{id}/status` | Advance to a verified status |
| GET | `/complaints/{id}/duplicates` | Nearby live tickets of the same category |
| GET | `/clusters`, `/clusters/{id}` | Duplicate clusters |
| POST | `/clusters/{id}/merge` | Confirm a cluster is one problem |
| GET | `/health`, `/platform-rules` | Capabilities and the enforced rules |

Requests are strict: unknown fields are rejected with 422 rather than ignored.

---

## Seed data

`python -m app.seed` writes ten Bengaluru demo tickets across the three
categories, four languages and all five statuses, spread over eight months so
the volume chart and the resolution rate have something real to describe. Two of them are reports of
the same Whitefield pothole about 18 m apart, which produces one duplicate
cluster through the ordinary 30 m rule rather than by hand. Every seeded row is
marked `location_source="seeded_demo_data"` so demo coordinates can never be
mistaken for a real device fix. `--reset` clears and reseeds.

---

## Layout

```
nammavoice/
├── backend/
│   ├── app/
│   │   ├── main.py            FastAPI app, Scalar docs at /docs, CORS
│   │   ├── config.py          Settings and key detection
│   │   ├── database.py        Engine, PostGIS probe, SQLite fallback
│   │   ├── models.py          Complaint and ComplaintCluster
│   │   ├── schemas.py         Strict Pydantic v2 schemas
│   │   ├── seed.py            Six demo tickets and one 30 m cluster
│   │   ├── mcp_server.py      MCP server and the shared civic tool layer
│   │   ├── agent.py           Gemma 4 tool loop and the fallback classifier
│   │   ├── services/
│   │   │   ├── bodhan_speech.py   indic-transcribe and indic-speak
│   │   │   ├── media.py           attachment storage and a small EXIF reader
│   │   │   └── clustering.py      30 m ST_DWithin / Haversine detector
│   │   └── routers/
│   │       ├── voice.py           transcribe, chat, respond
│   │       └── complaints.py      CRUD, status, cluster merge
│   ├── schema.sql             PostgreSQL + PostGIS DDL
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── App.tsx            Mode switcher and capability pills
│       ├── components/        CitizenVoiceApp, AdminDashboard, MapView
│       ├── lib/               api.ts (typed client), speech.ts (mic, fallbacks)
│       └── types.ts
├── .mcp.json.example
└── .gitignore
```

---

## Deploying

The repository deploys to Vercel as one project: the Vite build is served
statically and `api/index.py` runs the FastAPI app as a serverless function,
mounted at `/api` so routes match a local run exactly.

```powershell
vercel link
vercel env add BODHAN_API_KEY production
vercel env add OPENROUTER_API_KEY production
vercel --prod
```

**Attachments.** The deployed app stores them in Vercel Blob. Create a store
under the project's Storage tab (Hobby
includes 1 GB and 10 GB of transfer a month, and blocks rather than bills when
you exceed it). That sets `BLOB_READ_WRITE_TOKEN`, and uploads move to the
store automatically — written with `access="private"` and read back through
`/api/complaints/media/{id}`, because these are photographs of someone's
street, not public assets. Without the token the app writes to a local
directory, which on a serverless instance disappears when it recycles; the
endpoint then answers 410 and says so.

Every call in the Blob SDK is a coroutine, including `put_blob`. An
un-awaited put uploads nothing while the ticket still records the file as
stored, and only the read back reveals it — so `services/media.py` is async
throughout and the round trip is verified against the live store, not just
the 201.

Without `DATABASE_URL` the deployed app keeps SQLite in the platform temp
directory. That is per-instance and disappears when the instance is recycled,
so a cold start reseeds the demo tickets and `/api/health` reports
`"ephemeral": true`. Set `DATABASE_URL` to a PostgreSQL + PostGIS instance for
anything that must persist, and run `backend/schema.sql` against it first.

---

## Notes on the current environment

- The Bodhan key in use is scoped to `indic-transcribe`; `indic-speak` returns
  HTTP 403 `key_model_access_denied`. `BODHAN_TTS_ENABLED=false` is set
  accordingly and replies are spoken by the browser voice. Flip it to `true`
  when a TTS-capable key is available — no code change needed.
- A local build with a valid `BODHAN_STT_API_KEY` was verified from browser microphone to Bodhan transcription to a persisted Kannada ticket. The browser sends mono PCM WAV. Check the deployed `/api/health` for the configuration of the public instance.
- The OpenRouter key currently returns HTTP 401 `User not found`, so the
  deterministic keyword classifier is doing the reasoning. The response says so
  in `notice`, the header pill turns amber, and the thinking trace shows the
  real error. Replace the key and Gemma 4 takes over with no code change.
