# Reimburse for iPhone

SwiftUI app on top of `/api/mobile/*`.

The app talks to https://exreim.vercel.app by default (gear icon to change it).
Production needs `MOBILE_API_TOKEN` in Vercel; enter the same value in the app.

Local development: `npm run dev`, then set the server to `http://<mac-name>.local:3000`.

Money rule: only an unedited server-side vision scan of a card charge can auto-pay.
Cash, hand-typed and edited receipts go to a manager.
