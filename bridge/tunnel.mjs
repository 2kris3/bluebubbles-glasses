// Public HTTPS address for the bridge, so the glasses can reach this Mac from anywhere.
// Cloudflare Quick Tunnel (free, no account). The address changes on every start, so each new address is written
// to a secret GitHub gist (endpoint.json) that the glasses page reads. Uses the gh CLI's existing login.
// Same approach as GlassCode (~/glasscode/bridge/tunnel.mjs).
import { spawn, execFile } from "node:child_process";
import { join } from "node:path";
import { writeFileSync, existsSync } from "node:fs";

export function startTunnel({ port, local, config, saveConfig, log }) {
  const exe = ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared"].find((p) => existsSync(p));
  if (!exe) { log("tunnel: cloudflared missing"); return; }
  let url = null, child = null, wait = 5000;
  // a cloudflared left over from a crashed bridge would keep an old address alive: stop it (ours only, by pid file)
  const pidFile = join(local, "cloudflared.pid");
  if (existsSync(pidFile)) execFile("pkill", ["-F", pidFile, "-x", "cloudflared"], () => {});
  process.on("exit", () => { try { child && child.kill(); } catch {} });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));
  const run = () => {
    const p = child = spawn(exe, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`]);
    writeFileSync(pidFile, String(p.pid));
    const scan = (c) => {
      const m = String(c).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (m && m[0] !== url) { url = m[0]; wait = 5000; log("tunnel up", url); publish(url); }
    };
    p.stdout.on("data", scan);
    p.stderr.on("data", scan);
    // back off when Cloudflare refuses (it rate-limits new quick tunnels): 5 s, 10 s, ... up to 5 min
    p.on("exit", (code) => { log("tunnel exited", code, "retry in", wait / 1000, "s"); url = null; setTimeout(run, wait); wait = Math.min(wait * 2, 300e3); });
  };

  const gh = (args) => new Promise((ok, bad) => execFile("gh", args, (e, out, err) => (e ? bad(new Error(err || e.message)) : ok(out))));
  async function publish(u) {
    const body = JSON.stringify({ url: u, at: new Date().toISOString() });
    const tmp = join(local, "endpoint.json");
    writeFileSync(tmp, body);
    for (let i = 0; i < 5; i++) {
      try {
        if (!config.gistId) {
          const out = await gh(["gist", "create", tmp, "--desc", "BlueBubbles Glasses endpoint"]); // secret gist by default
          config.gistId = out.trim().split("/").pop();
          saveConfig();
        } else {
          await gh(["api", "-X", "PATCH", `gists/${config.gistId}`, "-f", `files[endpoint.json][content]=${body}`]);
        }
        writeFileSync(join(local, "pairing-link.txt"), `${config.page}#t=${config.token}&g=${config.gistId}\n`, { mode: 0o600 });
        log("endpoint published to gist", config.gistId);
        return;
      } catch (e) { log("publish failed", e.message); await new Promise((r) => setTimeout(r, 5000 * (i + 1))); }
    }
  }
  run();
  return { get url() { return url; } };
}
