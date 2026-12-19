import { bestText, clean, FOREIGN_COUNTRIES, INDIAN_STATE_CODES, lines, parseIndianLocation } from "./text";
import type { EmailInput, ParseResult } from "./types";

export function isIndiaMart(m: EmailInput): boolean {
  return /@indiamart\.com$/i.test(extractAddress(m.from));
}

export function extractAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1]! : from).trim().toLowerCase();
}

/** Requirement labels IndiaMART prints. A value ends where the next known label starts. */
const REQ_KEYS = [
  "Quantity", "Quantity Unit", "Packaging Size", "Packaging Type", "Pack Size", "Pack Type", "Protein Form", "Protein Content %", "Protein Content",
  "Organic Status", "Probable Order Value", "Probable Requirement Type", "Grade", "Application", "Usage/Application", "Type",
  "Type of Requirement", "Purity", "Form", "Physical Form", "Color", "Brand", "Shelf Life", "Buyer Filled Details", "Packaging",
  "I want this for", "Net Quantity", "Protein Type", "Solubility", "Certification", "Delivery Timeline", "Purchase Frequency",
  "Payment Terms", "Buyer Profile", "Additional Details",
];

/** Labels of the "Below are the Buyer details" block (IndiaMART enquiries since December 2026). */
const BUYER_KEYS = ["Products of Interest", "Products enquired by the buyer", "Requirements till now", "Sells", "Member since"];
/** Kept under the names the older layout's extras use, so a buyer reads the same whichever layout brought them. */
const BUYER_EXTRA_NAMES: Record<string, string> = {
  "Products of Interest": "Interested Products", "Requirements till now": "Requirements till date", "Sells": "Deals in",
  "Products enquired by the buyer": "Products enquired", "Member since": "Member since",
};

/** IndiaMART's HTML layout prints each value twice ("Food Grade Food Grade"); keep one copy. */
function undouble(v: string): string {
  const words = v.split(" ");
  if (words.length % 2 !== 0) return v;
  const half = words.length / 2;
  return words.slice(0, half).join(" ") === words.slice(half).join(" ") ? words.slice(0, half).join(" ") : v;
}

/**
 * "Quantity : 25 Kg Protein Form : Concentrate ..." → { Quantity: "25 Kg", "Protein Form": "Concentrate", ... }.
 * Each value ends at the next known label. Trailing "Attachment 1 Attachment 2" markers are not part of a value.
 */
export function parseInlineKv(s: string, labels: readonly string[] = REQ_KEYS): Record<string, string> {
  const text = s.replace(/\s*\bAttachment \d+\b.*$/i, "");
  const keys = [...labels].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\/%]/g, "\\$&"));
  const re = new RegExp(`(?:^|\\s)(${keys.join("|")})\\s*:\\s*`, "g");
  const out: Record<string, string> = {};
  const hits = [...text.matchAll(re)];
  hits.forEach((h, i) => {
    const start = h.index! + h[0].length;
    const end = i + 1 < hits.length ? hits[i + 1]!.index! : text.length;
    const v = undouble(text.slice(start, end).trim());
    if (v) out[h[1]!] = v;
  });
  return out;
}

/** Requirements rendered as "Label" / ":" / "value" on separate lines (text part) or "Label : value". */
function parseRequirementLines(ls: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    if (/^(call|chat|regards,?)$/i.test(l) || /^Below are the Buyer details\b/i.test(l)) break;
    if (ls[i + 1] === ":" && ls[i + 2] !== undefined) {
      out[l] = ls[i + 2]!;
      i += 2;
    } else {
      const m = l.match(/^([A-Za-z][A-Za-z %/&()]{1,40}?)\s*:\s*(.+)$/);
      if (m) out[m[1]!.trim()] = m[2]!.trim();
    }
  }
  return out;
}

function reqMessage(req: Record<string, string>): string | null {
  const parts = Object.entries(req).map(([k, v]) => `${k}: ${v}`);
  return parts.length ? parts.join("; ") : null;
}

type Buyer = {
  contactName: string | null; companyName: string | null; phone: string | null; email: string | null;
  loc: { city: string | null; state: string | null; country: string | null }; extras: Record<string, string>;
};

/** The older layout: "Regards,", the name and company, "Click to call:" and the number, "Email:", the place, extras. */
function clickToCallBuyer(ls: string[]): Buyer | null {
  const regIdx = ls.findIndex((l) => /^Regards,?$/i.test(l));
  const callIdx = ls.findIndex((l, i) => i > regIdx && /^Click to call:?/i.test(l));
  const addlIdx = ls.findIndex((l, i) => i > regIdx && /^Additional details about me:?/i.test(l));
  if (regIdx < 0 || callIdx < 0) return null;

  const who = ls.slice(regIdx + 1, callIdx);
  const contactName = clean(who[0]);
  const companyName = clean(who.slice(1).join(" ").replace(/\(GST verified by IndiaMART\)/i, ""));
  const afterCall = ls.slice(callIdx, addlIdx > 0 ? addlIdx : undefined);
  const phone = afterCall.join(" ").match(/\+?\d[\d\s-]{7,}\d/)?.[0] ?? null;
  const emailLine = afterCall.findIndex((l) => /^Email:?/i.test(l));
  let email: string | null = null;
  let locLine: string | null = null;
  if (emailLine >= 0) {
    const inline = afterCall[emailLine]!.replace(/^Email:?\s*/i, "");
    email = clean(inline && inline.includes("@") ? inline : afterCall[emailLine + 1] ?? null);
    if (email && !email.includes("@")) email = null;
    const rest = afterCall.slice(emailLine + (inline && inline.includes("@") ? 1 : 2)).filter((l) => !/^\(Please call buyer/i.test(l));
    locLine = rest[rest.length - 1] ?? null;
  }

  const extras: Record<string, string> = {};
  for (const l of ls.slice(addlIdx > 0 ? addlIdx + 1 : ls.length)) {
    const kv = l.match(/^(Interested Products|Requirements till date|Member since)\s*:\s*(.+)$/i);
    if (kv) extras[kv[1]!] = kv[2]!;
    else if (/^I deal in/i.test(l)) extras["Deals in"] = l.replace(/^I deal in\s*/i, "");
  }
  return { contactName, companyName, phone, email, loc: parseIndianLocation(locLine), extras };
}

/**
 * The address line of the December 2026 layout: "Sample Polymers, Kanpur, Uttar Pradesh, India" → company, city, state,
 * country. What is left before the city is the company and street address; its first part is the company, unless it
 * starts with a number (a street address). A lone word that is not a country is a city, never a foreign country.
 */
export function companyAndLocation(address: string | null): { company: string | null; city: string | null; state: string | null; country: string | null } {
  const none = { company: null, city: null, state: null, country: null };
  if (!address) return none;
  const text = address.replace(/\(GST verified by IndiaMART\)/i, " ");
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return none;
  const last = parts[parts.length - 1]!;
  const foreign = FOREIGN_COUNTRIES.find((c) => c.toLowerCase() === last.toLowerCase());
  let loc: { city: string | null; state: string | null; country: string | null };
  let used: number;
  if (foreign) {
    const city = parts.length > 1 ? parts[parts.length - 2]!.replace(/\s*-\s*\d{4,6}\s*$/, "").trim() || null : null;
    loc = { city, state: null, country: foreign };
    used = parts.length > 1 ? 2 : 1;
  } else if (parts.length === 1 && !/^india$/i.test(last)) {
    const asState = parseIndianLocation(last);
    loc = asState.state ? asState : { city: last.replace(/\s*-\s*\d{6}\s*$/, "").trim() || null, state: null, country: null };
    used = 1;
  } else {
    loc = parseIndianLocation(text);
    used = (/^india$/i.test(last) ? 1 : 0) + (loc.state ? 1 : 0) + (loc.city ? 1 : 0);
  }
  const rest = parts.slice(0, Math.max(0, parts.length - used));
  const company = rest.length && !/^\d/.test(rest[0]!) ? clean(rest[0]) : null;
  return { company, ...loc };
}

/**
 * IndiaMART's enquiry layout since December 2026 (buyershelpdesk@): after the requirement details come "Below are
 * the Buyer details :" (products of interest, requirements till now), then "Regards", the buyer's name, "Company,
 * address, City, State, India", "Mobile: +91-…" and "Email: … ✓". The HTML gives each its own line (its text part
 * is just "Dear User"); an email that has a real text part puts everything after "Regards" on one line, where the
 * subject's "from <name>" tells the name from the company.
 */
function buyerDetailsBuyer(ls: string[], knownName: string | null): Buyer | null {
  const regIdx = ls.findIndex((l) => /^Regards\b/i.test(l));
  if (regIdx < 0) return null;
  const endIdx = ls.findIndex((l, i) => i > regIdx && /^(Need Help\?|If you'd like to unsubscribe)/i.test(l));
  const block = ls.slice(regIdx, endIdx > 0 ? endIdx : undefined);
  const joined = block.join(" ");
  // Only this layout: it labels the number "Mobile:" or has the buyer details block (the older one says "Click to call:").
  if (!/\bMobile\s*:/i.test(joined) && !ls.some((l) => /^Below are the Buyer details\b/i.test(l))) return null;
  const phone = clean(joined.match(/\bMobile\s*:\s*(\+?\d[\d\s-]{7,}\d)/i)?.[1]);
  const email = clean(joined.match(/\bEmail\s*:\s*([^\s✓]+@[^\s✓]+?)[.,;]?(?=\s|✓|$)/i)?.[1]);
  if (!phone && !email) return null;

  let name: string | null;
  let address: string | null;
  if (/^Regards,?$/i.test(block[0]!)) {
    // From the HTML: the name, then the address line, before "Mobile:" and "Email:".
    const contactAt = block.findIndex((l) => /^(Mobile|Email)\s*:/i.test(l));
    const before = block.slice(1, contactAt > 0 ? contactAt : undefined);
    name = clean(before[0]);
    address = clean(before.slice(1).join(", "));
  } else {
    // From the text part: "Regards <name> <company>, <address>, City, State, India Mobile: … Email: …".
    const identity = block[0]!.replace(/^Regards,?\s*/i, "").replace(/\s*\b(Mobile|Email)\s*:.*$/i, "").trim();
    const known = knownName?.trim() ?? "";
    const startsWithName = !!known && identity.toLowerCase().startsWith(known.toLowerCase()) && (identity.length === known.length || /[\s,]/.test(identity[known.length]!));
    name = startsWithName ? known : null;
    address = clean(startsWithName ? identity.slice(known.length).replace(/^[\s,]+/, "") : identity);
  }
  const { company, ...loc } = companyAndLocation(address);

  const extras: Record<string, string> = {};
  const detIdx = ls.findIndex((l, i) => i < regIdx && /^Below are the Buyer details\b/i.test(l));
  if (detIdx >= 0) {
    const text = [ls[detIdx]!.replace(/^Below are the Buyer details\s*:?\s*/i, ""), ...ls.slice(detIdx + 1, regIdx)].join(" ");
    for (const [k, v] of Object.entries(parseInlineKv(text, BUYER_KEYS))) {
      extras[BUYER_EXTRA_NAMES[k] ?? k] = k === "Requirements till now" ? v.match(/^\d+/)?.[0] ?? v : v;
    }
  }
  return { contactName: name, companyName: company, phone, email, loc, extras };
}

function parseEnquiry(m: EmailInput): ParseResult | null {
  const subject = m.subject.trim();
  let product: string | null = null;
  let country: string | null = null;
  let firstName: string | null = null;
  let mm: RegExpMatchArray | null;
  if ((mm = subject.match(/^Export Enquiry for (.+) from (.+?), ([^,]+?) via IndiaMART$/i))) {
    [product, firstName, country] = [mm[1]!, mm[2]!, mm[3]!];
  } else if ((mm = subject.match(/^Enquiry for (.+) from (.+?)(?: via IndiaMART)?$/i))) {
    // "… via IndiaMART" (buyershelp+enq@) or without it (buyershelpdesk@).
    [product, firstName] = [mm[1]!, mm[2]!];
  } else if ((mm = subject.match(/^(.+?) Enquiry by Phone on /i))) {
    product = mm[1]!;
  } else if (!/^(re:|fwd?:)/i.test(subject) && /enquiry|inquiry/i.test(subject)) {
    // unknown IndiaMART enquiry subject; still try the body
  } else return null;

  const ls = lines(bestText(m));
  // Body product ("I am looking for X ." / "I need X ." / "… while searching for X .") beats the subject (subjects get truncated).
  const joined = ls.join(" ");
  const bodyProduct = joined.match(/I am looking for (.+?) \.(?:\s|$)/)?.[1] ?? joined.match(/I need (.+?) \.(?:\s|$)/)?.[1]
    ?? joined.match(/from IndiaMART while searching for (.+?)\s*\.(?:\s|$)/)?.[1];
  if (bodyProduct) product = bodyProduct.trim();

  const REQ_HEADING = /^Below are (?:my requirements|the requirement details)\s*:?\s*/i;
  const reqStart = ls.findIndex((l) => REQ_HEADING.test(l));
  let req: Record<string, string> = {};
  if (reqStart >= 0) {
    // The heading alone, then "Label : value" lines (older emails, and the HTML since December 2026); or every label
    // and value on the heading's own line (the text part since December 2026).
    const onLine = ls[reqStart]!.replace(REQ_HEADING, "").trim();
    req = onLine ? parseInlineKv(onLine) : parseRequirementLines(ls.slice(reqStart + 1));
    if (onLine && !Object.keys(req).length) req = { Requirement: onLine };
  }

  // The subject's "from <name>"; else the sender's display name ("<buyer> <buyershelpdesk@indiamart.com>").
  const knownName = firstName ?? clean(m.fromName) ?? clean(m.from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]);
  const buyer = clickToCallBuyer(ls) ?? buyerDetailsBuyer(ls, knownName);
  if (!buyer) return null;
  const { contactName, companyName, phone, email, loc, extras } = buyer;
  if (country) loc.country = country;
  const international = !!loc.country && !/^india$/i.test(loc.country);

  return {
    format: "indiamart.enquiry",
    source: "indiamart",
    kind: "enquiry",
    sourceRef: null,
    international,
    confidence: contactName && (phone || email) && product ? "high" : "medium",
    fields: {
      contactName: contactName ?? clean(firstName), companyName, phone, email,
      city: loc.city, state: loc.state, country: loc.country ?? "India",
      productText: clean(product), quantityText: clean(req["Quantity"]), message: reqMessage(req),
    },
    extras,
    // "<Product> Enquiry by Phone on <date> at <time>": the buyer called the company's IndiaMART number.
    ...(/ Enquiry by Phone on /i.test(m.subject) ? { call: true } : {}),
  };
}

const COMPANY_WORDS = /\b(pvt|private|ltd|limited|llp|foods?|products?|industries|traders?|trading|enterprises?|mills?|plant|agro|pharma|co|company|corporation|exports?|impex|solutions|nutrition|organics?|overseas|international|store|mart|centre|center|labs?|sciences?)\b/i;

/** "Kavya Rao Hilltop Food Products Dimapur - 797112, NL" → name/company/city/state (best effort). */
export function splitBuyleadIdentity(line: string): { name: string | null; company: string | null; city: string | null; state: string | null } {
  let s = line.trim();
  let state: string | null = null;
  let city: string | null = null;
  const st = s.match(/,\s*([A-Z]{2})\s*$/);
  if (st && INDIAN_STATE_CODES[st[1]!]) {
    state = INDIAN_STATE_CODES[st[1]!]!;
    s = s.slice(0, st.index).trim();
    // "... Dimapur - 797112" → the word before the PIN is the city.
    const pin = s.match(/^(.*?)\s*([A-Za-z][A-Za-z.]*)\s*-\s*\d{6}$/);
    if (pin) {
      city = pin[2]!;
      s = pin[1]!.trim();
    } else {
      const lastComma = s.lastIndexOf(",");
      if (lastComma >= 0) {
        city = s.slice(lastComma + 1).trim() || null;
        s = s.slice(0, lastComma).trim();
      }
    }
  }
  // Address-like tails after the first comma belong to the address, not the name/company.
  const firstComma = s.indexOf(",");
  if (firstComma >= 0) s = s.slice(0, firstComma).trim();
  s = s.replace(/\s*,\s*$/, "").trim();
  if (!s) return { name: null, company: null, city, state };
  const words = s.split(/\s+/);
  if (words.length <= 2 || (words.length === 3 && !COMPANY_WORDS.test(s))) return { name: s, company: null, city, state };
  return { name: words.slice(0, 2).join(" "), company: words.slice(2).join(" "), city, state };
}

function parseBuylead(m: EmailInput): ParseResult | null {
  const subj = m.subject.match(/^Buyer Details for (.+)$/i);
  if (!subj) return null;
  const ls = lines(bestText(m));
  const start = ls.findIndex((l) => /Buyer'?s Contact Details:?$/i.test(l));
  if (start < 0) return null;
  let i = start + 1;
  if (ls[i] && /✓/.test(ls[i]!)) i++; // verification ticks
  // The buyer line comes before the phone. The HTML layout breaks it into "Name" / "City - PIN, ST".
  const phoneAt = ls.slice(i, i + 4).findIndex((l) => /^\+?\d[\d\s-]{7,}$/.test(l));
  const phoneLine = phoneAt >= 0 ? ls[i + phoneAt] : undefined;
  const identity = phoneAt >= 0 ? ls.slice(i, i + phoneAt).join(" ") : (ls[i] ?? "");
  const email = ls.slice(i, i + 6).map((l) => l.match(/^E-?mail:\s*(\S+@\S+)/i)?.[1]).find(Boolean) ?? null;
  const detailsIdx = ls.findIndex((l) => /^Buylead Details:/i.test(l));
  // "Buylead Details: Product" on one line (text part) or the product on the next line (HTML layout).
  const inlineProduct = detailsIdx >= 0 ? ls[detailsIdx]!.replace(/^Buylead Details:\s*/i, "") : "";
  const product = detailsIdx < 0 ? subj[1]! : inlineProduct || ls[detailsIdx + 1] || subj[1]!;
  const kvFrom = detailsIdx >= 0 ? detailsIdx + (inlineProduct ? 1 : 2) : -1;
  const kvEnd = kvFrom >= 0 ? ls.findIndex((l, n) => n >= kvFrom && /^(Reply To This Message|IndiaMART recommends|Email:)/i.test(l)) : -1;
  const kvLine = kvFrom >= 0 ? ls.slice(kvFrom, kvEnd >= 0 ? kvEnd : kvFrom + 12).join(" ") : "";
  const kv = parseInlineKv(kvLine);
  const id = splitBuyleadIdentity(identity);
  const sells = ls.find((l) => /^Sells:/i.test(l));
  const msgParts = [`Buyer line: ${identity}`];
  if (kvLine) msgParts.push(kvLine);
  if (sells) msgParts.push(sells);
  return {
    format: "indiamart.buylead",
    source: "indiamart",
    kind: "buylead",
    sourceRef: null,
    international: false,
    confidence: id.company ? "medium" : "high",
    fields: {
      contactName: id.name, companyName: id.company, phone: phoneLine ?? null, email,
      city: id.city, state: id.state, country: "India", productText: clean(product), quantityText: clean(kv["Quantity"]),
      message: msgParts.join("\n"),
    },
    extras: kv,
  };
}

function parseReply(m: EmailInput): ParseResult | null {
  const text = bestText(m);
  const ls = lines(text);
  const intro = ls.find((l) => /^You have (?:a|\d+) new messages? from /i.test(l));
  if (!intro && !/via IndiaMART/i.test(m.subject)) return null;
  const im = intro?.match(/from (.+?)\s*,\s*(.+?) regarding (.+)$/i) ?? intro?.match(/from (.+?) regarding (.+)$/i);
  let name: string | null = null, company: string | null = null, product: string | null = null;
  if (im && im.length === 4) [name, company, product] = [im[1]!, im[2]!, im[3]!];
  else if (im) [name, product] = [im[1]!, im[2]!];
  const phone = text.match(/\+\d{1,3}-\d{6,12}/)?.[0] ?? null;
  const email = text.match(/[\w.+-]+@(?!indiamart\.com)[\w-]+\.[\w.]+/i)?.[0] ?? null;
  const start = ls.findIndex((l) => l === intro);
  const end = ls.findIndex((l, i) => i > start && /^(Call|Chat|Regards,?)$/i.test(l));
  const messages = start >= 0 ? ls.slice(start + 1, end > 0 ? end : undefined).join("\n") : null;
  return {
    format: "indiamart.reply",
    source: "indiamart",
    kind: "reply",
    sourceRef: null,
    international: false,
    confidence: phone || email ? "high" : "low",
    fields: { contactName: clean(name), companyName: clean(company), phone, email, productText: clean(product), message: clean(messages) },
  };
}

export function parseIndiaMart(m: EmailInput): ParseResult | null {
  if (!isIndiaMart(m)) return null;
  const addr = extractAddress(m.from);
  if (addr.startsWith("buyleads@")) return parseBuylead(m);
  if (addr.includes("+reply@") || /new messages? for .* via IndiaMART/i.test(m.subject)) return parseReply(m);
  if (addr.includes("+enq@") || /enquiry/i.test(m.subject)) return parseEnquiry(m);
  return null;
}

export function mentionsForeignCountry(text: string): string | null {
  for (const c of FOREIGN_COUNTRIES) {
    if (new RegExp(`\\b${c.replace(/ /g, "\\s+")}\\b`, c.length <= 3 ? "" : "i").test(text)) return c;
  }
  return null;
}
