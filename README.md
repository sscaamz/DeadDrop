# DeadDrop

DeadDrop is a self-hosted, peer-to-peer file transfer app. Pair two browsers with a room link, establish a WebRTC data channel, and send files directly between devices.

The signaling server only coordinates peers and relays WebRTC connection details. File contents travel over the peer-to-peer data channel and are protected by WebRTC's DTLS encryption. The server does not receive file bytes.

## Features

- Direct browser-to-browser transfers over WebRTC data channels.
- Shareable room links and QR pairing.
- Chunked transfers with progress reporting.
- No account or third-party cloud storage.
- Self-hostable with a single Go server or Docker.
- Health endpoint and automated Go checks.

## Run locally

Requires Go 1.22+.

```sh
go run .
```

Open http://localhost:8080 in two browsers. Set `PORT` to change the port.

## Docker

```sh
docker build -t deaddrop .
docker run --rm -p 8080:8080 deaddrop
```

Open http://localhost:8080.

## Use

1. Open DeadDrop and choose **Create room**.
2. Share the room link or QR code with the other device.
3. Open the link on the recipient device and choose **Join room**.
4. Wait until both sides show that the device is connected.
5. Select files and send them. Keep both pages open until the transfer completes.

Rooms are temporary and disappear when both peers disconnect. The signaling server does not store files or persist room contents.

## Network and privacy

- WebRTC data channels use DTLS encryption between peers.
- The signaling server relays session descriptions and ICE candidates, not file contents.
- The default STUN service is Google-operated. You can change it in `static/app.js`.
- Some restrictive networks require a TURN server. TURN can relay encrypted WebRTC traffic; traffic then passes through that TURN operator.
- Use HTTPS outside localhost. Browsers require a secure context for many WebRTC features.
- Room identifiers are random 128-bit values. Treat room links as temporary access credentials.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | HTTP listening port |

## Development

```sh
go test -race ./...
go vet ./...
go build ./...
```

The Go server serves the frontend from `static/`, exposes `GET /healthz`, and handles WebSocket signaling at `/signal`.

## Current limitations

This initial version supports two peers and one active transfer session. Transfers cannot resume after a connection drops. The receiver assembles each file in browser memory before offering it for download, so very large files may exceed available memory. A TURN server is not bundled; direct connectivity depends on the peers' networks.

## License

GNU Affero General Public License v3.0. See [LICENSE](LICENSE).
