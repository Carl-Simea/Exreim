// run: npx tsx --test lib/payout/__tests__/*.test.ts
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { describeExclusions, texts } from "@/lib/notify/messages";
import { payout, AUTO_PAY_LIMIT, DAILY_CAP } from "../index";
import { decide } from "../approvals";
import { setCdpClient, toUsdcUnits } from "../usdc";
import { setup, MAYA, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => {
  h = setup();
  await h.seed();
});

test("texts: partial payout reads like a human wrote it", () => {
  assert.equal(describeExclusions([{ item: "2× Beer", reason: "alcohol not reimbursable per policy" }]), "2 beers excluded");
  assert.equal(
    texts.paidPartial(42, 54, [{ item: "2× Beer", reason: "alcohol" }]),
    "Paid back $42.00 of $54.00, 2 beers excluded.",
  );
  assert.equal(
    describeExclusions([{ item: "$62.00 over limit", reason: "lodging capped at $250.00/night" }]),
    "lodging capped at $250.00/night",
  );
  assert.equal(texts.managerRequest("Nyla Smith", 312, "Hotel"), "Nyla requests $312.00 hotel, approve? Y/N");
});

test("under $100 pays right away and writes a full ledger row", async () => {
  const r = await payout(MAYA.id, 23.5, { transactionId: "tx_1", reason: "rideshare at Uber" });
  assert.equal(r.status, "paid");
  assert.equal(h.stripeCalls.length, 1);
  assert.equal(h.stripeCalls[0].params.amount, 2350);

  const [row] = h.payouts();
  assert.equal(row.status, "paid");
  assert.equal(row.amount, 23.5);
  assert.equal(row.reason, "rideshare at Uber");
  assert.equal(row.stripeId, "pi_1");
  assert.equal(row.idempotencyKey, "tx:tx_1");
  assert.ok(row.createdAt && row.paidAt);
  // stripe idempotency key is the ledger row id
  assert.equal(h.stripeCalls[0].idempotencyKey, row.id);
});

test(`$${AUTO_PAY_LIMIT} or more needs approval and moves no money`, async () => {
  const r = await payout(MAYA.id, AUTO_PAY_LIMIT, { transactionId: "tx_big" });
  assert.equal(r.status, "needs_approval");
  assert.equal(h.stripeCalls.length, 0);
  assert.equal(h.payouts()[0].status, "needs_approval"); // still in the ledger
});

test("same transaction twice never pays twice", async () => {
  const [a, b] = await Promise.all([
    payout(MAYA.id, 40, { transactionId: "tx_dup" }),
    payout(MAYA.id, 40, { transactionId: "tx_dup" }),
  ]);
  assert.equal(h.stripeCalls.length, 1);
  assert.equal(h.payouts().length, 1);
  assert.deepEqual([a.duplicate, b.duplicate].sort(), [false, true]);
});

test(`daily cap of $${DAILY_CAP} is enforced from the ledger, rolling 24h`, async () => {
  for (let i = 0; i < 4; i++) assert.equal((await payout(MAYA.id, 90, { transactionId: `t${i}` })).status, "paid");
  const over = await payout(MAYA.id, 50, { transactionId: "t_over" }); // 360 + 50 > 400
  assert.equal(over.status, "needs_approval");
  assert.match(over.reason ?? "", /daily cap/);
  assert.equal((await payout(MAYA.id, 40, { transactionId: "t_fit" })).status, "paid"); // exactly 400
  assert.equal(h.stripeCalls.length, 5);

  h.advance(24 * 60 * 60 * 1000 + 1000);
  assert.equal((await payout(MAYA.id, 90, { transactionId: "t_tomorrow" })).status, "paid");
});

test("cap counts other employees separately", async () => {
  for (let i = 0; i < 4; i++) await payout(MAYA.id, 99, { transactionId: `m${i}` });
  assert.equal((await payout("emp_other", 99, { transactionId: "o1" })).status, "paid");
});

test("stripe failure marks the row failed; manager retry pays once with the same key", async () => {
  h = setup({ stripeFails: 1 });
  await h.seed();
  const r = await payout(MAYA.id, 30, { transactionId: "tx_f" });
  assert.equal(r.status, "failed");
  assert.equal(h.payouts()[0].status, "failed");
  assert.match(h.payouts()[0].error ?? "", /stripe is down/);

  const d = await decide(r.id, true, "test");
  assert.ok(d.ok && d.decision === "approved" && d.payout.status === "paid");
  assert.equal(h.stripeCalls.length, 2);
  assert.equal(h.stripeCalls[0].idempotencyKey, h.stripeCalls[1].idempotencyKey);

  const again = await decide(r.id, true, "test");
  assert.equal(again.ok, false);
  assert.equal(h.stripeCalls.length, 2);
});

test("usdc rail on base-sepolia when CDP is set and the employee opted in", async () => {
  const transfers: { to: string; amount: bigint; network: string }[] = [];
  setCdpClient({
    evm: {
      getOrCreateAccount: async () => ({
        address: "0xtreasury",
        transfer: async (o) => {
          transfers.push(o);
          return { transactionHash: "0xabc" };
        },
      }),
    },
  });
  const wallet = "0x9F663335Cd6Ad02a37B633602E98866CF944124d";
  await h.db.collection("employees").updateOne({ id: MAYA.id }, { $set: { payoutRail: "usdc", walletAddress: wallet } });

  const r = await payout(MAYA.id, 12.34, { transactionId: "tx_usdc" });
  assert.equal(r.status, "paid");
  assert.equal(r.rail, "usdc");
  assert.equal(transfers[0].to, wallet);
  assert.equal(transfers[0].amount, toUsdcUnits(12.34));
  assert.equal(transfers[0].amount, BigInt(12_340_000));
  assert.equal(transfers[0].network, "base-sepolia");
  assert.equal(h.stripeCalls.length, 0);
  assert.equal(h.payouts()[0].txHash, "0xabc");
  assert.equal(r.link, "https://sepolia.basescan.org/tx/0xabc");
});

test("stripe stays the default even with CDP keys if nobody opted in", async () => {
  setCdpClient({ evm: { getOrCreateAccount: async () => { throw new Error("should not be called"); } } });
  const r = await payout(MAYA.id, 10, { transactionId: "tx_default" });
  assert.equal(r.rail, "stripe");
});
