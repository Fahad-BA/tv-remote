<p align="center"><img src="banner.svg" alt="TV Remote - a web remote for your TV" width="100%"></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white" alt="Node.js 18+">
  <img src="https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white" alt="PWA installable">
  <img src="https://img.shields.io/badge/Android%20TV-ADB-3DDC84?logo=android&logoColor=white" alt="Android TV over ADB">
  <img src="https://img.shields.io/badge/Tuya-IR%20blaster-FF4800" alt="Tuya IR blaster">
  <a href="https://github.com/Fahad-BA/tv-remote/stargazers"><img src="https://img.shields.io/github/stars/Fahad-BA/tv-remote?style=flat" alt="GitHub stars"></a>
</p>

# TV Remote

A full-screen web remote for your TV that runs on your own server. Open it on your phone, enter a PIN once, and control the TV from anywhere on your network (or anywhere at all, if you expose it) - no app store, no vendor cloud account on the phone, no subscription.

It was built for one specific setup (an LG TV + a Xiaomi Android TV stick + a game console), but nothing in the code is tied to that house. Take it, change the constants, and it is yours.

## Features

- **PIN gate** - entered once, then a signed cookie keeps you in for 180 days. The PIN is never stored in plain text (salted SHA-256) and never committed to this repo.
- **Two control paths** - infrared for the TV itself, ADB for the Android TV stick (see *How it works*).
- **Real app launching** - YouTube, Prime Video, or any app on the stick, by package name. One tap powers the TV on, switches to the stick's input, and opens the app.
- **Console button** - one tap: TV on + the console's HDMI input.
- **Volume, the way it should be** - a horizontal drag slider (0-25) with a mute switch, +/- steppers (hold to repeat) and one-tap presets at 10 / 15 / 20 / 25.
- **D-pad, Home, Back** - sent to the stick over ADB, so menus behave exactly like the original remote.
- **Number pad** - hidden behind a toggle, for channels and PIN fields.
- **Installable PWA** - add it to the home screen and it runs as a standalone app: full-bleed, no scroll, no pinch-zoom, haptic ticks on press.
- **Live status bar** — stick connectivity, current input and the stick's real volume, polled from the server
- **Volume sync** — the server keeps the volume model; one tap re-calibrates it (down to the floor, then up to the shown level)
- **Scenes** — one tap: power + input + app + volume (Match / Cinema / YouTube presets)
- **On-screen keyboard** — type on your phone, the text lands on the TV over ADB
- **Batched commands** — rapid D-pad presses are grouped into a single request

## How it works

```
Phone browser --HTTPS--> Your server (Node.js) --+--> Tuya Cloud API --> IR blaster --> TV
                                                  |
                                                  +--> ADB over your LAN --> Android TV stick
```

The TV is controlled by **infrared**, because that is all most TVs accept. A cheap Tuya/Smart Life IR blaster sits in the room; the server talks to the **Tuya IoT Platform** cloud API through a small CLI (`tuya.py`, see below) and the blaster fires the learned remote codes: power, volume, mute, input, digits, menu.

That alone is not enough: a learned-remote template has no real "open YouTube" key, and its D-pad would drive the TV's own (empty) smart menu instead of the stick's. So everything that belongs to the **Android TV stick** - D-pad, Home, Back, and launching apps - goes over **ADB** (`input keyevent` and app starts), which is instant and exact.

One tap on "YouTube" therefore does three things in order: TV on (IR), input = the stick's HDMI (IR), launch the YouTube app (ADB).

## What you need

1. A **Tuya/Smart Life IR blaster** (the round puck kind) in the same room as the TV.
2. A **Tuya IoT Platform** developer project (the free trial tier is enough) linked to your Smart Life app account.
3. An **Android TV / Google TV stick or box** with developer options and **network debugging (ADB)** enabled.
4. A small always-on **server** (a Raspberry Pi is fine) running Node.js, reachable by your phone - directly, on your LAN, or through a tunnel/domain.
5. Android **platform-tools** (`adb`) installed on that server.

## Setup

### 1. Teach the blaster your TV remote
In the Smart Life app, add the IR blaster, then add your TV remote to it (pick the TV brand template, or learn the keys one by one). Test power and volume from the app.

### 2. Create the Tuya cloud project
On the [Tuya IoT Platform](https://platform.tuya.com), create a cloud project, link your Smart Life app account to it (App Account > Link), and note the project's **Access ID** and **Access Secret**. Subscribe the project to the device-control APIs.

### 3. Provide a `tuya.py` (or adapt the calls)
`remote-server.cjs` does not talk to Tuya directly. It shells out to a CLI with this exact contract:

```
python3 tuya.py on  <device>                      # power on
python3 tuya.py off <device>                      # power off
python3 tuya.py set <device> <key> <json-value>   # send one key
```

- `<device>` is the alias of the TV device on the blaster (this repo uses `tv`).
- `<key>` is a key from the learned remote template - `Power`, `Volume+`, `Volume-`, `Channel+`, `Channel-`, `Menu`, `0`-`9` - or the special code `option`, whose *value* unlocks extra commands the template itself does not list: `mute`, `input`, `hdmi1` ... `hdmi4`, `netflix`.
- The CLI must print `"success": true` in its output on success; the server checks for exactly that string.

Any implementation that satisfies this contract works - a small Python script using Tuya's signed OpenAPI (`/v1.0/infrareds/...` endpoints) is about 100 lines.

### 4. Enable ADB on the stick
Developer options > enable **Network debugging**. Note the stick's `IP:5555`. From the server, run `adb connect <ip>:5555` once and accept the authorization prompt on the TV screen (tick "always allow"). Set the `STICK` constant in `remote-server.cjs` to that address.

### 5. Create the PIN file
On the server, next to the static files, create `remote-tv.json` (chmod 600, **never commit it** - it is in `.gitignore`):

```json
{ "pinSalt": "any-random-string", "pinHash": "<sha256 hex of salt + PIN>" }
```

Generate the hash for PIN `1234` with salt `s3cret-salt`:

```
node -e "console.log(require('crypto').createHash('sha256').update('s3cret-salt'+'1234').digest('hex'))"
```

### 6. Mount the server block
`remote-server.cjs` is a block designed to sit inside a Node `http` server's request handler. It expects these helpers from the host file: `sign`, `verify` (HMAC sign/check for the cookie), `cookies(req)`, `send(res, status, type, body)`, `page(file)` (read a file from the app directory), `readJsonSafe`, and the constants `DIR` and `CONFIG`. Copy the static files (`remote.html`, `pin.html`, `remote-sw.js`, icons) next to it, then route a hostname or a path prefix to the block - the block serves clean URLs on a dedicated host (e.g. `remote.example.com`) and under `/remote` on a shared host.

### 7. Use it
Open the URL on your phone, enter the PIN, then **Add to Home Screen**. Done - it behaves like a native remote app.

## Make it yours

Everything personal is a one-line change:

| What | Where |
| --- | --- |
| Header title ("Fahad's TV") | `remote.html` |
| Stick address | `STICK` in `remote-server.cjs` |
| Which HDMI is the console / the stick | the `hdmi4` / `hdmi1` actions in `remote-server.cjs` and the grid buttons in `remote.html` |
| App tiles and their packages | `APPS` in `remote-server.cjs` (e.g. `com.google.android.youtube.tv`) + the tiles in `remote.html` |
| Volume range and presets | `MAXV` and the preset buttons in `remote.html` |
| The Thmanyah tile's icon | `app-thmanyah.png` - extracted from the real app; swap in your own app's icon the same way (`adb shell pm path <pkg>`, pull the APK, take the launcher icon) |

Do not need the channel rocker, the number pad, or an app tile? Delete the markup - the layout is flex and closes up on its own.

## Limitations (read before you rely on it)

- **Infrared is one-way.** The TV never reports its volume back, so the slider's level is a *tracked model*: the server counts the steps it sent. Use the physical remote and the model drifts until you re-sync it by dragging to a known point. This is a property of IR, not a bug.
- **Tuya trial quotas.** The free cloud tier rate-limits device calls; the volume slider therefore streams steps through a small queue instead of firing 25 calls at once.
- **ADB must stay on.** If the stick reboots or debugging gets disabled, navigation and app buttons stop until it is back. IR keeps working.
- **Keep the PIN file and your Tuya secret off Git.** Seriously. `.gitignore` covers the PIN file; your `tuya.py` credentials are yours to protect.

## Files

| File | What it is |
| --- | --- |
| `remote.html` | The remote itself - one self-contained page (markup, CSS, JS) |
| `pin.html` | The PIN entry page |
| `remote-server.cjs` | Server block: PIN auth, routes, Tuya + ADB dispatch |
| `remote-sw.js` | Service worker (offline shell + fast reloads) |
| `app-thmanyah.png` | A real app icon, extracted from the installed app (see above) |
| `remote-icon-*.png`, `remote-favicon.*` | PWA / home-screen icons |
| `make_icons.py`, `make_ico.py` | The scripts that generated the icons |

## License

MIT - see [LICENSE](LICENSE). Fork it, ship it, sell the house it controls; a shout-out is appreciated but not required.
