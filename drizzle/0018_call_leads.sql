ALTER TABLE "app"."memberships" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "is_call" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "call_duration_seconds" integer;--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "call_receiver_phone" text;--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "handled_by" uuid;--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "remark" text;--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "order_volume_kg" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "order_rate_per_kg" numeric(12, 2);--> statement-breakpoint
CREATE INDEX "leads_org_call_idx" ON "app"."leads" USING btree ("org_id","is_call","received_at");--> statement-breakpoint
-- Backfill (hand-written): leads that already are phone calls.
-- IndiaMART API type P: the call's duration and the number that took it (as E.164; others stay empty).
UPDATE "app"."leads" l SET
  "is_call" = true,
  "call_duration_seconds" = CASE WHEN x.dur ~ '^[0-9]{1,6}$' THEN x.dur::int END,
  "call_receiver_phone" = CASE
    WHEN x.d ~ '^[6-9][0-9]{9}$' THEN '+91' || x.d
    WHEN x.d ~ '^0[6-9][0-9]{9}$' THEN '+91' || substr(x.d, 2)
    WHEN x.d ~ '^91[6-9][0-9]{9}$' THEN '+' || x.d
    WHEN x.d ~ '^[0-9]{8,15}$' AND x.raw ~ '^\+' THEN '+' || x.d
  END
FROM (
  SELECT "id" AS lid, "raw_payload"->>'CALL_DURATION' AS dur, coalesce("raw_payload"->>'RECEIVER_MOBILE', '') AS raw,
    regexp_replace(coalesce("raw_payload"->>'RECEIVER_MOBILE', ''), '[^0-9]', '', 'g') AS d
  FROM "app"."leads" WHERE "channel" = 'indiamart_api_p'
) x
WHERE l."id" = x.lid;
--> statement-breakpoint
-- Call notification emails already read: IndiaMART "… Enquiry by Phone on …", TradeIndia "… Call from +…" and "… from Phone Inquiry through TradeIndia".
UPDATE "app"."leads" l SET "is_call" = true
FROM "app"."email_messages" m
WHERE m."org_id" = l."org_id" AND m."gmail_message_id" = l."gmail_message_id"
  AND (m."subject" ~* ' Enquiry by Phone on ' OR m."subject" ~* 'Call from \+?[0-9]' OR m."subject" ~* ' from Phone Inquiry through TradeIndia');
--> statement-breakpoint
-- TradeIndia's "Phone Inquiry" is a placeholder, not a buyer's name; the caller's number is in the message.
UPDATE "app"."leads" SET
  "contact_name" = CASE WHEN "contact_name" ~* '^\s*Phone Inquiry\s*$' THEN NULL ELSE "contact_name" END,
  "phone" = coalesce("phone", '+' || substring("message" from 'Call Back Immediately at \+([0-9]{10,15})')),
  "is_call" = true
WHERE "source" = 'tradeindia' AND ("contact_name" ~* '^\s*Phone Inquiry\s*$' OR "message" ~* 'Call Back Immediately at');
