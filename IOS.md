# Wordstream on iPhone (free, no developer account)

The iOS app is built for free on GitHub's Mac machines every time the app changes.
Each build shows up under **Releases** as `Wordstream.ipa`. You install it with
**SideStore**, which signs it on your phone with your normal (free) Apple ID.

What the app adds over the home-screen web app:

- Appears in **Open in… / Copy to Wordstream** for `.epub` files (Files, Mail, Safari downloads, AirDrop)
- Keeps the screen on while you read, and the status bar follows the reader theme
- Light haptic taps on play/pause, chapter jumps and closing sheets

Limits of a free Apple ID: apps must be re-signed every **7 days** (SideStore does this
from the phone), and at most **3** sideloaded apps at once.

## One-time setup (needs a Mac or Windows PC, about 15 minutes)

1. **Install SideStore** on your iPhone by following the official guide:
   <https://docs.sidestore.io> (it walks you through the small computer app,
   your Apple ID, and the pairing file SideStore needs to refresh apps on its own).
2. On the iPhone, when asked: **Settings → General → VPN & Device Management** → trust your
   Apple ID's developer profile, and **Settings → Privacy & Security → Developer Mode** → On
   (the phone restarts).
3. Open SideStore once to make sure it works. From here on you don't need the computer.

## Install Wordstream (on the phone)

1. In Safari, open the repo's **Releases** page
   (github.com/nicolasLuduena/wordstream/releases — sign in, it's private) and tap
   **Wordstream.ipa** on the latest release. Save it to Files.
2. In SideStore: **My Apps → +** and pick `Wordstream.ipa`.
3. Open Wordstream from the home screen.

## Keeping it working

- SideStore needs to **refresh** the app at least once every 7 days. Open SideStore and tap
  **Refresh All**, or set up the Shortcuts automation from the SideStore docs to do it daily.
- To update to a newer build, install the new `.ipa` the same way. Your books and reading
  positions are kept, as long as you don't delete the app first.

## Building a new version

Builds run automatically when the app or iOS project changes. To start one by hand:
GitHub → **Actions → iOS app → Run workflow**. The private-repo free tier covers roughly
15–20 builds a month.

## For developers

```sh
npm ci
node scripts/build-native.mjs   # copies the web app + Capacitor runtime into www/
npx cap sync ios                # copies www/ into the Xcode project
npx cap open ios                # on a Mac with Xcode 26+
```

The native project is Capacitor 8 using Swift Package Manager (no CocoaPods).
`ios/App/App/SceneDelegate.swift` holds a tiny `Screen` plugin (keep-awake and status bar);
`Info.plist` declares EPUB support.
