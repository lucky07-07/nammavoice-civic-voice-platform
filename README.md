<div align="center">
  <h1>NammaVoice</h1>
  <p><strong>Voice-first civic reporting for Bengaluru</strong></p>
  <p>ಕನ್ನಡ · తెలుగు · हिंदी · English</p>
  <p>
    <a href="https://nammavoice-bengaluru.vercel.app"><strong>Open the demo</strong></a> ·
    <a href="https://nammavoice-bengaluru.vercel.app/api/docs">API reference</a> ·
    <a href="#quick-start">Run locally</a>
  </p>
  <a href="https://nammavoice-bengaluru.vercel.app">
    <img src="docs/screenshot-homepage.jpg" alt="NammaVoice reporting screen with a microphone control and a 3D illustration of Vidhana Soudha" width="100%">
  </a>
</div>

Speak or type in Kannada, Telugu, Hindi, English, or a mix of them. NammaVoice routes the report to a department, checks for nearby duplicates, and gives you a ticket number you can use to hear or read its status.

> The NammaVoice Demo Bridge simulates submission, acknowledgement, and other administrative updates.

## Quick start

With Docker Compose installed, run the following command from the repository root.

```sh
docker compose up --build
```

Open [NammaVoice on port 3000](http://localhost:3000). The same server hosts the [API reference](http://localhost:3000/api/docs) and [health endpoint](http://localhost:3000/api/health).

1. In **report**, use the microphone or type “There is a pothole near Indiranagar BDA Complex.”
2. Keep the ticket number. Enter it in the tracker and select **track**.
3. Open **desk** to explore ten seeded Bengaluru reports, including two reports of the same Whitefield pothole about 18 metres apart.

The default setup runs without API keys. Text entry uses the built-in classifier. Voice input and playback can use browser speech features where available. Browser speech and map tiles may require internet access.

Run `docker compose down` to stop the app. The `civic-data` volume retains SQLite tickets and local attachments across restarts.

## Report and review

| Citizen reporting | Civic Desk |
| --- | --- |
| ![Citizen reporting screen with a code-mixed Telugu and English report and a Telugu reply](docs/screenshot-citizen.jpg) | ![Civic Desk with complaint statistics and a map of Bengaluru](docs/screenshot-admin.jpg) |
| File a report, attach photos or video, optionally share device location, and track a ticket by number. | Filter the ticket queue, see reports on a Leaflet map, review volume and backlog, merge duplicate reports, and advance ticket status. |

| Report category | Routed department |
| --- | --- |
| Pothole or road damage | Road infrastructure |
| Garbage overflow | Sanitation |
| Streetlight failure | Electrical |

Ticket status moves forward through `draft_created` → `submitted_successfully` → `acknowledgement_received` → `under_review` → `resolved`.

## How it works

```mermaid
flowchart LR
    A["Voice or text report"] --> B["FastAPI intake"]
    B --> C["Classify and clarify"]
    C --> D["Civic tools"]
    D --> E["SQLite or PostGIS"]
```

- **Speech and classification.** Bodhan handles transcription and speech synthesis when configured. The OpenRouter agent uses Gemma 4 by default. When providers are unavailable, the app surfaces the fallback and can use browser speech or a deterministic classifier. If the category or place is unclear, the intake asks for clarification before creating a ticket.
- **Location and ticket IDs.** The server generates ticket numbers and records coordinate provenance. It keeps the citizen’s wording for the place. GPS metadata from an attachment stays with the file.
- **Duplicate checks.** Reports in the same category within 30 metres are candidates by default. PostGIS uses `ST_DWithin` and SQLite uses Haversine distance. The desk operator chooses whether to merge a group, and each original ticket number remains trackable.
- **MCP tools.** The agent calls shared civic tools for categories, duplicate checks, ticket creation, and status lookup. The same tool layer also exposes desk queries and the `nammavoice://rules` resource over stdio. [MCP implementation](backend/app/mcp_server.py)

The React and TypeScript interface uses Leaflet for the map and a three.js model of Vidhana Soudha for the backdrop. FastAPI serves the API.

<details>
<summary><strong>Native development</strong></summary>

Run each block in a separate PowerShell terminal from the repository root. The Docker images use Python 3.13 and Node.js 22.

**Backend**

```powershell
Set-Location backend
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m app.seed
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

**Frontend**

```powershell
Set-Location frontend
npm ci
npm run dev
```

Open [the Vite app](http://localhost:5173). Vite proxies `/api` to port 8000. The backend also serves [Scalar docs](http://localhost:8000/docs) directly. To run the MCP server, use `.\.venv\Scripts\python.exe -m app.mcp_server` from `backend`. [Example MCP client configuration](.mcp.json.example)

</details>

<details>
<summary><strong>Configuration and deployment</strong></summary>

Use the [root env template](.env.example) for Compose or the [backend env template](backend/.env.example) for native development. Copy the relevant template to `.env` alongside it when you need optional configuration.

| Setting | Purpose |
| --- | --- |
| `BODHAN_API_KEY` | Shared speech key. `BODHAN_STT_API_KEY` and `BODHAN_TTS_API_KEY` override it per service. |
| `BODHAN_TTS_ENABLED` | Set to `false` for a transcription-only key to use browser playback. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Enable model-based intake and select a model. Defaults to `google/gemma-4-31b-it` when enabled. |
| `DATABASE_URL`, `DUPLICATE_RADIUS_METERS` | Configure native or hosted database and duplicate radius. Compose supplies its own SQLite database and uses the default radius. |
| `BLOB_READ_WRITE_TOKEN`, `MEDIA_ROOT` | Configure Vercel Blob or the local attachment directory. Export `MEDIA_ROOT` in your shell for native runs. Compose supplies its own media directory. |

The [hosted health endpoint](https://nammavoice-bengaluru.vercel.app/api/health) reports configured provider capabilities and storage. The hosted API is mounted at `/api`. Native FastAPI routes use the same paths without that prefix.

For a Vercel deployment, the project config builds the Vite frontend and routes API calls to [the serverless entry point](api/index.py). Without `DATABASE_URL`, the hosted demo uses per-instance SQLite and reseeds on cold starts. For durable ticket storage, apply [the PostGIS schema](backend/schema.sql), include the `psycopg[binary]` driver in the target runtime, and set `DATABASE_URL`. Configure Vercel Blob for durable attachments.

</details>

## Project files

| Path | What’s there |
| --- | --- |
| [`frontend/`](frontend/) | Citizen reporting, ticket tracking, Civic Desk, map, and 3D backdrop |
| [`backend/`](backend/) | API routes, speech services, intake agent, MCP tools, and storage |
| [`submission/`](submission/) | Hackathon materials, demo smoke test, and build scripts |

To verify a disposable Compose demo, run `python submission/scripts/smoke-compose.py --url http://localhost:3000` while it’s serving. The smoke test creates demo tickets. [Submission checklist](submission/SUBMISSION_CHECKLIST.md) · [Original hackathon code](submission/ORIGINAL_CODE.md)
