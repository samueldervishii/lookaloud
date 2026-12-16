# glasses-mvp

A phone web app that simulates AI smart glasses. Tap the button and hear Claude describe what the camera sees, or ask a question about it.

The server runs on Linux. The app is made for Safari on iPhone and also works in Chrome on Android.

## Set up (once)

You need Node.js 22.18 or newer, a [Claude API key](https://platform.claude.com) and [ngrok](https://ngrok.com/download) with a free account.

```bash
npm ci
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

## Security

- The access token is the only thing that keeps strangers out, so use a long random one. The server warns at startup if it looks easy to guess. To lock out a lost phone, change it and restart.
- `DAILY_QUESTIONS` (200 by default) limits the cost per day for everyone together, and the ElevenLabs voice stops at 300 characters per allowed question. Both counts restart with the server, so also set spending limits in the Claude Console and on the ElevenLabs key.
- API keys stay on the server. Photos are sent to Anthropic and the answer text to ElevenLabs. The server doesn't store or log either.
- Traffic passes through ngrok, which handles the HTTPS connection.

## Using it

The switch at the top picks the mode. The phone remembers it.

- **Look** (default): one tap takes a photo, asks "What am I looking at?" and speaks the answer. It never uses the microphone.
- **Read**: one tap takes a photo and reads out the text in it, translated into English if needed. It never uses the microphone either.
- **Ask**: one tap takes a photo and listens to your question. It sends when you pause, or right away when you tap again.

| Button | A tap |
| --- | --- |
| Look / Read / Ask | starts |
| Listening | sends the question now |
| Thinking | cancels |
| Speaking | stops the audio |

If speech recognition is unavailable, blocked or hears nothing, a text box appears instead. Reloading the page starts a new conversation.

Timings: **speech** is how long it listened. **First token** and **first audio** are counted from the tap in Look and Read mode, and from the end of the question in Ask mode.

Speech is set to US English. Change `LANGUAGE` in `public/app.js` for another language.

### iPhone problems

- **No sound:** turn off silent mode and turn up the volume while it speaks.
- **Ask always shows the text box:** turn on Dictation in Settings > General > Keyboard, and allow the microphone for the site.
- **It asks for the camera every time:** open the page menu next to the address, then the website settings, and set Camera to Allow.
- **Use a normal Safari tab**, not a Home Screen icon, where speech recognition may be missing.

## API

Every `/api` request needs the header `Authorization: Bearer <ACCESS_TOKEN>`. The limit is 20 requests a minute per IP address, unless noted below.

### `POST /api/ask`

Send `multipart/form-data`:

- `image`: a JPEG, at most 2 MB
- `question`: text, at most 500 characters. Optional.
- `voice`: `1` if you will get the answer's sentences from `/api/speak`. The server then starts on them early. Optional.

Optional header `X-Session-Id`: any ID for the device or conversation. The last 5 turns are remembered per ID, until the server restarts.

```bash
curl -N http://localhost:3000/api/ask -H "Authorization: Bearer YOUR_TOKEN" -F "image=@photo.jpg" -F "question=What is this?"
```

The answer streams back as one JSON object per line:

```json
{"type":"text","text":"That's a "}
{"type":"text","text":"red mug."}
{"type":"done"}
```

If Claude fails, the last line is `{"type":"error","message":"..."}` instead of `done`. Requests rejected before reaching Claude get a 4xx status and `{"error":"..."}`.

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
| `src/server.ts` | Reads `.env` and starts the server |
| `src/app.ts` | Routes, token check, limits, streaming |
| `src/claude.ts` | System prompt, Claude call, error messages |
| `src/elevenlabs.ts` | Text to speech with ElevenLabs |
| `src/voice.ts` | Prepares the voice for each sentence early |
| `src/limits.ts` | Daily limits, and who counts as one visitor |
| `src/history.ts` | Last 5 turns per session, in memory |
| `public/app.js` | Camera, button and the question flow |
| `public/speech.js` | The `SpeechToText` and `TextToSpeech` interfaces and their versions |
| `public/sentences.js` | Splits the stream into sentences |

Photos are never written to disk, and only text is kept between turns.

**For the hardware later:** the ESP32-S3 can call `POST /api/ask` as it is. It can get the spoken answer from `POST /api/speak`. It has no browser speech recognition, so it will also need server-side speech-to-text.

```bash
npm test               # uses a fake Claude server, so no key or cost
npm run typecheck
```
