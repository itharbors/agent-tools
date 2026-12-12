---
name: media-ctl
description: >-
  Cross-platform screen recording audit trail, video keyframe extraction, media metadata inspection, and local offline TTS/STT via the media-ctl CLI.
  Use this skill to record video proof of desktop automation workflows, extract PNG keyframes from videos so vision models can watch them, or synthesize/transcribe speech locally.
---

# media-ctl — Screen Recording, Video Keyframes & Local Speech CLI

CLI: `media-ctl` (or `./bin/media-ctl` inside this skill directory).
Works across **macOS, Windows, and Linux** with zero external npm dependencies.

## Commands

```bash
# Check available local media backends (screencapture, ffmpeg, AVFoundation, TTS, Whisper)
media-ctl doctor --compact

# Record an audit video of an agent desktop workflow
media-ctl record start --name demo --out /tmp/demo.mov --max-seconds 60
# ... perform desktop / browser actions ...
media-ctl record stop --name demo

# Extract evenly spaced PNG keyframes so a vision LLM can inspect any video
media-ctl frames /tmp/demo.mov --out-dir /tmp/demo-frames --count 6

# Inspect audio/video duration, format & stream info
media-ctl info /tmp/demo.mov --compact

# Local Text-to-Speech (speak aloud or render directly to a .wav file!)
media-ctl speak "Deployment complete"
media-ctl speak "Hello world" --out /tmp/hello.wav

# Offline Speech-to-Text (via local whisper-cli / whisper / Windows Speech)
media-ctl transcribe /tmp/meeting.wav --lang zh
```
