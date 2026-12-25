const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const month = new Intl.DateTimeFormat("en", { month: "long" });
const ordinal = new Intl.PluralRules("en", { type: "ordinal" });
const suffix = {
  one: "st",
  two: "nd",
  few: "rd",
  other: "th",
  zero: "th",
  many: "th",
};

/**
 * Format the message label and full date for its tooltip.
 *
 * @remarks Adapted from T3 Code. Keep the full local date available without widening the visible clock label.
 */
export function messageTime(at: string | undefined) {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const time = clock.format(date);
  const day = date.getDate();
  return {
    label: time,
    tooltip: `${time}, ${day}${suffix[ordinal.select(day)]} ${month.format(date)} ${date.getFullYear()}`,
  };
}
