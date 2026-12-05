// WhatsApp channel: opt-in, outbound routing, inbound "whatsapp:+1..." replies, demo send rules.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import twilio from "twilio";
import { POST as whatsapp } from "@/app/api/whatsapp/route";
import { POST as sms } from "@/app/api/sms/route";
import { channelFor, normPhone, realSend, sendWorkCheck, setChannel, whatsappConfig } from "@/lib/notify/sms";
import { setup, MAYA, twilioRequest, type Harness } from "@/lib/payout/__tests__/harness";

let h: Harness;
beforeEach(async () => {
  h = setup();
  await h.seed();
});

const wa = (Body: string, path = "/api/whatsapp") =>
  (path === "/api/whatsapp" ? whatsapp : sms)(twilioRequest({ From: `whatsapp:${MAYA.phone}`, Body }, {}, path));

test("normPhone handles every shape we see", () => {
  assert.equal(normPhone("whatsapp:+15555550101"), "+15555550101");
  assert.equal(normPhone("(555) 555-0101"), "+15555550101");
  assert.equal(normPhone("15555550101"), "+15555550101");
});

test("sandbox join link from TWILIO_WHATSAPP_FROM + TWILIO_SANDBOX_CODE", () => {
  assert.equal(whatsappConfig().ready, false);
  process.env.TWILIO_WHATSAPP_FROM = "whatsapp:+14155238886";
  process.env.TWILIO_SANDBOX_CODE = "join silver-tiger";
  const w = whatsappConfig();
  assert.equal(w.from, "+14155238886");
  assert.equal(w.code, "silver-tiger");
  assert.equal(w.joinUrl, "https://wa.me/14155238886?text=join%20silver-tiger");
});

test("default channel is SMS; an opted-in phone gets the work check on WhatsApp", async () => {
  await sendWorkCheck(MAYA.phone, { merchant: "CVS Pharmacy", amount: 33.66 });
  assert.equal(h.sms.at(-1)?.channel, "sms");
  await setChannel("5555550101", "whatsapp"); // checkout sends bare digits
  assert.equal(await channelFor(MAYA.phone), "whatsapp");
  await sendWorkCheck(MAYA.phone, { merchant: "CVS Pharmacy", amount: 33.66 });
  assert.deepEqual(h.sms.at(-1), { to: MAYA.phone, body: "You spent $33.66 at CVS Pharmacy. Work expense? Reply Y or N", channel: "whatsapp" });
  const logged = h.db.collection("messages").rows.at(-1);
  assert.equal(logged?.channel, "whatsapp");
});

for (const path of ["/api/whatsapp", "/api/sms"]) {
  test(`WhatsApp Y on ${path} pays exactly like SMS and answers on WhatsApp`, async () => {
    const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
    const res = await wa("Y", path);
    assert.equal(res.status, 200);
    assert.equal(h.tx(tx.id).status, "paid");
    const last = h.sms.at(-1)!;
    assert.equal(last.to, MAYA.phone);
    assert.equal(last.channel, "whatsapp");
    assert.match(last.body, /^Paid back \$23\.00 for Uber/);
    assert.equal(h.db.collection("feedback").rows[0].channel, "whatsapp");
  });
}

test("WhatsApp N marks personal", async () => {
  const tx = await h.addTx({ merchant: "Netflix", amount: 15.49 });
  await wa("n");
  assert.equal(h.tx(tx.id).status, "personal");
  assert.equal(h.sms.at(-1)?.channel, "whatsapp");
});

test("plain SMS still works and moves the phone back to SMS", async () => {
  await setChannel(MAYA.phone, "whatsapp");
  const tx = await h.addTx({ amount: 23 });
  await sms(twilioRequest({ From: MAYA.phone, Body: "yes" }));
  assert.equal(h.tx(tx.id).status, "paid");
  assert.equal(h.sms.at(-1)?.channel, "sms");
  assert.equal(await channelFor(MAYA.phone), "sms");
});

test("WhatsApp webhook checks the signature against its own path", async () => {
  process.env.TWILIO_TOKEN = "test_token";
  const params = { From: `whatsapp:${MAYA.phone}`, Body: "hi" };
  const req = (sig?: string) => twilioRequest(params, sig ? { "x-twilio-signature": sig } : {}, "/api/whatsapp");
  assert.equal((await whatsapp(req())).status, 403);
  const wrongPath = twilio.getExpectedTwilioSignature("test_token", "http://localhost:3000/api/sms", params);
  assert.equal((await whatsapp(req(wrongPath))).status, 403);
  const sig = twilio.getExpectedTwilioSignature("test_token", "http://localhost:3000/api/whatsapp", params);
  assert.equal((await whatsapp(req(sig))).status, 200);
});

test("DEMO_MODE: SMS stays simulated, WhatsApp sends for real once configured", () => {
  process.env.MESSAGING_ENABLED = "true";
  process.env.DEMO_MODE = "true";
  process.env.TWILIO_SID = "AC1";
  process.env.TWILIO_TOKEN = "t";
  process.env.TWILIO_NUMBER = "+15550000000";
  assert.equal(realSend("whatsapp"), false); // no sandbox number yet
  process.env.TWILIO_WHATSAPP_FROM = "+14155238886";
  assert.equal(realSend("whatsapp"), true);
  assert.equal(realSend("sms"), false);
  process.env.DEMO_REAL_SMS = "1";
  assert.equal(realSend("sms"), true);
  process.env.DEMO_MOCK_TEXTS = "1";
  assert.equal(realSend("whatsapp"), false);
});

// ---- a configured Twilio never silently simulates ----
function twilioOnVercel() {
  process.env.MESSAGING_ENABLED = "true";
  process.env.DEMO_MODE = "true";
  process.env.TWILIO_SID = "AC1";
  process.env.TWILIO_TOKEN = "t";
  process.env.TWILIO_WHATSAPP_FROM = "+14155238886";
}

test("SID + TOKEN + WHATSAPP_FROM in DEMO_MODE: a phone that never opted in still gets WhatsApp", async () => {
  twilioOnVercel();
  assert.equal(await channelFor(MAYA.phone), "whatsapp");
  await sendWorkCheck(MAYA.phone, { merchant: "Corner Pharmacy", amount: 33.66 });
  assert.equal(h.sms.at(-1)?.channel, "whatsapp");
});

test("unticked toggle (saved sms) while SMS is only simulated: WhatsApp for real instead", async () => {
  twilioOnVercel();
  await setChannel(MAYA.phone, "sms");
  assert.equal(await channelFor(MAYA.phone), "whatsapp");
});

test("SMS that really sends (DEMO_REAL_SMS + TWILIO_NUMBER) keeps a phone on SMS", async () => {
  twilioOnVercel();
  process.env.TWILIO_NUMBER = "+15550000000";
  process.env.DEMO_REAL_SMS = "1";
  assert.equal(await channelFor(MAYA.phone), "sms");
  await setChannel(MAYA.phone, "whatsapp");
  assert.equal(await channelFor(MAYA.phone), "whatsapp");
});

test("SMS_MODE=sim keeps SMS on the /phone simulator", async () => {
  twilioOnVercel();
  process.env.SMS_MODE = "sim";
  assert.equal(await channelFor(MAYA.phone), "sms");
});

test("no WhatsApp sender configured: SMS as before", async () => {
  process.env.DEMO_MODE = "true";
  process.env.TWILIO_SID = "AC1";
  process.env.TWILIO_TOKEN = "t";
  assert.equal(await channelFor(MAYA.phone), "sms");
});

// ---- template fallback ----
import { sendSms, setSmsTransport, setTwilioClient } from "@/lib/notify/sms";

function fakeTwilio(firstError: { code: number; message: string } | null) {
  const calls: Record<string, string>[] = [];
  return {
    calls,
    client: {
      messages: Object.assign((sid: string) => ({ fetch: async () => ({ sid, status: "delivered" }) }), {
        create: async (p: Record<string, string>) => {
          calls.push(p);
          if (calls.length === 1 && firstError) throw Object.assign(new Error(firstError.message), firstError);
          return { sid: `SM${calls.length}` };
        },
      }),
    },
  };
}

for (const code of [21654, 63016]) {
  test(`WhatsApp free text refused with ${code}: resends with the ContentSid template`, async () => {
    twilioOnVercel();
    process.env.TWILIO_WHATSAPP_FROM = "whatsapp:+17372583478";
    setSmsTransport(null);
    const t = fakeTwilio({ code, message: "needs a template" });
    setTwilioClient(t.client);
    const sent = await sendSms("+18566939181", "Work expense? Reply Y or N", "whatsapp");
    setTwilioClient(null);
    assert.deepEqual(t.calls[0], { to: "whatsapp:+18566939181", from: "whatsapp:+17372583478", body: "Work expense? Reply Y or N" });
    assert.deepEqual(t.calls[1], { to: "whatsapp:+18566939181", from: "whatsapp:+17372583478", contentSid: "HXfe5ab5f00277942d4d4200328b4d403c" });
    assert.equal(sent.sid, "SM2");
    assert.equal(sent.template, true);
    assert.match(sent.error ?? "", new RegExp(`^${code}`));
    const row = h.db.collection("messages").rows.at(-1);
    assert.equal(row?.sid, "SM2");
    assert.equal(row?.template, true);
  });
}

test("WhatsApp free text accepted: one call, no template", async () => {
  twilioOnVercel();
  process.env.TWILIO_WHATSAPP_FROM = "+17372583478";
  setSmsTransport(null);
  const t = fakeTwilio(null);
  setTwilioClient(t.client);
  const sent = await sendSms("+18566939181", "hi", "whatsapp");
  setTwilioClient(null);
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].from, "whatsapp:+17372583478");
  assert.equal(sent.sid, "SM1");
  assert.equal(sent.template, undefined);
});
