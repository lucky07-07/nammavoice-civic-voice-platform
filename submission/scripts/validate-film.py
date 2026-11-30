import json
import re
import subprocess
from pathlib import Path

SUBMISSION = Path(__file__).resolve().parents[1]
PICTURE = SUBMISSION / "nammavoice-demo.mp4"
SUBTITLES = SUBMISSION / "subtitles.srt"
THUMBNAIL = SUBMISSION / "nammavoice-thumbnail.png"
WORK = SUBMISSION / ".work"
SCENES = (4, 12, 20, 31, 44, 52, 63, 71, 79, 88, 96, 108, 117, 137, 154, 171)

def run(*args):
    return subprocess.check_output(args, stderr=subprocess.PIPE, text=True)

def probe(path):
    return json.loads(run("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)))

def milliseconds(timestamp):
    hours, minutes, remainder = timestamp.split(":")
    seconds, millis = remainder.split(",")
    return ((int(hours) * 60 + int(minutes)) * 60 + int(seconds)) * 1000 + int(millis)

def main():
    film = probe(PICTURE)
    video = next(item for item in film["streams"] if item["codec_type"] == "video")
    audio = next(item for item in film["streams"] if item["codec_type"] == "audio")
    captions = next(item for item in film["streams"] if item["codec_type"] == "subtitle")
    assert (video["codec_name"], video["width"], video["height"], video["r_frame_rate"]) == ("h264", 1920, 1080, "30/1")
    assert video["pix_fmt"] in ("yuv420p", "yuvj420p") and int(video["nb_frames"]) == 5250
    if video["pix_fmt"] == "yuvj420p":
        assert video.get("color_range") == "pc"
    assert audio["codec_name"] == "aac" and audio["sample_rate"] == "48000" and audio["channels"] == 2
    assert captions["codec_name"] == "mov_text" and captions["tags"]["language"] == "eng"
    duration = float(film["format"]["duration"])
    assert abs(duration - 175) < .05
    thumbnail = probe(THUMBNAIL)["streams"][0]
    assert (thumbnail["codec_name"], thumbnail["width"], thumbnail["height"]) == ("png", 1280, 720)
    assert THUMBNAIL.stat().st_size < 2_000_000
    timings = re.findall(r"([\d:,]+) --> ([\d:,]+)", SUBTITLES.read_text(encoding="utf-8"))
    previous_end = 0
    for start, end in timings:
        start, end = milliseconds(start), milliseconds(end)
        assert previous_end <= start < end <= duration * 1000
        previous_end = end
    embedded = run("ffmpeg", "-v", "error", "-i", str(PICTURE), "-map", "0:s:0", "-f", "srt", "-")
    assert "There is a large pothole" in embedded and "Indiranagar BDA Complex." in embedded
    run("ffmpeg", "-hide_banner", "-v", "error", "-xerror", "-i", str(PICTURE),
        "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-")
    frames = WORK / "final-frames"
    frames.mkdir(parents=True, exist_ok=True)
    for second in SCENES:
        run("ffmpeg", "-v", "error", "-y", "-ss", str(second), "-i", str(PICTURE),
            "-vf", "scale=960:540", "-frames:v", "1", "-update", "1", str(frames / f"{second:03}.jpg"))
    print(f"Decoded {duration:.3f}s and all {video['nb_frames']} frames. H.264, 1920x1080, 30 fps, stereo AAC and {len(timings)} English cues.")
    print(f"PNG thumbnail: {THUMBNAIL.stat().st_size:,} bytes at 1280x720.")
    print(f"Saved {len(SCENES)} verification frames to {frames}.")

if __name__ == "__main__":
    main()
