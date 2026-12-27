# Studio alarm album — six original pieces

These pieces were hand-composed specifically for XrapaNet's wake-up alarm.
No pre-existing songs, Apple alarm melodies, or user recordings are included.
All six are optional additions; the previous built-in choices, default setting
and custom-file choice remain available. No music service or download is
required on the device.

| ID                | Original title                   | Genre                  |
| ----------------- | -------------------------------- | ---------------------- |
| studio-firstlight | Стеклянный рассвет · Glass Dawn  | Cinematic piano        |
| studio-cedar      | Cedar Terrace                    | Melodic house          |
| studio-neon       | Neon Raft                        | Synthwave / electro    |
| studio-sunlit     | Sunlit Courtyard                 | Acoustic indie / bossa |
| studio-city       | City Spark                       | City jazz / groove     |
| studio-chamber    | Утро у причала · Harbour Morning | Chamber / acoustic     |

The adjacent `song.json` files are original editable written scores, and
`compose.py` files document the authored notes, arrangements and mix settings
where available. Optional creative association and brief are retained for further
revision. No sampled bank, individual samples, raw stems, WAV masters, user
audio or QA folder contents are distributed here. The exact score SHA-256 and
source rendered WAV SHA-256 are in the pinned album manifest
`public/audio/alarm/manifest.json`.

## Rendering and packaging

Created with the music-production skill (MIT), using FluidSynth 2.6.4 and
the MIT MuseScore MS Basic SoundFont for sampled instruments, alongside the
skill's built-in synthesizer and drum engine where specified. The
[MS Basic license and attribution notice](MS-Basic-LICENSE.txt) is preserved as text (trailing whitespace normalized), including the FluidR3
contributors. The SoundFont itself is not
bundled. No Surge XT or external copyrighted recordings were used.

Each app asset is an original loop rendered in stereo. Local FFmpeg 9
libmp3lame encoding (VBR q2, Xing gapless metadata, 48 kHz stereo) applied
a modest -1.5 dB input trim to provide lossy codec headroom. The gapless
decoded frame count was verified against the lossless source for all six;
peak, seam difference, original-to-decoded correlation, exact byte count
and SHA-256 are stored in the manifest. Actual cross-platform browser
decode parity still needs device verification.

```sh
ffmpeg -v error -nostdin -n -i loop.wav -map_metadata -1 \
  -af volume=-1.5dB -ar 48000 -ac 2 -c:a libmp3lame -q:a 2 \
  -write_xing 1 studio-track.mp3
```

The app imports pinned manifest metadata at build time. Loading is same-origin,
size-bounded, SHA-256-checked and limited to a short timeout. Decoded duration,
channel count, sample finiteness and levels must match the expected loop.
Anything missing, corrupt, padded, silent or unsupported uses its documented
local procedural fallback, rather than losing the alarm. This does not claim
that every WebView implements gapless MP3 decoding; final native QA must verify.
