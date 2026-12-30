import { sendScholarshipsEmail } from "../lib/resend-email.js";

const recipient = "delivery@prepmyapps.com";

const result = await sendScholarshipsEmail({
  to: recipient,
  subject: "College Prep App sender test",
  text: [
    "This is a one-time test from the College Prep App Resend integration.",
    "",
    "From should be Scholarships <no-reply@prepmyapps.com>.",
    "Reply-To should be delivery@prepmyapps.com.",
    "The no-reply address is send-only.",
  ].join("\n"),
});

console.log(`College Prep App test email accepted by Resend: ${result.id}`);
