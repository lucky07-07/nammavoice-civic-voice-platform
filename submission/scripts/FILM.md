# Reproduce the launch film

Use a fresh local NammaVoice demo with the seeded dataset and a working `BODHAN_STT_API_KEY`. The Playwright recording uses the configured application to transcribe the Kannada sample, creates a ticket and merges one seeded duplicate cluster. Use a disposable local database for each recording.

From `submission/`, with FFmpeg and FFprobe on PATH:

```sh
npm ci
npx playwright install chromium
python -m pip install numpy edge-tts
mkdir .work
python -m edge_tts --voice kn-IN-SapnaNeural --text "ಇಂದಿರಾನಗರ ಬಿಡಿಎ ಕಾಂಪ್ಲೆಕ್ಸ್ ಹತ್ತಿರ ರಸ್ತೆಯಲ್ಲಿ ದೊಡ್ಡ ಗುಂಡಿ ಇದೆ." --write-media .work/regional.mp3
ffmpeg -i .work/regional.mp3 -ar 16000 -ac 1 -c:a pcm_s16le .work/regional.wav
ffmpeg -i .work/regional.wav -af "apad=pad_dur=3" -ar 16000 -ac 1 -c:a pcm_s16le .work/microphone.wav
node scripts/capture.mjs
python scripts/soundtrack.py
node scripts/render-film.mjs preview
node scripts/render-film.mjs render
python scripts/validate-film.py
```

The default `CAPTURE_URL` is `http://127.0.0.1:3000`, which uses the Compose proxy. For a native setup, set `CAPTURE_URL` to the frontend URL and `CAPTURE_API_ORIGIN` to the backend URL. The script records four views into `.work/capture/`.

- `report.webm` records actual microphone input, Bodhan transcription and a real demo ticket.
- `duplicates.webm` shows Whitefield seed tickets forming an actual cluster and records its review.
- `tracker.webm` looks up the new ticket.
- `desk.webm` shows the Civic Desk.

A native Kannada speaker can record the same sentence in place of synthesized regional audio. Use the same transcript and English translation, and keep the sample under seven seconds. The English caption reads “There is a large pothole on the road near Indiranagar BDA Complex.”

Remotion renders the picture and cover. FFmpeg mixes and masters the audio and picture, then embeds the English captions. FFprobe reports the final format, and the validation script decodes both streams and saves frames for inspection. Set `REMOTION_BROWSER_PATH` for custom Chromium, `REMOTION_CONCURRENCY` to adjust the number of render workers, or `NAMMAVOICE_CAPTURE_DIR` to use another capture folder. After a picture render, `node scripts/render-film.mjs master` repeats the audio master with the existing picture.
