# BlueBubbles Glasses

Read and answer your iMessages on Meta Ray-Ban Display glasses, through the BlueBubbles server on this Mac.

- `docs/` is the glasses web app (600x600, black = see-through). It is served from GitHub Pages.
- `bridge/server.mjs` runs on this Mac. It reads the BlueBubbles password from BlueBubbles' own settings
  and keeps it here. The glasses only get a pairing token for the bridge.
- `bridge/tunnel.mjs` opens a Cloudflare quick tunnel and writes its address to a secret gist that the page reads.

## Start (after the Mac restarts)

    cd ~/"Meta Display"/bluebubbles-glasses && nohup node bridge/server.mjs > /dev/null 2>&1 &

Test on this Mac only, without a tunnel: `node bridge/server.mjs --no-tunnel`, then open
`http://127.0.0.1:8795/#t=<token>&api=http://127.0.0.1:8795` (token is in `bridge/.local/config.json`).

The pairing link is written to `bridge/.local/pairing-link.txt` once the tunnel is up.

## Using it with the Neural Band

- Swipe up/down: move through chats or messages. Pinch: open or select. Middle pinch: back.
- In a chat, swipe right from a message to jump to the reply box. Write or speak your reply, then tap Send.
- Quick replies (👍, OK, On my way...) fill the reply box; nothing is sent until you tap Send.
