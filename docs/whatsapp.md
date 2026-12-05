# WhatsApp channel (Twilio sandbox)

Same messages and the same Y/N logic as SMS, over WhatsApp.

## How it works
- `/checkout` has a **Get updates on WhatsApp** toggle. Tick it and you get a **Join on WhatsApp** button
  (opens `wa.me/<sandbox number>?text=join%20<code>`) plus a QR for laptop screens. Send the prefilled message, come back, pay.
- The purchase saves the phone's channel (`channels` collection). Every text to that phone, from the
  "Work expense? Reply Y or N" check to "Paid back…", goes out over WhatsApp.
- Replies come in on `/api/whatsapp` (or `/api/sms`, both work). `whatsapp:+1…` is stripped to `+1…` and runs the
  exact same handler as SMS: Y/N, manager approvals, receipt photos, rate limit, signature check.
- An inbound message switches the phone to the channel it came from, so an SMS reply moves it back to SMS.
- `/demo` shows every message the buyer got for the newest charge with a **WhatsApp** / **SMS** badge,
  plus "simulated" or "not delivered" when it didn't really go out. History cards show the channel too.
- `messages` rows now carry `channel`.

## Sending rules
| | SMS | WhatsApp |
|---|---|---|
| No Twilio keys | simulated | simulated |
| Keys, `DEMO_MODE` off | real | real (needs `TWILIO_WHATSAPP_FROM`) |
| Keys, `DEMO_MODE` on (Vercel default) | simulated, unless `DEMO_REAL_SMS=1` | **real** |
| `DEMO_MOCK_TEXTS=1` | simulated | simulated |

**Channel choice (lib/notify/sms.ts `channelFor`):** a phone that opted into WhatsApp gets WhatsApp. Any other
phone also gets WhatsApp when WhatsApp can really send (`TWILIO_SID` + `TWILIO_TOKEN` + `TWILIO_WHATSAPP_FROM`)
and SMS can't (DEMO_MODE without `DEMO_REAL_SMS`, or no `TWILIO_NUMBER`). So a configured Twilio never
silently simulates. `SMS_MODE=sim` still keeps SMS on the /phone simulator. Every real send logs Twilio's SID;
a refusal keeps Twilio's error code, visible on /demo next to the message.

`TWILIO_WHATSAPP_FROM` must be the **sandbox** number from Twilio console → Messaging → Try it out → Send a
WhatsApp message (usually +1 415 523 8886), not the account's trial SMS number. With the trial number Twilio
refuses with 572002 ("add the 'to' number as a verified recipient").

WhatsApp sends for real in DEMO_MODE because only phones that opted in and joined the sandbox get it.
SMS stays simulated there so random numbers typed at checkout never get texted (trial accounts can only
text verified numbers anyway). Set `DEMO_REAL_SMS=1` to text verified numbers in the demo.

## Setup (once)
1. Twilio console → Messaging → Try it out → **Send a WhatsApp message**. Note the sandbox number and the join code.
2. Sandbox settings → **When a message comes in**: `https://exreim.vercel.app/api/whatsapp`, method `POST`. Save.
3. Vercel → Settings → Environment Variables (Production):
   `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_WHATSAPP_FROM` (e.g. `+14155238886`), `TWILIO_SANDBOX_CODE` (e.g. `silver-tiger`).
   Optional: `TWILIO_NUMBER` + `DEMO_REAL_SMS=1` for real SMS to verified numbers. Redeploy.
4. If `NEXT_PUBLIC_APP_URL` is set, it must be the exact public URL Twilio calls, or signatures fail (403).

## Test with a real phone
1. Open `https://exreim.vercel.app/checkout` on the phone, type its number, tick **Get updates on WhatsApp**.
2. Tap **Join on WhatsApp**, send the prefilled `join <code>`. Twilio answers that you joined.
3. Back in the browser, **Place order**. Within a few seconds WhatsApp gets
   "You spent $33.66 at CVS Pharmacy. Work expense? Reply Y or N".
4. Reply **Y** in WhatsApp. You get "Paid back $33.66…", `/demo` flips to paid with WhatsApp badges.

Sandbox membership expires after 72h of silence; just send the join message again.
