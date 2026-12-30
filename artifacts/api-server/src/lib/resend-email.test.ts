import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createScholarshipsEmailPayload,
  sendScholarshipsEmail,
  type ResendEmailPayload,
} from "./resend-email.js";

const expectedFrom = "Scholarships <no-reply@prepmyapps.com>";
const expectedReplyTo = "delivery@prepmyapps.com";

test("Scholarships email uses the configured sender and Reply-To", () => {
  const payload = createScholarshipsEmailPayload(
    {
      to: expectedReplyTo,
      subject: "Sender configuration test",
      text: "Test message.",
    },
    {
      RESEND_FROM_EMAIL: expectedFrom,
      RESEND_REPLY_TO_EMAIL: expectedReplyTo,
    },
  );

  assert.equal(payload.from, expectedFrom);
  assert.equal(payload.reply_to, expectedReplyTo);
});

test("Scholarships email sends the configured From and Reply-To to Resend", async () => {
  let sentPayload: ResendEmailPayload | undefined;
  const result = await sendScholarshipsEmail(
    {
      to: expectedReplyTo,
      subject: "Sender configuration test",
      text: "Test message.",
    },
    async (path, options) => {
      assert.equal(path, "/emails");
      assert.equal(options.method, "POST");
      sentPayload = JSON.parse(options.body) as ResendEmailPayload;
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "email_test_123" }),
      };
    },
  );

  assert.equal(sentPayload?.from, expectedFrom);
  assert.equal(sentPayload?.reply_to, expectedReplyTo);
  assert.equal(sentPayload?.to, expectedReplyTo);
  assert.deepEqual(result, { id: "email_test_123" });
});

test("Scholarships email refuses to send without both sender settings", () => {
  assert.throws(
    () => createScholarshipsEmailPayload(
      { to: expectedReplyTo, subject: "Test", text: "Test." },
      {},
    ),
    /sender settings are not configured/,
  );
});
