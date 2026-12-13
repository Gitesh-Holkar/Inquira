# ADR-036: Calls tab and the team's sheet on a lead ("Handled by", converted, order)

- **Status:** Accepted
- **Date:** 13 Dec 2026
- **Requirement:** owner's request of 13 Dec 2026; GOAL G-SRC-1, G-SRC-2, G-SRC-7

## Context

The team keeps a sheet of every lead: date, company, contact, mobile, email, category, product, source, handled by, remark, converted?, volume (kg), rate (₹/kg) and total value. Many leads are phone calls. IndiaMART reports calls through its API (type P, with `CALL_DURATION` and `RECEIVER_MOBILE`, the company's number that took the call) and by email ("<Product> Enquiry by Phone on …"). TradeIndia reports them by email in two forms, seen in the company's mailbox: "Inquiry through tradeindia.com mobile website. Call from +91…" and "Check Inquiry for <Product> from Phone Inquiry" ("Buyer needs a Call Back Immediately at +91…"). Before this change the first TradeIndia form was not recognised and the second lost the caller's number, so both waited in Review. The owner decided on 28 Nov 2026 that leads are not assigned to people.

## Problem

Show calls together with their details, and keep the sheet's columns on each lead without contradicting "no assignment".

## Options

1. A separate calls table. Duplicates leads that are also enquiries and splits the history.
2. **A flag and call fields on the lead, a Calls tab that lists the flagged leads, and the sheet's columns on every lead.**
3. Keep the sheet outside Inquira. The owner asked to stop doing it by hand.

## Decision

Option 2. `leads.is_call`, `call_duration_seconds` (0 = missed) and `call_receiver_phone` are filled by the IndiaMART and TradeIndia adapters and the email parsers; a second copy of the same call (email and API) fills what is missing. `handled_by` records who dealt with a lead. It is filled by a person, or automatically when an answered IndiaMART call came in on a member's work phone (`memberships.phone`, Settings → Members). It is a record, not an assignment: nothing routes, filters or notifies by it, and `assigned_to` stays unused. `remark`, `order_volume_kg` and `order_rate_per_kg` are entered by a person; the value is computed. "Converted?" is not stored: it is read from the status (Won = yes; Lost or Not relevant = no), and setting it moves the status with its history row. Leads → Calls lists calls replied or not, from India and abroad.

## Reasoning

One lead stays one record, whatever route it came by. Reading "Converted?" from the status means it can never disagree with it. Matching the receiving number answers "who picked up the call" without anyone typing it, and leaves calls the portals do not describe (emails) for a person to fill.

## Consequences

- Only IndiaMART's API says how long a call lasted and which number took it; call emails from both portals say neither, so those rows show "Call" and an empty "Handled by" until a person fills it.
- TradeIndia's API is assumed to mark calls the way its emails do (the "Phone Inquiry" sender, "Call Back Immediately", or an inquiry type naming a call); `QUESTIONS.md` Q-019 asks the owner to check the first API call lead.
- Migration 0018 adds the columns and marks existing call leads (IndiaMART type P, and leads from the call emails above).
