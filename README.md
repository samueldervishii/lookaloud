# glasses-mvp

A phone web app that simulates AI smart glasses. Tap the button, ask a question about what the camera sees, and hear Claude's answer.

## Set up (once)

You need Node.js 22.18 or newer, a [Claude API key](https://platform.claude.com) and a free [ngrok account](https://dashboard.ngrok.com/signup).

```powershell
npm.cmd install
Copy-Item .env.example .env        # skip if you already have .env, this overwrites it
winget install --id Ngrok.Ngrok -e
```

Fill in `.env`. `ACCESS_TOKEN` is a password you make up, at least 12 characters long.

Open a new terminal so it finds ngrok, then connect your account with the authtoken from the [ngrok dashboard](https://dashboard.ngrok.com/get-started/your-authtoken):

```powershell
ngrok config add-authtoken YOUR_NGROK_AUTHTOKEN
```

## Run

Terminal 1:

```powershell
npm.cmd start
```

Terminal 2, with the same port as `PORT` in `.env`:

```powershell
ngrok http 3000
```

On the phone, open the `https://` address ngrok prints in **Chrome**. Tap **Visit** on ngrok's notice, enter your `ACCESS_TOKEN`, and allow the camera. Chrome asks for the microphone the first time you tap **Ask**.

The camera and microphone only work over HTTPS, which is why ngrok is needed. ngrok's free plan keeps the same address between runs and allows 1 GB and 20,000 requests a month.

**While ngrok is running, your server is on the public internet.** The access token protects it, so keep it secret, and press Ctrl+C in both terminals when you're done.

## Using it

| Button | A tap |
| --- | --- |
| Ask | takes the photo and starts listening |
| Listening | stops listening and sends the question now |
| Thinking | cancels |
| Speaking | stops the audio |

If you say nothing, it asks "What am I looking at?". Reloading the page starts a new conversation.

Timings: **speech** is how long it listened. **First token** and **first audio** are both counted from the end of listening.

Speech is set to US English. Change `LANGUAGE` in `public/app.js` for another language.

## API

Every `/api` request needs the header `Authorization: Bearer <ACCESS_TOKEN>`. The limit is 20 requests a minute per IP address.

### `POST /api/ask`

Send `multipart/form-data`:

- `image`: a JPEG, at most 2 MB
- `question`: text, at most 500 characters. Optional.

Optional header `X-Session-Id`: any ID for the device or conversation. The last 5 turns are remembered per ID, until the server restarts.

```powershell
curl.exe -N http://localhost:3000/api/ask -H "Authorization: Bearer YOUR_TOKEN" -F "image=@photo.jpg" -F "question=What is this?"
```

The answer streams back as one JSON object per line:

```json
{"type":"text","text":"That's a "}
{"type":"text","text":"red mug."}
{"type":"done"}
```

If Claude fails, the last line is `{"type":"error","message":"..."}` instead of `done`. Requests rejected before reaching Claude get a 4xx status and `{"error":"..."}`.

### `GET /api/check`

Returns 204 if the token is right.

## Code

| File | What it does |
| --- | --- |
| `src/server.ts` | Reads `.env` and starts the server |
| `src/app.ts` | Routes, token check, limits, streaming |
| `src/claude.ts` | System prompt, Claude call, error messages |
| `src/history.ts` | Last 5 turns per session, in memory |
| `public/app.js` | Camera, button and the question flow |
| `public/speech.js` | The `SpeechToText` and `TextToSpeech` interfaces and their browser versions |
| `public/sentences.js` | Splits the stream into sentences |

Photos are never written to disk, and only text is kept between turns.

**For the hardware later:** the ESP32-S3 can call `POST /api/ask` as it is. It has no browser speech, so it will also need server-side speech-to-text and text-to-speech.

```powershell
npm.cmd test           # uses a fake Claude server, so no key or cost
npm.cmd run typecheck
```
