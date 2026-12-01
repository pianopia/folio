# iOS image sharing

The mobile app uses `expo-share-intent@5.1.1`, the release line listed by the
project as compatible with Expo SDK 54. It receives files in the main app and
does not run upload code inside the extension. `expo-linking@~8.0.8` is its
Expo 54 peer requirement. The Expo config plugin in `app.json` creates the iOS
Share Extension target and enables multiple image and file attachments.

- App bundle ID: `studio.folio.app`
- Share Extension bundle ID: `studio.folio.app.FolioShare`
- App Group: `group.studio.folio.app`
- URL scheme: `folio`

Before building a signed iOS binary, register `group.studio.folio.app` in the
Apple Developer account and enable it for both App IDs (`studio.folio.app` and
`studio.folio.app.FolioShare`). Regenerate or update provisioning profiles so
both targets carry the App Group entitlement, then configure EAS credentials
for the app and Share Extension targets. The plugin recognizes the existing
Apple team ID and generates the extension target during prebuild. No portal
or EAS credential changes have been made as part of this change.

The extension forwards image files to the app. The app copies the received
original file into its Documents directory, persists only file metadata and
the local path, asks the signed-in user to select an owned group, then enqueues
the file through the same persistent burst queue and direct upload transport
used by 撮影モード. Non-image attachments are skipped with a Japanese message.

The app's normal queue runner requires the app to be active and online. Uploads
may pause while iOS suspends the app and resume when Folio is opened again.
Shares made while logged out remain in Documents and resume at the group
picker after login. Only files the extension reports with an `image/*` MIME
type are accepted; arbitrary files, video, and webpage-only shares are not
uploaded.
