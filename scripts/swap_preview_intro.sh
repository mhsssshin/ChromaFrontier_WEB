#!/usr/bin/env bash
# Swaps the 1.1 s intro (static cover + 0.5 s crossfade) of an already-encoded preview video for a
# new cover image without re-recording the gameplay. The gameplay is taken from the source video
# starting at 1.1 s (where the old intro's crossfade has fully ended), so the result is 0.6 s
# shorter than the source and keeps the same H.264 High / yuv420p / 30 fps / no-audio spec.
# usage: scripts/swap_preview_intro.sh <cover.png> <src.mp4> <out.mp4> <W> <H>
set -euo pipefail
COVER=$1; SRC=$2; OUT=$3; W=$4; H=$5
mkdir -p "$(dirname "$OUT")"
ffmpeg -v error -y \
  -loop 1 -framerate 30 -t 1.1 -i "$COVER" \
  -i "$SRC" \
  -filter_complex "[1:v]trim=start=1.1,setpts=PTS-STARTPTS,scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p,fps=30[g];[0:v]scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p,fps=30[c];[c][g]xfade=transition=fade:duration=0.5:offset=0.6,format=yuv420p[v]" \
  -map "[v]" -an -c:v libx264 -profile:v high -preset medium -crf 18 -pix_fmt yuv420p -r 30 -movflags +faststart "$OUT"
