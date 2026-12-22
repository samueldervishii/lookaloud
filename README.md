# Lookaloud

AI smart glasses, without the glasses. Lookaloud is a phone web app: tap the button and hear Claude describe what the camera sees, or ask a question about it.

- **Look, Read, Ask:** describes the scene, reads text aloud in English, or answers your spoken question
- **Friday:** a live display that locks onto objects and follows them while you move
- **Lab:** a 3D engine over the camera picture that you turn, zoom and take apart with your hands

You run it yourself, with your own API keys.

The server runs on Linux. The app is made for Safari on iPhone and also works in Chrome on Android.

## Set up (once)

You need Node.js 24, a [Claude API key](https://platform.claude.com) and [ngrok](https://ngrok.com/download) with a free account.

```bash
git clone https://github.com/samueldervishii/lookaloud.git
cd lookaloud
npm ci
npm run lab:setup            # Lab mode's 3D and hand tracking files, see below
cp -n .env.example .env      # -n keeps an existing .env
chmod 600 .env
ngrok config add-authtoken YOUR_NGROK_AUTHTOKEN
```

Fill in `.env`. `ACCESS_TOKEN` is a password you make up, at least 12 characters long.

For a better voice, add an [ElevenLabs](https://elevenlabs.io) API key and the ID of a voice from its Voice Library. Without them, the phone's own voice speaks. It also takes over if ElevenLabs fails, and the screen says why. Don't pick a "Default" voice: ElevenLabs removes those on December 31, 2026.

## Run

Terminal 1:

```bash
npm start
```

Terminal 2, with the same port as `PORT` in `.env`:

```bash
ngrok http 3000 --inspect=false
```

`--inspect=false` stops ngrok from keeping copies of your photos and access token in its local request viewer.

On the phone, open the `https://` address ngrok prints. Tap **Visit Site** on ngrok's notice, enter your `ACCESS_TOKEN`, and allow the camera. The camera and microphone only work over HTTPS, which is why ngrok is needed.

**While ngrok is running, your server is on the public internet.** Press Ctrl+C in both terminals when you're done.

## Run on Vercel instead

This gives the app a permanent `https://` address, without ngrok or your own computer. It's made to fit the free Hobby plan, which is for personal, non-commercial use.

1. Set spending limits in the Claude Console and on the ElevenLabs key first. Unlike with ngrok, the app is online all the time.
2. In Vercel, import this repository, or your fork of it, and add `ANTHROPIC_API_KEY`, `ACCESS_TOKEN` and the `ELEVENLABS_` settings from `.env.example` as environment variables. The server refuses an easy to guess `ACCESS_TOKEN` there.
3. In the project's Storage tab, create an Upstash Redis database on the free plan, in the same region as the project's functions. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
4. Redeploy. Until Redis is connected, the server refuses to start, because the limits wouldn't work without it.

From then on, every push to `master` goes live. If the app doesn't start, the project's logs say what's missing.

Going over the free plan's limits can pause everything in the Vercel account, not only this app.

## Security

To report a security problem, see [SECURITY.md](SECURITY.md).

- The access token is the only thing that keeps strangers out, so use a long random one. The server warns at startup if it looks easy to guess. To lock out a lost phone, change it and restart.
- `DAILY_QUESTIONS` (200 by default) limits the cost per day for everyone together, and the ElevenLabs voice stops at 300 characters per allowed question. On your own computer both counts restart with the server. On Vercel they're kept in Redis and reset at midnight UTC, and if Redis can't be reached, questions are refused. Also set spending limits in the Claude Console and on the ElevenLabs key.
- API keys stay on the server. Photos are sent to Anthropic and the answer text to ElevenLabs. The server doesn't store or log either. On Vercel, the visitor's IP address is kept in Redis for a minute, for the rate limit.
- Traffic passes through ngrok or Vercel, which handles the HTTPS connection.

## Using it

The switch at the top picks the mode. The phone remembers it.

- **Look** (default): one tap takes a photo, asks "What am I looking at?" and speaks the answer. It never uses the microphone.
- **Read**: one tap takes a photo and reads out the text in it, translated into English if needed. It never uses the microphone either.
- **Ask**: one tap takes a photo and listens to your question. It sends when you pause, or right away when you tap again.
- **Friday**: one tap scans what's in view. Brackets lock onto the 4 most relevant objects in the live picture and follow them while you move, and Friday comments on the scene. Her answer then shrinks to one line, and a tap on it shows it all again. Tap the button for a new scan. No microphone here either.

Claude finds the objects in one photo. From that moment the phone compares the live picture with it about 15 times per second and moves the boxes along, without asking Claude again. A box turns orange and fades when its object is lost, for example after turning the phone, moving very fast or walking around the object. Objects mostly hidden behind the answer or the buttons are skipped, and a label is left out if there's no room for it.

| Button | A tap |
| --- | --- |
| Look / Read / Ask / Scan | starts |
| Listening | sends the question now |
| Thinking / Scanning | cancels |
| Speaking | stops the audio |

If speech recognition is unavailable, blocked or hears nothing, a text box appears instead. Reloading the page starts a new conversation.

Timings: **speech** is how long it listened. **First token** and **first audio** are counted from the end of the question in Ask mode, and from the tap in the others.

Speech is set to US English. Change `LANGUAGE` in `public/app.js` for another language.

### Lab

Open `/lab` on the ngrok address. It's a separate page: a glowing 3D engine floats over the camera picture, and you move it with your hands behind the phone. Everything runs on the phone. No camera frames leave it and no API is called, so it needs no access token.

| Gesture | Does |
| --- | --- |
| Pinch and move one hand sideways | rotate |
| Pinch and move one hand away from the phone, or closer | zoom in, or out |
| Pinch with both hands, apart, then spread or close them | zoom |
| Open both hands and move them apart | take the engine apart, with labels |
| Open both hands and move them together | put it back together |
| Hold one open palm still for a second | take it apart or put it back |
| Touch: drag, pinch, double tap | rotate, zoom, take apart |

Tap **Start** once to allow the camera and motion. With motion allowed, the hologram stays roughly in place when the phone turns, and **Recenter** puts it in front of you again, fitted to the screen, at normal size, turned back and put together. Without motion it stays in the middle of the screen.

A one-hand pinch decides in its first moments whether it rotates or zooms, and keeps doing that until you let go. Two-hand gestures start only when both hands have been seen clearly, apart from each other, for a few frames, so a hand seen twice or a false detection can't zoom.

- `/lab?demo=1` replaces the camera with a dark background and pretend hands that follow the mouse, for testing on a computer. They go through the same tracking and gesture code as real hands. Drag to pinch and rotate, hold Space for an open palm, scroll to zoom with one hand, H for a second hand, W and S to move two hands apart or together (hold P to pinch them), R to recenter. The start screen and the **?** panel list them.
- `/lab?debug=1` shows frames per second, drawing and tracking time, where tracking runs and with which delegate, the gesture, the zoom and the number of hands, in the bottom corner. Tap it to fold it to one line. Both can be combined.

Hand tracking runs in a Web Worker on a copy of the camera picture 640 pixels on its long side, so it doesn't slow the drawing down. Where a worker can't run it, it runs on the page after each frame is drawn. The glow, zoom limits, gesture thresholds and starting view are in `public/lab/config.js`.

`npm run lab:setup` copies Three.js 0.188.0 and MediaPipe Tasks Vision 1.5.0 from `node_modules` into `public/lab/vendor/`, and downloads the hand model (8 MB) once, checking its SHA-256. Git ignores that folder. The server warns at startup if it's missing. On Vercel nothing runs this yet, so Lab works only through ngrok for now. Only `/lab` and its tracking worker may run WebAssembly: their CSP adds `'wasm-unsafe-eval'`.

### iPhone problems

- **No sound:** turn off silent mode and turn up the volume while it speaks.
- **Ask always shows the text box:** turn on Dictation in Settings > General > Keyboard, and allow the microphone for the site.
- **It asks for the camera every time:** open the page menu next to the address, then the website settings, and set Camera to Allow.
- **Use a normal Safari tab**, not a Home Screen icon, where speech recognition may be missing.

## API

Every `/api` request needs the header `Authorization: Bearer <ACCESS_TOKEN>`. The limit is 20 requests a minute per IP address, unless noted below.

### `POST /api/ask`

Send `multipart/form-data`:

- `image`: a JPEG, at most 1 MB
- `question`: text, at most 500 characters. Optional.
- `voice`: `1` if you will get the answer's sentences from `/api/speak`. The server then starts on them early. Optional.
- `history`: the earlier turns, oldest first, as JSON: `[{"question":"...","answer":"..."}]`. At most 5 turns, with answers of at most 4000 characters. Optional.
- `mode`: `friday` for a Friday scan, which counts as 2 questions towards the daily limit. Optional.

Optional header `X-Session-Id`: any ID for the device or conversation. Without `history`, the server remembers the last 5 turns per ID until it restarts. Don't rely on that on Vercel, where the next request may reach another copy of the server.

```bash
curl -N http://localhost:3000/api/ask -H "Authorization: Bearer YOUR_TOKEN" -F "image=@photo.jpg" -F "question=What is this?"
```

The answer streams back as one JSON object per line:

```json
{"type":"text","text":"That's a "}
{"type":"text","text":"red mug."}
{"type":"done"}
```

A Friday scan also sends these lines, in any order between the text. `box` is left, top, right and bottom in pixels of the photo, which must be at most 1024 pixels on its long side for this to be right. `text_done` means that only objects can still follow, and a `warning` with a `message` that the objects couldn't be found.

```json
{"type":"object","label":"Coffee mug","note":"white, half full","box":[342,217,529,408]}
{"type":"text_done"}
```

If Claude fails, the last line is `{"type":"error","message":"..."}` instead of `done`. Requests rejected before reaching Claude get a 4xx status, or 503 if Redis is down, and `{"error":"..."}`.

### `POST /api/speak`

Send JSON with `text`, at most 1000 characters, and the same `X-Session-Id` as the question. The answer is an MP3, or status 501 if ElevenLabs isn't set up. The limit is 80 requests a minute.

```bash
curl http://localhost:3000/api/speak -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" -d '{"text":"Hello"}' -o hello.mp3
```

### `GET /api/check`

Returns 204 if the token is right.

## Code

| File | What it does |
| --- | --- |
| `src/server.ts` | Reads `.env` and starts the server. Vercel starts this file too |
| `src/config.ts` | Checks the settings |
| `src/build-app.ts` | Routes, token check, limits, streaming |
| `src/claude.ts` | System prompt, Claude call, error messages |
| `src/elevenlabs.ts` | Text to speech with ElevenLabs |
| `src/locate.ts` | Finds objects and their positions for Friday |
| `src/voice.ts` | Prepares the voice for each sentence early |
| `src/limits.ts` | Daily limits, and who counts as one visitor |
| `src/redis.ts` | Talks to Upstash Redis |
| `src/history.ts` | Last 5 turns of clients that don't send `history`, in memory |
| `public/history.js` | Last 5 turns, kept on the phone |
| `public/app.js` | Camera, button and the question flow |
| `public/speech.js` | The `SpeechToText` and `TextToSpeech` interfaces and their versions |
| `public/hud.js` | Draws Friday's display over the camera |
| `public/layout.js` | Picks the objects to show and places their labels |
| `public/tracker.js` | Follows objects from frame to frame |
| `public/sentences.js` | Splits the stream into sentences |
| `public/lab/main.js` | Lab: Start, camera, motion, the tracking and drawing loops, touch, demo and debug |
| `public/lab/scene.js` | Lab's renderer, camera, labels, and turning with the phone |
| `public/lab/engine.js` | The engine, built from simple shapes, and its animation |
| `public/lab/config.js` | Lab's glow, zoom limits, gesture thresholds and starting view |
| `public/lab/view.js` | Where the engine is turned, its zoom, and the size that fits the screen |
| `public/lab/hand-tracker.js`, `tracker-worker.js` | MediaPipe hand tracking in a worker or on the page, GPU with CPU fallback |
| `public/lab/hands.js` | Which hand is which, smoothing, and hands lost for a moment |
| `public/lab/gestures.js` | Pinch, rotate, zoom, explode and palm hold |
| `public/lab/touch.js` | The touch fallback |
| `public/lab/cover.js` | Maps the video onto the screen like object-fit: cover |
| `public/lab/one-euro.js`, `hand-shape.js`, `orientation.js`, `fake-hand.js` | Smoothing filter, hand measures, phone rotation, pretend hands |
| `scripts/lab-assets.ts` | `npm run lab:setup` |

Photos are never written to disk, and only text is kept between turns.

**For the hardware later:** the ESP32-S3 can call `POST /api/ask` as it is. It can get the spoken answer from `POST /api/speak`. It has no browser speech recognition, so it will also need server-side speech-to-text.

```bash
npm test               # needs npm run lab:setup once. Uses a fake Claude server, so no key or cost
npm run typecheck
npm run lint           # checks style and common mistakes
npm run format         # fixes the style
```

## Versions

Lookaloud uses [Semantic Versioning](https://semver.org). What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

| Number | Goes up for | Example |
| --- | --- | --- |
| Patch, 0.5.0 to 0.5.1 | fixes that add nothing new | a gesture that didn't register |
| Minor, 0.5.0 to 0.6.0 | something new. Before 1.0.0, also changes that break something | a new mode |
| Major, 0.x to 1.0.0 | the first stable version, and after that every change that breaks the API or an existing setup | a renamed setting in `.env` |

Changes that don't affect the app, such as a typo in the README, don't need a new version. They wait under Unreleased if they're worth mentioning.

To release: run `npm version <patch|minor|major> --no-git-tag-version`, add the version and its link to the changelog, commit, and tag the commit `v0.5.1`, for example.

## License

[MIT](LICENSE). Three.js (MIT) and MediaPipe (Apache 2.0) keep their own licenses.
