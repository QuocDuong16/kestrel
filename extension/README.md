# Kestrel Chrome Extension (Manifest V3)

Automatically hands off browser downloads larger than the configured threshold (default `5 MB`) — along with session cookies, `Referer`, and `User-Agent` — to Kestrel's local `aria2c` / `yt-dlp` engine. If Kestrel is not running, Chrome downloads proceed untouched.

## Load in Chrome / Edge / Brave

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this `extension/` directory.
3. Open **Kestrel → Dashboard → Downloads**, click **Copy Token** (or **Copy Connect JSON**), then open the extension popup and click **Paste & Connect**.
