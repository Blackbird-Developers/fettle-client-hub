// Saved replies ("macros") for the Inbox. Written from the team's own chat
// replies (Nov to Dec 2026): same friendly voice, with a clear next step in
// each. Picking one only fills the reply box; staff read, edit and send.
//
// Placeholders: {first_name} is the visitor, {my_name} the staff member.
// Both are filled by fillMacro, which also tidies the sentence when a name
// isn't known. Text in [square brackets] is for staff to replace by hand.
//
// Chat messages are plain text, so no markdown here.

export interface ChatMacro {
  id: string;
  title: string;
  group: MacroGroup;
  body: string;
}

export const MACRO_GROUPS = [
  "Start and finish",
  "Finding a therapist",
  "How it works and prices",
  "Bookings and receipts",
  "Assessments",
  "Other questions",
  "Safety",
] as const;
export type MacroGroup = (typeof MACRO_GROUPS)[number];

const CONSULTATION_URL = "https://fettle.ie/free-consultation/";
const SESSIONS_URL = "https://my.fettle.ie/sessions";

export const CHAT_MACROS: ChatMacro[] = [
  {
    id: "greeting",
    title: "Greeting",
    group: "Start and finish",
    body: "Hi {first_name}, {my_name} here from Fettle. How can I help today?",
  },
  {
    id: "delay",
    title: "Sorry for the delay",
    group: "Start and finish",
    body: "Hi {first_name}, {my_name} here from Fettle. Apologies for the delay in getting back to you.",
  },
  {
    id: "closing",
    title: "Closing",
    group: "Start and finish",
    body: "You are very welcome, {first_name}. If you need anything else, we are here Monday to Friday, 9 to 5. Take care.",
  },
  {
    id: "choose-therapist",
    title: "Help me choose a therapist",
    group: "Finding a therapist",
    body: `Hi {first_name}, {my_name} here. I can help you with this. We have around 50 therapists, so two quick questions will narrow it down:

1. Is it for individual, couples or youth therapy?
2. Is there a topic you would like to focus on, or anything you would prefer in a therapist?

If you would rather talk it through, you can book a free consultation here: ${CONSULTATION_URL}`,
  },
  {
    id: "therapist-suggestions",
    title: "Therapist suggestions",
    group: "Finding a therapist",
    body: `Thanks {first_name}. Based on what you have told me, these therapists would be a good fit:

- [name and profile link]
- [name and profile link]

You can read their profiles and book straight from the page. Would you like me to check who has the earliest availability?`,
  },
  {
    id: "specific-therapy",
    title: "A specific therapy or language",
    group: "Finding a therapist",
    body: `Hi {first_name}, thanks for reaching out. Yes, we have therapists who offer [type of therapy or language]. Here is a profile to look at: [profile link]

Sessions are €95, or less per session with a bundle. Would you like me to check their availability?`,
  },
  {
    id: "therapist-unavailable",
    title: "Therapist fully booked or no longer with us",
    group: "Finding a therapist",
    body: `Hi {first_name}, I am sorry, [therapist] is not available to book at the moment. I would be glad to find you another therapist with a similar background and approach. Is there anything that matters most to you in the match, for example health insurance cover or session times?`,
  },
  {
    id: "first-time",
    title: "First time, not sure what to say",
    group: "Finding a therapist",
    body: `Hi {first_name}, that is completely fine, and you are very welcome. You do not need to have anything prepared. Most people start with a free consultation, a short call where we listen and help you find the right therapist: ${CONSULTATION_URL}

Or tell me a little about what you are looking for, and I will suggest someone.`,
  },
  {
    id: "how-it-works",
    title: "How does it work?",
    group: "How it works and prices",
    body: `Hi {first_name}, happy to explain. All Fettle sessions are online by video, so you can join from anywhere private and comfortable.

1. Choose a therapist on our site, or tell me what you are looking for and I will suggest a few.
2. Pick a time that suits you and book online.
3. You will get a confirmation email with your session link.

A single session is €95, and bundles bring the cost per session down. Would you like help choosing a therapist?`,
  },
  {
    id: "online-only",
    title: "Online or face to face",
    group: "How it works and prices",
    body: "Hi {first_name}, all our sessions are online by video. Many clients find it easier to fit in, and you can choose from therapists across Ireland. Would you like help finding one?",
  },
  {
    id: "prices",
    title: "Prices and bundles",
    group: "How it works and prices",
    body: `Hi {first_name}, here are our prices for individual therapy:

- Single session: €95
- 3 sessions: €271.50 (save €13.50)
- 6 sessions: €528 (save €42)
- 9 sessions: €765 (save €90)

With a bundle you book each session when it suits you, and you get a receipt for every session for your insurer. Youth and couples prices are a little different. Would you like those?`,
  },
  {
    id: "affordable",
    title: "Looking for something more affordable",
    group: "How it works and prices",
    body: `Hi {first_name}, I understand, and thank you for asking. A few things can help with the cost:

- Bundles lower the price per session, down to €85 with 9 sessions.
- Klarna is available at checkout to spread the payment.
- Many health insurers cover part of the cost. We give you a receipt after every session.

You are also welcome to book a free consultation first: ${CONSULTATION_URL}`,
  },
  {
    id: "booking-missing",
    title: "Booking not showing or no confirmation",
    group: "Bookings and receipts",
    body: `Hi {first_name}, sorry about that, let me check it for you. Could you tell me:

1. The date and time you booked
2. The therapist's name
3. The email address you used

I will confirm it as soon as I have found it.`,
  },
  {
    id: "booking-confirmed",
    title: "Booking found and confirmed",
    group: "Bookings and receipts",
    body: `Thanks {first_name}. I can see your session with [therapist] on [date] at [time], and it is confirmed. It will also show under Sessions in My Fettle: ${SESSIONS_URL}`,
  },
  {
    id: "details-updated",
    title: "Details updated",
    group: "Bookings and receipts",
    body: "Hi {first_name}, that is updated for you now. Is there anything else I can help with?",
  },
  {
    id: "missed-call",
    title: "Missed or late call",
    group: "Bookings and receipts",
    body: "Hi {first_name}, I am very sorry about that. Let me look into it straight away. Could you confirm the therapist's name and the number or email you booked with? I will come back to you in a few minutes.",
  },
  {
    id: "receipt",
    title: "Receipt for insurance",
    group: "Bookings and receipts",
    body: "Hi {first_name}, of course. I will have the receipt sent to your email today.",
  },
  {
    id: "insurance",
    title: "Insurance and accreditation",
    group: "Bookings and receipts",
    body: `Hi {first_name}, good question. Our therapists are accredited with recognised professional bodies such as the IACP (Irish Association for Counselling and Psychotherapy) or the PSI (Psychological Society of Ireland). Insurers usually ask which body your therapist belongs to, and it is shown on each therapist's profile.

If you tell me your insurer, I can point you to therapists they are likely to accept. It is always worth confirming cover with your insurer directly.`,
  },
  {
    id: "assessment",
    title: "Assessments: how it works and cost",
    group: "Assessments",
    body: `Hi {first_name}, thanks for getting in touch. Our clinical psychology assessment is done in stages, so you only go further if it is clinically appropriate.

Stage 1: Pre-assessment and initial consultation (€89)
- A questionnaire to complete beforehand
- A 30-minute online consultation with a clinical psychologist
- They advise whether a full assessment is recommended

Stage 2: Full clinical assessment (€390)
- A 90-minute online assessment with a clinical psychologist

Diagnostic report and treatment plan (€360)
- A written report, with a formal diagnosis where clinically appropriate
- Yours to share with your GP or another professional

Klarna is available at checkout, and many insurers cover assessments. Would you like me to check availability?`,
  },
  {
    id: "therapy-or-assessment",
    title: "Not sure between therapy and an assessment",
    group: "Assessments",
    body: `Hi {first_name}, thank you for sharing this with us. You do not have to decide between the two today. A good first step is a session with one of our therapists, who can listen and talk through what would help. If an assessment then makes sense, we can refer you to our clinical psychology team.

Would you like me to suggest a therapist, or would a free consultation suit better? ${CONSULTATION_URL}`,
  },
  {
    id: "recruitment",
    title: "Therapist asking about joining Fettle",
    group: "Other questions",
    body: `Hi {first_name}, thanks for your interest in joining us. You can apply here: https://fettle.ie/recruitment/

We review every application, and when we are hiring we will be in touch about next steps.`,
  },
  {
    id: "not-offered",
    title: "Something we do not offer",
    group: "Other questions",
    body: `Hi {first_name}, thank you for getting in touch. Fettle is an online therapy service, so we are not able to help with [what they asked for]. For that, your GP or local pharmacy is the best place to start.

If talking to a therapist would help, I would be glad to find someone for you.`,
  },
  {
    id: "hard-time",
    title: "Someone going through a hard time",
    group: "Safety",
    body: `Hi {first_name}, thank you for reaching out. I am sorry you are going through so much right now. This chat is for booking and questions, but I can help you get to someone to talk to quickly.

Would you like me to find a therapist with availability in the next few days? If you tell me what kind of support you are looking for, I will suggest someone.

If you need to talk to someone right now, the Samaritans are free on 116 123, any time.`,
  },
  {
    id: "crisis",
    title: "Immediate risk or crisis",
    group: "Safety",
    body: `{first_name}, I am glad you told us. Your safety matters most right now.

- If you are in immediate danger, call 999 or 112.
- Samaritans, free, any time: 116 123
- Text About It, free, any time: text HELLO to 50808
- Pieta, free, any time: 1800 247 247

Fettle is not an emergency service, but we are here for ongoing support whenever you are ready.`,
  },
  {
    id: "domestic-abuse",
    title: "Domestic abuse",
    group: "Safety",
    body: `Your safety and wellbeing are our immediate priority. We would strongly encourage you to contact a specialist domestic abuse support service that can provide confidential advice, practical assistance and help you explore your options.

- Women's Aid: 1800 341 900 (available 24/7)
- Men's Aid Ireland: 01 554 3811

If you feel you are in immediate danger, please contact the Gardaí on 999 or 112.

We would also be happy to discuss ongoing psychological support through Fettle, alongside the specialist assistance available to you.`,
  },
];

/** "aoife byrne" becomes "Aoife"; anything that isn't a plain name becomes null. */
export function firstNameOf(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!/^[\p{L}'’-]{2,30}$/u.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/**
 * Fills the names into a macro. When a name isn't known the sentence is
 * tidied instead of left with a gap: "Hi {first_name}," becomes "Hi,".
 */
export function fillMacro(body: string, names: { firstName?: string | null; myName?: string | null }): string {
  const first = names.firstName?.trim() || null;
  const me = names.myName?.trim() || null;
  let text = body;

  if (me) {
    text = text.split("{my_name}").join(me);
  } else {
    text = text
      .replace(/\{my_name\} here from Fettle\./g, "thanks for getting in touch with Fettle.")
      .replace(/\{my_name\} here\./g, "thanks for getting in touch.");
  }

  if (first) {
    text = text.split("{first_name}").join(first);
  } else {
    text = text
      .replace(/^\{first_name\}, (\w)/, (_all, letter: string) => letter.toUpperCase())
      .replace(/ \{first_name\},/g, ",")
      .replace(/, \{first_name\}\./g, ".")
      .replace(/ \{first_name\}\./g, ".");
  }
  return text;
}

/** Macros whose title or text contains every word of the search. */
export function searchMacros(query: string, macros: ChatMacro[] = CHAT_MACROS): ChatMacro[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return macros;
  return macros.filter((macro) => {
    const haystack = `${macro.title} ${macro.group} ${macro.body}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
