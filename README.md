<div align="center">

<img src="docs/banner.svg" alt="PTT-Radio — open-source push-to-talk over WebRTC" width="100%"/>

<br/>
<br/>

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square&labelColor=070e07&color=22c55e)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-22c55e?style=flat-square&logo=node.js&logoColor=22c55e&labelColor=070e07)](https://nodejs.org)
[![React](https://img.shields.io/badge/React-18-22c55e?style=flat-square&logo=react&logoColor=22c55e&labelColor=070e07)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-7-22c55e?style=flat-square&logo=vite&logoColor=22c55e&labelColor=070e07)](https://vitejs.dev)
[![WebRTC](https://img.shields.io/badge/WebRTC-P2P-22c55e?style=flat-square&logo=webrtc&logoColor=22c55e&labelColor=070e07)](https://webrtc.org)
[![Codec](https://img.shields.io/badge/Codec-Opus_48kHz-22c55e?style=flat-square&labelColor=070e07&color=22c55e)](https://opus-codec.org)
[![Encrypted](https://img.shields.io/badge/Encrypted-SRTP-22c55e?style=flat-square&labelColor=070e07&color=22c55e)](https://datatracker.ietf.org/doc/html/rfc3711)
[![Transport](https://img.shields.io/badge/Transport-WebSocket_%2B_UDP-22c55e?style=flat-square&labelColor=070e07&color=22c55e)](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
[![Docker](https://img.shields.io/badge/Docker-ready-22c55e?style=flat-square&logo=docker&logoColor=22c55e&labelColor=070e07)](docker-compose.yml)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-22c55e?style=flat-square&labelColor=070e07&color=22c55e)](#contributing)

</div>

---

# PTT-Radio

**Open-source push-to-talk voice communication over WebRTC.**

Hold a button (or a key) to talk. Release to stop. Everyone on the same channel hears you live. Audio travels directly between browsers over encrypted WebRTC (Opus/SRTP). A small signaling server introduces peers and decides who may talk. It never touches audio.

```
  ┌───────── Machine A ──────────┐      ┌───────── Machine B ──────────┐
  │  Browser  →  PTT-Radio UI    │      │    PTT-Radio UI  ←  Browser  │
  │  [HOLD PTT]  Opus 48kHz      │      │     Opus 48kHz  [PLAYS AUDIO]│
  └──────────┬───────────────────┘      └───────────────┬──────────────┘
             │   WebRTC P2P (SRTP/UDP)                  │
             └──────────────────────────────────────────┘
                     ↕ signaling + floor control ↕
                   ┌───────────────────────────┐
                   │   PTT-Radio Signal Server │
                   └───────────────────────────┘
```

---

## Features

- **Real half-duplex**: the server grants the channel to one talker at a time. Everyone else gets a busy tone.
- **Mic off means off**: no audio packets leave your machine unless you hold the channel
- **One-click start**: POWER ON opens the mic and joins. No server address to type.
- **Channels 1–99** in every room, tuned from the display like a handheld
- **Private channels**: add a key, and only people with the same key can find you
- **Invite links** that carry the room, channel and key
- **Callsigns**, and a live view of who is talking
- **Replay** the last message you received
- **Hold or toggle** to talk, with any hotkey, mouse or touch
- **[Desktop app](#desktop-app)** with a talk key that works in any window
- **Stuck-key protection**: releases when the window loses focus, and after a time limit
- **Automatic reconnection** after network or server interruptions
- **Link quality** measured per peer, with a marker for relayed connections
- **TURN support** for networks that block direct connections
- **Microphone and speaker selection**, mic gain that reaches your listeners, and radio tones

---
<img src="docs/ptt-radio-desktop.png" alt="PTT-Radio — open-source push-to-talk over WebRTC" width="100%"/>
## Getting started

One machine runs the server. Everyone else just opens a web page, or uses the [desktop app](#desktop-app).

| I want to talk… | Go to |
|---|---|
| between two windows, to try it out | [Step 1](#step-1-run-it) |
| between machines and phones in my home or office | [Step 2](#step-2-use-it-on-your-own-network) |
| to people somewhere else | [Step 3](#step-3-reach-people-outside-your-network) |

### Step 1: Run it

1. Install [Docker](https://docs.docker.com/get-docker/) with Compose 2.24 or newer. Check with `docker compose version`.
2. Download and start PTT-Radio:

   ```bash
   git clone https://github.com/david-spies/ptt-radio.git
   cd ptt-radio
   docker compose up --build -d
   ```

3. Open **http://localhost:8080** in a browser (not in the terminal).
4. Click **POWER ON** and allow the microphone. The display shows **ONLINE**.
5. Open a second window at the same address and power it on. Each window now lists the other under **ON THIS CHANNEL**.
6. Hold **Space**, or the round button, and talk. Release to stop. Use headphones, or the speaker will feed the microphone.

No configuration file is needed. The server keeps running after a reboot, as long as Docker starts with the machine. Stop it with `docker compose down`.

### Step 2: Use it on your own network

Browsers only allow the microphone on `localhost` or over HTTPS, so other devices connect to port **8443** with `https://`.

1. On the machine running the server, find its network address:

   ```bash
   hostname -I | awk '{print $1}'      # Linux, for example 192.168.1.20
   ```

   On macOS use `ipconfig getifaddr en0`. On Windows use `ipconfig` and read the IPv4 address. Ignore addresses starting with `172.`, which usually belong to Docker. You do not need your public IP.

2. Put that address in the server's certificate. Use **your** address here:

   ```bash
   echo "TLS_HOSTS=192.168.1.20" > .env
   docker compose down -v      # removes the old certificate, nothing else
   docker compose up -d
   ```

3. On each other device, on the same network, open `https://192.168.1.20:8443`.
4. The browser warns once, because the certificate is your own and not from a public authority. Continue past it:
   - **Chrome, Edge:** Advanced → Proceed
   - **Firefox:** Advanced → Accept the Risk and Continue
   - **Safari, iPhone, iPad:** Show Details → visit this website
5. Click **POWER ON** and allow the microphone.

Everyone starts in room `alpha-1` on channel 1, so they hear each other right away. Set a **callsign** under **CFG** so others see a name. To invite someone, open the `https://` address yourself and click **INVITE**: a link copied from `localhost` only works on that one machine.

Your router may hand the server a new address one day. Reserve its address in the router's settings to avoid that.

### Step 3: Reach people outside your network

Your public IP address alone is not enough: home routers block incoming connections, and many providers share one address between customers. Pick one of these instead.

| | A: Private network | B: Public link from home | C: Cloud server |
|---|---|---|---|
| Good for | Family, a small team | Guests, with nothing to install | A permanent service |
| Others install | Tailscale | Nothing | Nothing |
| You need | A free Tailscale account | A free Tailscale account | A server and a domain name |
| Your machine must stay on | Yes | Yes | No |
| Certificate warning | None | None | None |

#### A: Private network with Tailscale

[Tailscale](https://tailscale.com) joins devices into one private network, wherever they are.

1. Install Tailscale on the machine running PTT-Radio, and on every device that should join. Sign them in to the same Tailscale network, inviting other people to yours.
2. On the PTT-Radio machine:

   ```bash
   sudo tailscale serve --bg 8080
   ```

   The first time, it may ask you to enable HTTPS for your network. Follow the link it prints.
3. It prints an address like `https://my-machine.tail1234.ts.net`. Open that on every device, and on the PTT-Radio machine too, so that **INVITE** copies a link that works for everyone.

It keeps running after a reboot. Turn it off with `sudo tailscale serve reset`.

#### B: Public link from home with Tailscale Funnel

Only your machine needs Tailscale. Anyone with the link can open the page, so use a private key.

1. Install Tailscale on the machine running PTT-Radio, then:

   ```bash
   sudo tailscale serve reset          # only if you used option A before
   sudo tailscale funnel --bg 8080
   ```

   Approve the prompt if it asks to enable HTTPS and Funnel. A new address can take up to 10 minutes to work.
2. Open the address it prints. In **CFG**, set a long **private key**.
3. Click **INVITE** and send the link. It includes the key.

Turn it off with `sudo tailscale funnel reset`. Funnel only carries the page and the introductions. Audio still goes directly between the browsers, and some networks, mobile ones especially, block that. If people see each other but stay on "linking", you need a relay, which is part of option C.

#### C: Cloud server

These steps are for a small Ubuntu server with Docker, a public IP, and a domain name. `radio.example.com` stands for your own name throughout.

1. Create a DNS **A record** pointing `radio.example.com` to the server's public IP.
2. In the provider's firewall, allow: TCP **80** and **443**, TCP and UDP **3478**, and UDP **49160–49200**. Leave 8080 and 8443 closed.
3. On the server, start PTT-Radio as in [Step 1](#step-1-run-it).
4. Install [Caddy](https://caddyserver.com), which gets a real certificate by itself:

   ```bash
   sudo apt install caddy
   ```

   Replace `/etc/caddy/Caddyfile` with this, then run `sudo systemctl reload caddy`:

   ```
   radio.example.com {
       reverse_proxy localhost:8080
   }
   ```

5. Add a relay for people on strict networks. Create a secret with `openssl rand -hex 32`, then `sudo apt install coturn` and replace `/etc/turnserver.conf`:

   ```
   listening-port=3478
   external-ip=YOUR.SERVER.PUBLIC.IP
   realm=radio.example.com
   use-auth-secret
   static-auth-secret=YOUR_SECRET
   min-port=49160
   max-port=49200
   no-multicast-peers
   denied-peer-ip=10.0.0.0-10.255.255.255
   denied-peer-ip=172.16.0.0-172.31.255.255
   denied-peer-ip=192.168.0.0-192.168.255.255
   denied-peer-ip=169.254.0.0-169.254.255.255
   no-tls
   no-dtls
   no-cli
   ```

   ```bash
   sudo systemctl enable coturn && sudo systemctl restart coturn
   ```

6. Tell PTT-Radio about both. Run `cp server/.env.example server/.env` and set:

   ```
   ALLOWED_ORIGINS=https://radio.example.com
   TURN_URLS=turn:radio.example.com:3478
   TURN_SECRET=YOUR_SECRET
   ```

   Apply it with `docker compose up -d`.
7. Open `https://radio.example.com`, power on, and click **INVITE**.

The relay forwards audio that is still encrypted, and browsers only ever receive short-lived passwords for it. People using it are marked "relay" in the channel list.

### Check that it is running

```bash
docker compose ps                       # both containers up, signal healthy
curl http://localhost:3001/health       # rooms and peers currently connected
docker compose logs -f
```

---

## Desktop app

The desktop app shows the same radio, plus what a browser can't do:

- **A talk key that works in any window**, even while the radio is minimised. It starts as the **right-hand Ctrl** key.
- **A tray icon** that is red while you are on the air, amber while someone is talking, and green when idle
- **Always on top**, in the Radio menu
- It remembers your server, and asks about a self-made certificate only once

It connects to a server you have already set up in [Getting started](#getting-started).

### Install on Linux Mint, Ubuntu or Debian (64-bit)

1. Download the `.deb` file from [Releases](https://github.com/david-spies/ptt-radio/releases), or build it as below.
2. Install it:

   ```bash
   sudo apt install ./ptt-radio-2.1.0-linux-amd64.deb
   ```

3. Start **PTT-Radio** from the menu, or run `ptt-radio`.
4. Enter the server: `localhost` on the machine that runs it, its address such as `192.168.1.20` anywhere else, or paste an invite link.
5. Click **POWER ON**, switch to another window, hold the right-hand **Ctrl** and talk.

Change or turn off the key under **CFG → Hotkey in any window**. Other apps still receive the key, so choose one that does nothing on its own. The app watches the keyboard for that one key. No other key press reaches the radio page or the network. Closing the window quits the app, so it never leaves a hidden microphone.

### Build it

Needs Node.js 22.12 or newer.

```bash
npm install --prefix desktop
npm run desktop             # run from source
npm run desktop:build       # installer in desktop/dist/
```

| System | Status |
|---|---|
| Linux with X11 (Linux Mint's default) | Tested |
| Linux with Wayland | The radio works. The any-window key does not, because Wayland hides other windows' keys from apps. |
| Windows, macOS | Build on that system with the same commands. Not tested yet, and unsigned, so the system will warn. |

---

## Development

Needs Node.js 20.19 or newer, or 22.12 for the desktop app.

```bash
npm install && npm run install:all
npm run dev          # client on http://localhost:5173, signaling on port 3001
```

### Tests

```bash
npm test             # signaling server and channel logic
npm run lint
npm run build && npm run test:e2e
```

The end-to-end test drives real Chrome windows with a synthetic microphone and measures the sound reaching each listener. Set `CHROME_PATH` if Chrome is not in its usual place. To test a running stack, use `BASE_URL=https://localhost:8443 npm run test:e2e`.

With a stack running, `npm run test:desktop` does the same for the desktop app on Linux, holding the key while another window has focus. It needs X11, `xdotool`, `xterm` and ImageMagick.

---

## Configuration

### CFG panel

| Setting | Default | Notes |
|---|---|---|
| Callsign | *(peer id)* | The name others see |
| Room | `alpha-1` | Not case-sensitive |
| Private key | *(none)* | Same room, channel and key needed to meet |
| Microphone, Speaker | System default | Speaker selection needs a browser that supports it, such as Chrome or Edge |
| Mic gain, Volume | 100% | Up to 300% and 200%. A limiter stops a boosted mic from clipping. |
| Radio tones | On | Heard only by you |
| Mode | Hold to talk | Or press to start, press to stop |
| Hotkey | `Space` | Works while the page has focus |
| Hotkey in any window | Right `Ctrl` | [Desktop app](#desktop-app) only |
| Signal server | *(blank)* | Blank uses the server that delivered the page |

Settings, including the private key, are saved in the browser's `localStorage`.

### Server environment

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3001` | Fixed at 3001 under Docker Compose |
| `MAX_ROOMS` | `500` | |
| `MAX_PEERS` | `8` | Per channel. A talker uploads one copy per listener. |
| `MAX_TX_SECONDS` | `60` | Longest single transmission |
| `HEARTBEAT_MS` | `20000` | How often dead connections are detected |
| `MSG_MAX_BYTES` | `65536` | |
| `ALLOWED_ORIGINS` | *(any)* | Comma-separated. Set this in production. |
| `STUN_URLS` | Google's public STUN | Set empty for LAN-only use with no third party |
| `TURN_URLS`, `TURN_SECRET` | *(none)* | Relay for strict networks. See [Cloud server](#c-cloud-server). |
| `TURN_TTL_SECONDS` | `43200` | Lifetime of TURN credentials |

---

## Running without Docker

In `server/`, run `npm ci --omit=dev && node src/index.js`. In `client/`, run `npm ci && npm run build`, serve `client/dist` as static files over HTTPS, and proxy `/signal` to port 3001 with WebSocket upgrades.

To use your own certificate with Docker, put `tls.crt` and `tls.key` in a folder and mount it over `/etc/nginx/certs` in `docker-compose.yml`.

---

## How it works

```
Mic ─ gain ┬ meter
           └ limiter ─ gate ─ track ──► WebRTC senders (attached only while talking)

WebRTC receivers ─ gate per peer ─ volume ─► speakers
                                 └ recorder (last message, in memory)
```

- **Floor control.** Pressing the key asks the server for the channel. The server grants it to one peer and tells everyone who holds it. Listeners only open the gate for that peer.
- **Connecting.** Whoever joins sends the WebRTC offers, and peers already there only answer. Two offers can therefore never collide.
- **Server loss.** Talking needs the server, because it hands out the channel. If it goes away, the radio shows NO SERVER and reconnects by itself.

```
ptt-radio/
├── docker-compose.yml
├── client/
│   ├── Dockerfile, nginx.conf, 10-tls-cert.sh
│   ├── src/engine/        PTTEngine.js (audio, WebRTC, signaling), channel.js, tones.js
│   ├── src/hooks/         usePTTEngine.js, useKeyBind.js
│   ├── src/components/    the radio's UI
│   └── test/
├── server/
│   ├── .env.example
│   ├── src/               server.js (protocol, documented at the top), index.js
│   └── test/
├── desktop/
│   ├── src/               main.js, hotkey.js, probe.js, address.js, preload.cjs, connect page
│   └── test/
└── e2e/                   radio.e2e.mjs, desktop.e2e.mjs
```

---

## Security notes

- Audio is encrypted between browsers (DTLS-SRTP). The signaling server carries the key fingerprints, so **you are trusting whoever runs it** not to tamper with introductions. Run your own.
- With a private key, the server sees only a slow one-way hash of the room, channel and key. Use a long key: a short one can be guessed by whoever runs the server. Without a key, anyone who guesses the room name can join.
- Invite links put the key after `#`, which browsers do not send to servers. Share them as you would a password.
- Peers on a channel can see each other's IP addresses, as in any peer-to-peer call.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Browsers only allow the microphone on HTTPS or localhost" | Use `https://<host>:8443` instead of `http://<host>:8080` |
| Display shows **NO SERVER** | Check `docker compose ps`. Clear **Signal server** in CFG unless you run it elsewhere. |
| **ONLINE**, but nobody listed | Room, channel number and private key must all match. An invite link sets all three. |
| Peer stuck on "linking" | A firewall is blocking direct links. Add the relay from [Cloud server](#c-cloud-server), steps 5 and 6. |
| An invite link does not open for others | It was copied from `localhost`. Open the `https://` address yourself, then click INVITE. |
| Desktop: the key does nothing in other windows | CFG shows the reason under the hotkey. Usually it is a Wayland session: log out and choose an X11 or Xorg session. |
| Desktop: "certificate has changed" | Expected after `docker compose down -v`. Otherwise do not continue. |
| Port 8080 or 8443 already in use | Change the left-hand number under `client: ports:` in `docker-compose.yml` |
| `env_file` error from Compose | Update to Compose 2.24+, or create the file: `cp server/.env.example server/.env` |
| Build errors after moving to Vite 8 | This project uses Vite 7. Run `npm ci` in `client/` to restore the locked versions. |

### Upgrading

**From v2.0:** run `git pull`, then `docker compose up --build -d`. The server must be on 2.1 for the desktop key to work.

**From v1:** update the server and every client together, because the signaling protocol changed. v1's demo mode is gone: an unreachable server is now shown instead of hidden.

---

## Contributing

Pull requests welcome. Run `npm test`, `npm run lint` and `npm run test:e2e` first. Ideas:

- **Windows and macOS** testing of the desktop app
- **SFU option** for channels with more than about 8 people
- **Text messages** over a WebRTC data channel

---

## License

MIT © PTT-Radio Contributors

Built on [WebRTC](https://webrtc.org/), [Opus](https://opus-codec.org/) and the [Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API). Inspired by VoxShare, [Mumble](https://www.mumble.info/) and PTT4E.
