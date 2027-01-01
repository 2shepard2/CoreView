# The music feed (Music visualizer)

The Music visualizer draws live sound data. Studio gets it from a small
separate service, the music feed. One for **Music Assistant** is included
(`music-feed/`); the format below lets you write one for another system.

## With Music Assistant

Tested with Music Assistant 2.11, Studio in Docker and a Sonos speaker.

1. In `.env` set `MUSIC_FEED_URL=http://music-feed:8929`, then start both:
   `docker compose --profile music up -d --build`
   (use `--profile music` for later updates too).
2. In Music Assistant open Settings, Providers, **Sendspin**, show the advanced
   settings and add the address of your Docker host to **Manual IP addresses for
   discovery**, e.g. `192.168.1.50`. Port 8928 is assumed; if you changed
   `MUSIC_FEED_PORT`, enter `host:port`. Leave **Allow older Sendspin devices
   and apps** on.
3. A player called "CoreView Music Visualizer" appears. **Group it with the
   speaker** you listen to: it only gets the sound of its own group. Group them
   while nothing plays; joining in the middle of a song can interrupt it.
4. In Studio add the **Music visualizer** widget to a view and play a song from
   Music Assistant.

If the picture is early or late, change the widget's Timing. To see what
arrives while music plays:

    docker compose exec music-feed python -c "import urllib.request as u;print(u.urlopen('http://127.0.0.1:8929/status').read().decode())"

`connected` and `playing` should be true and `frames` should rise. If `frames`
stands still, the player isn't grouped with the speaker.

Good to know:
- Only songs **played through Music Assistant** can be drawn, not ones started
  from a speaker's own app or a voice assistant.
- Port 8928 has no password or encryption: keep it on your home network.
- The helper connects as an "older device". Music Assistant says that option
  will go away in a future version; the helper will need an update then.
- Home Assistant add-on: run the helper on any Docker machine, with port 8929
  published too, and enter `http://that-machine:8929` as `music_feed_url`.

## The format

- `GET /feed`: newline-delimited JSON, kept open. Lines are
  `{"state": {"connected", "playing", "track", "colors"}}`,
  `{"frames": [[at, level, [bands]], ...], "hits": [[at, strength, beat], ...]}`,
  `{"clear": true}` (skip or stop: forget what is queued) and `{"ping": 1}`
  at least every 20 seconds.
- `GET /art/<id>`: the current cover (JPEG, PNG or WebP); `<id>` is 24 hex
  digits, given in `track.art`.

`at` is wall-clock milliseconds for the moment the *speaker* plays that sound.
Send it a second or more ahead and keep both machines' clocks in sync. `level`,
`bands` (up to 64, low to high) and `strength` are 0-255; level and bands on a
dB scale where 0 is -60 dBFS. `beat` is 0 (a loud onset), 1 (beat), 2 (downbeat).
`track`: `title`, `artist`, `album`, `art`, `at` (when it is heard),
`startedAt`, `duration` (ms). `colors`: `primary`, `accent`, `on_dark`,
`background_dark` as `[r, g, b]`, or null.
