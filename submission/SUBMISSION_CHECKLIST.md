# NammaVoice submission checklist

## GitHub and Docker

- [x] GitHub repository is public. The original history and source-line count are documented in [Original hackathon code](ORIGINAL_CODE.md).
- [x] Built a clean Docker Compose project with no root or backend `.env` and no provider credentials. Chromium showed the actual NammaVoice interface, microphone control, keyword fallback and Civic Desk at `http://localhost:3000`.
- [x] The Compose smoke test passed API routing and docs, explicit missing-key speech responses, ten labelled seeded tickets, the 30 m duplicate cluster, four concurrent ticket creations, ticket lookup and persistence across container recreation.
- [x] The local Vercel ASGI entry point passed startup, demo seeding, health and OpenAPI routing checks. The public URL returned HTTP 200 on 30 November 2026.
- [x] Real browser mic, WAV upload and Bodhan transcription were tested separately using a configured local STT key and a disposable SQLite database. The Kannada transcript generated a real draft ticket. The Desk merged two seeded reports, and the Tracker retrieved the new ticket.
- [x] Provider credentials and scratch databases are outside Git. The default Compose database and local attachments use a named volume. The new root and backend templates contain empty credential values.

From the repository root:

```sh
docker compose up --build
python submission/scripts/smoke-compose.py --url http://localhost:3000
```

The smoke script creates demo tickets. Use a disposable Compose project for a fresh seed test. The attachment upload round trip and PostgreSQL/PostGIS runtime were outside this SQLite test.

## Video package

- [x] FFprobe confirmed exactly 175.000 seconds, 1920 × 1080 at 30 fps, H.264 video and 48 kHz stereo AAC.
- [x] FFmpeg decoded all 5,250 frames and the full audio stream. Chromium playback and seeks passed, 16 final scene frames were inspected, and the embedded captions and 27 English SRT cues were verified.
- [x] English subtitles, thumbnail and YouTube metadata are prepared. The film uses English synthetic narration, a synthesized Kannada sample, real app footage and an original score.
- [ ] Manual YouTube upload is pending. The organizer accepts a public or unlisted YouTube URL.

[Film generation and validation](scripts/FILM.md)

## Pitch deck

- [x] Ten editable PowerPoint slides and a ten-page selectable-text PDF were generated. The PDF is within the organizer's 30-page and 10 MB limits.
- [x] All slides were rendered and inspected. PDF text and links were checked against the editable deck. Slide 4 shows a current screenshot of the public homepage and its clickable URL.
- [x] The organizer's four topics appear in the PDF text. Slides 2–4 cover problem and solution. Slide 5 covers addressable market and labels assumptions. Slides 6–7 cover third-party dependencies, pricing and availability. Slides 8–9 cover go-to-market and sustainability.

[Deck generator](scripts/build-deck.ps1) · [Deck verifier](scripts/verify-deck.py)

## Publish and submit

- [ ] The public Vercel deployment reported cloud STT, cloud TTS and model reasoning disabled at the time of verification. To enable the filmed voice path there, set `BODHAN_STT_API_KEY` for Production and deploy the updated code. Check [production health](https://nammavoice-bengaluru.vercel.app/api/health) and try a demo utterance after deployment.
- [ ] Submit the public repository URL, public or unlisted YouTube URL and pitch PDF in the organizer dashboard. The dashboard showed 30 November 2026 at 11:59 p.m. IST for the Round 2 cutoff when checked.

[Public repository](https://github.com/lucky07-07/nammavoice-civic-voice-platform) · [Live app](https://nammavoice-bengaluru.vercel.app) · [Organizer dashboard](https://hackos.scaler.com/wispr/dashboard.html)