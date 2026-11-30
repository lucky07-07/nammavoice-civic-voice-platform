"""Synthesize the narration, an original stereo score, and synchronized SRT."""
from __future__ import annotations

import argparse
import asyncio
import subprocess
import textwrap
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parents[1]
WORK = HERE / ".work"
RATE = 48_000
DURATION = 175
REGIONAL_AT = 42.45
CUES = [
    (1.0, 7.8, "A pothole on your way to work. A streetlight that goes dark."),
    (8.3, 16.1, "You know where it is. A form still asks you to find the right words and the right department."),
    (16.2, 22.5, "In Bengaluru, people move between languages in a single sentence."),
    (22.6, 26.35, "A reporting tool should listen the same way."),
    (26.7, 31.7, "This is NammaVoice. A city that listens."),
    (32.0, 39.6, "Speak in Kannada, Telugu, Hindi, English, or the mix you use every day."),
    (39.18, 42.39, "Here is a Kannada demo sample."),
    (49.7, 58.5, "In this capture, Bodhan Indic Transcribe turns the Kannada audio into text."),
    (58.48, 66.8, "NammaVoice recognizes a pothole, keeps the place as spoken, and routes it to road infrastructure."),
    (67.4, 74.7, "The app creates a civic ticket. The number lets you check it again."),
    (75.35, 84.57, "What if two people report the same pothole? NammaVoice looks for reports in the same category within thirty metres."),
    (84.8, 92.1, "These seeded Whitefield reports form a duplicate group in the actual Civic Desk."),
    (92.4, 99.8, "A person can confirm the match. Every citizen keeps their own ticket number."),
    (100.9, 111.7, "Enter that number in Voice Tracker for the current status. Where available, a browser voice can read it out."),
    (112.8, 124.5, "The Civic Desk brings tickets, filters, and located reports together. Administrative updates run through a simulated demo bridge."),
    (125.72, 134.88, "When cloud speech is unavailable, NammaVoice offers browser speech where supported, plus text input and written status."),
    (135.0, 141.58, "When Gemma is unavailable, a rules-based classifier can still create a supported report."),
    (141.68, 145.43, "The same civic tools read and write tickets through the API."),
    (145.5, 152.4, "For residents, a simple way to report a problem and see where it stands."),
    (152.8, 158.5, "For local civic teams, fewer overlapping reports to check by hand."),
    (158.58, 164.98, "We would start with resident associations and civic organisations in Bengaluru."),
    (165.45, 173.6, "NammaVoice. A city that listens. Try the demo, or explore the code."),
]

def run(*args):
    return subprocess.check_output(args, stderr=subprocess.PIPE)

def read_voice(path, speed=1.0):
    raw = run("ffmpeg", "-v", "error", "-i", str(path), "-af", f"atempo={speed}",
              "-ar", str(RATE), "-ac", "1", "-f", "f32le", "-")
    return np.frombuffer(raw, dtype="<f4")

def save_wav(path, signal):
    stereo = signal.ndim == 2
    data = np.rint(np.clip(signal, -1.0, 1.0) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as stream:
        stream.setnchannels(2 if stereo else 1)
        stream.setsampwidth(2)
        stream.setframerate(RATE)
        stream.writeframes(data.tobytes())

def timestamp(seconds):
    elapsed = round(seconds * 1000)
    hours, elapsed = divmod(elapsed, 3600_000)
    minutes, elapsed = divmod(elapsed, 60_000)
    seconds, millis = divmod(elapsed, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02},{millis:03}"

async def speech(voice):
    import edge_tts

    cues_dir = WORK / ("narration-" + voice)
    cues_dir.mkdir(parents=True, exist_ok=True)
    throttle = asyncio.Semaphore(3)
    async def phrase(index, cue):
        path = cues_dir / f"{index:02}.mp3"
        if path.exists() and path.stat().st_size > 1024:
            return path
        async with throttle:
            for attempt in range(3):
                try:
                    await edge_tts.Communicate(cue[2], voice, rate="-4%").save(str(path))
                    return path
                except Exception:
                    if path.exists():
                        path.unlink()
                    if attempt == 2:
                        raise
                    await asyncio.sleep(1 + attempt)
    return await asyncio.gather(*(phrase(i, cue) for i, cue in enumerate(CUES)))

def piper_speech(model):
    from piper import PiperVoice, SynthesisConfig

    voice = PiperVoice.load(model)
    cues_dir = WORK / "narration-piper"
    cues_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for index, (_, _, text) in enumerate(CUES):
        path = cues_dir / f"{index:02}.wav"
        with wave.open(str(path), "wb") as stream:
            voice.synthesize_wav(text, stream, syn_config=SynthesisConfig(length_scale=1.07))
        paths.append(path)
    return paths

def add_tone(track, start, length, midi, volume, pad=False, pan=0.0):
    onset = round(start * RATE)
    n = min(round(length * RATE), len(track) - onset)
    if n <= 0:
        return
    t = np.arange(n, dtype=np.float32) / RATE
    hz = 440 * 2 ** ((midi - 69) / 12)
    pulse = 2 * np.pi * hz * t
    if pad:
        envelope = np.minimum(t / 2.1, 1) * np.minimum((n / RATE - t) / 2.4, 1)
        envelope *= .73 + .27 * np.sin(t * 1.35 + midi) ** 2
        tone = (np.sin(pulse) + .24 * np.sin(pulse * 1.997) + .09 * np.sin(pulse * 3.006))
    else:
        envelope = np.minimum(t / .027, 1) * np.exp(-2.0 * t) * np.minimum((n / RATE - t) / .22, 1)
        tone = (np.sin(pulse) + .30 * np.sin(pulse * 2) + .11 * np.sin(pulse * 3.002))
    tone *= envelope * volume
    track[onset:onset+n, 0] += tone * (1 - pan * .5)
    track[onset:onset+n, 1] += tone * (1 + pan * .5)

def build_score():
    track = np.zeros((RATE * DURATION, 2), dtype=np.float32)
    chords = [
        (43, 50, 57, 62, 67), (45, 52, 59, 62, 64),
        (40, 47, 55, 59, 66), (38, 45, 52, 57, 66),
    ]
    for bar, start in enumerate(range(0, DURATION, 8)):
        chord = chords[bar % len(chords)]
        for index, note in enumerate(chord[:4]):
            add_tone(track, start + .25 * index, 9.0, note, .077 if index == 0 else .037, True, (index-2)*.22)
        rhythm = (1.1, 3.3, 5.0, 6.65) if 24 <= start < 145 else (1.6, 4.9, 6.8)
        for index, beat in enumerate(rhythm):
            note = chord[(index + 2) % len(chord)] + 12
            add_tone(track, start + beat, 2.35, note, .042, pan=.37*(-1)**index)
            add_tone(track, start + beat + .16, 1.6, note, .012, pan=-.43*(-1)**index)
    for onset, notes in [(25.2,(50,57,64,69)),(48.8,(55,59,67)),(75.0,(50,57,62)),(99.9,(52,59,64)),(164.8,(43,55,62,69,74))]:
        for i, note in enumerate(notes):
            add_tone(track, onset + i*.17, 2.8 + .4*i, note, .055, pan=(i-2)*.17)
    fade = np.linspace(1, 0, RATE * 4, dtype=np.float32)
    track[-len(fade):] *= fade[:,None]
    save_wav(WORK / "original-score.wav", track)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", default="en-IN-NeerjaNeural")
    parser.add_argument("--piper-model", type=Path)
    parser.add_argument("--regional", type=Path, default=WORK / "regional.wav")
    args = parser.parse_args()
    WORK.mkdir(exist_ok=True)
    paths = piper_speech(args.piper_model) if args.piper_model else asyncio.run(speech(args.voice))
    timeline = np.zeros(RATE * DURATION, dtype=np.float32)
    subtitles = []
    for (start, limit, text), path in zip(CUES, paths):
        voiced = read_voice(path)
        speed = max(1, len(voiced) / RATE / (limit - start))
        if speed > 1.42:
            raise RuntimeError(f"Spoken line too long for its edit at {start}: {speed:.2f}x")
        if speed > 1.005:
            voiced = read_voice(path, round(speed + .014, 4))
        offset = round(start * RATE)
        timeline[offset:offset + len(voiced)] = voiced
        subtitles.append((start, start + len(voiced) / RATE, text))
    sample = read_voice(args.regional)
    offset = round(REGIONAL_AT * RATE)
    regional_end = REGIONAL_AT + len(sample) / RATE
    if regional_end > 49.5:
        raise RuntimeError(f"Kannada audio ends at {regional_end:.2f}s. It overlaps the next cue.")
    timeline[offset:offset+len(sample)] = sample
    subtitles.append((REGIONAL_AT, regional_end, "[In Kannada] There is a large pothole on the road near Indiranagar BDA Complex."))
    save_wav(WORK / "speech.wav", timeline)
    build_score()
    blocks = []
    for start, end, text in sorted(subtitles):
        lines = textwrap.wrap(text, width=44, break_long_words=False, break_on_hyphens=False)
        if len(lines) == 3:
            lines = textwrap.wrap(text, width=49, break_long_words=False, break_on_hyphens=False)
        groups = [lines[index:index + 2] for index in range(0, len(lines), 2)]
        weights = [sum(len(line) for line in group) for group in groups]
        total_weight = sum(weights)
        duration = end - start
        offset = start
        for group, weight in zip(groups, weights):
            bound = offset + duration * weight / total_weight
            wrapped = "\n".join(group)
            blocks.append(f"{len(blocks) + 1}\n{timestamp(offset)} --> {timestamp(bound)}\n{wrapped}")
            offset = bound
    (HERE / "subtitles.srt").write_text("\n\n".join(blocks) + "\n", encoding="utf-8")
    print(f"Wrote {len(blocks)} cues, narration and original score. Kannada audio ends at {regional_end:.2f}s.")

if __name__ == "__main__":
    main()
