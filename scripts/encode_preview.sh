#!/usr/bin/env bash
# Encodes recorded frames into a CrazyGames preview video: static cover as the opening frame,
# 0.5s crossfade into 30fps gameplay, H.264 yuv420p, no audio track, faststart.
# usage: scripts/encode_preview.sh <cover.png> <frames_dir> <out.mp4> <W> <H>
set -euo pipefail
COVER=$1; FR=$2; OUT=$3; W=$4; H=$5
mkdir -p "$(dirname "$OUT")"
ffmpeg -v error -y \
  -loop 1 -framerate 30 -t 1.1 -i "$COVER" \
  -framerate 30 -pattern_type glob -i "$FR/f_*.png" \
  -filter_complex "[0:v]scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p,fps=30[c];[1:v]scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p,fps=30[g];[c][g]xfade=transition=fade:duration=0.5:offset=0.6,format=yuv420p[v]" \
  -map "[v]" -an -c:v libx264 -profile:v high -preset medium -crf 18 -pix_fmt yuv420p -r 30 -movflags +faststart "$OUT"
