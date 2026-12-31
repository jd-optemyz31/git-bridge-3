// Blast Analyzer — scheduled-service detection.
// The AI decides whether a service was actually booked after the blast. The
// keyword rule below is only a fallback when the AI didn't answer.

const scheduledPattern =
  /\b(you(?:'re| are) (?:all )?(?:booked|scheduled|set|confirmed)|(?:booked|scheduled|confirmed) (?:for|you)|appointment (?:is )?(?:confirmed|set|booked|scheduled)|(?:confirm(?:ing|ed)?|see you)|drop(?:ping)? (?:it|the car|off)|bring(?:ing)? (?:it|the car) (?:in|by)|i(?:'ll| will) (?:be there|bring|drop)|(?:book(?:ed)?|schedule[d]?) (?:me|it|us|an? appointment)|works for me|that works)\b/i;
const dayTimePattern =
  /\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}\/\d{1,2})\b/i;
const strongScheduledPattern =
  /\b(you(?:'re| are) (?:all )?(?:booked|scheduled|confirmed)|appointment (?:is )?(?:confirmed|booked|scheduled|set)|(?:booked|scheduled|confirmed) (?:for|you)|see you (?:at|on|tomorrow|today|then|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i;

export function detectScheduledService(
  thread: { direction: string; text: string }[],
  classification: string,
): boolean {
  if (classification !== "Positive") return false;
  return thread.some((m) => {
    const t = String(m.text || "");
    return strongScheduledPattern.test(t) || (scheduledPattern.test(t) && dayTimePattern.test(t));
  });
}

/** Final scheduled flag: only Positive replies count; the AI's answer wins over keywords. */
export function resolveScheduledService(
  aiScheduled: boolean | null | undefined,
  thread: { direction: string; text: string }[],
  classification: string,
): boolean {
  if (classification !== "Positive") return false;
  if (typeof aiScheduled === "boolean") return aiScheduled;
  return detectScheduledService(thread, classification);
}
