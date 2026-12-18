// "Send WhatsApp message" on the admin contact menus: a wa.me link that opens
// WhatsApp (app or web) on the client's number with a message ready to edit.
// Nothing is sent from the hub, and WhatsApp itself says if the number isn't
// on WhatsApp.
//
// The messages below are first drafts, for the care team to rewrite. Keep
// them short, friendly and free of anything clinical: they go to a phone
// that someone else may see.

import { phoneKey } from "../../supabase/functions/admin-customer-insights/logic.ts";

/** Which message to start from: the page the client was found on. */
export type WhatsAppContext =
  | "progression"
  | "hot_lead"
  | "no_answer"
  | "continue_later"
  | "churn"
  | "bundles"
  | "psychiatry"
  | "assessment"
  | "payment"
  | "general";

/** The message for each page. {name} is the client's first name, {from} who's writing. */
export const WHATSAPP_TEMPLATES: Record<WhatsAppContext, string> = {
  progression:
    "Hi {name}, {from} from Fettle! Just checking in to see how you got on with your last therapy session. If you'd like a hand booking your next one, just reply here.",
  hot_lead:
    "Hi {name}, {from} from Fettle! Sorry we didn't get to chat on your free call. Would you like to pick another time, or is there anything I can help with here?",
  no_answer:
    "Hi {name}, {from} from Fettle! I tried to give you a call but couldn't get through. Is there a good time to chat, or can I help here instead?",
  continue_later:
    "Hi {name}, {from} from Fettle! You mentioned you'd like to pick things up again around now, so I'm just checking in. Would you like help finding a time?",
  churn:
    "Hi {name}, {from} from Fettle! It's been a little while since your last session, so I wanted to check in and see how you're getting on. If you'd like to book in again, I'm happy to help.",
  bundles:
    "Hi {name}, {from} from Fettle! Just a quick note that you still have sessions left in your bundle. Would you like a hand booking your next one?",
  psychiatry:
    "Hi {name}, {from} from Fettle! Just checking in after your appointment. Would you like me to help book your follow-up?",
  assessment:
    "Hi {name}, {from} from Fettle! Just checking in after your assessment. Would you like a hand booking your next step?",
  payment:
    "Hi {name}, {from} from Fettle! Just a quick reminder that payment for your upcoming session hasn't come through yet. You can pay in My Fettle at my.fettle.ie, or reply here and I can help.",
  general: "Hi {name}, {from} from Fettle! Just checking in to see how you're getting on. Is there anything I can help with?",
};

/** The number in international form for wa.me (Irish 08… → 3538…), or null when it can't be one. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const digits = phoneKey(phone);
  // A full international number has at least 10 digits.
  return digits && digits.length >= 10 && digits.length <= 15 ? digits : null;
}

/** First word of a name, or null. */
function firstName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : null;
}

export function whatsappMessage(
  context: WhatsAppContext,
  clientName: string | null | undefined,
  staffName: string | null | undefined
): string {
  const staff = firstName(staffName);
  return WHATSAPP_TEMPLATES[context]
    .replace("Hi {name}, ", firstName(clientName) ? `Hi ${firstName(clientName)}, ` : "Hi there, ")
    .replace("{from} from Fettle!", staff ? `${staff} here from Fettle!` : "it's the care team at Fettle!");
}

/** The wa.me link, or null when there's no usable number. */
export function whatsappLink(
  phone: string | null | undefined,
  context: WhatsAppContext,
  clientName: string | null | undefined,
  staffName: string | null | undefined
): string | null {
  const number = whatsappNumber(phone);
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(whatsappMessage(context, clientName, staffName))}`;
}
