// Makes the install QR code from the pairing link: scan it with the iPhone Camera, then tap Install.
// Needs the qrcode package in bridge/.local/qr (npm install --prefix bridge/.local/qr qrcode@1).
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const LOCAL = join(dirname(fileURLToPath(import.meta.url)), ".local");
const QRCode = createRequire(join(LOCAL, "qr", "x.js"))("qrcode");
const link = readFileSync(join(LOCAL, "pairing-link.txt"), "utf8").trim();
const deep = "fb-viewapp://web_app_deep_link?appName=Messages&appUrl=" + encodeURIComponent(link);
const out = join(LOCAL, "messages-qr.png");
await QRCode.toFile(out, deep, { width: 700, margin: 3, errorCorrectionLevel: "L" });
console.log("QR code saved to", out);
