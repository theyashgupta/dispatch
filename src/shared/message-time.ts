const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const month = new Intl.DateTimeFormat("en", { month: "long" });
const numeric = new Intl.DateTimeFormat(undefined, {
  month: "numeric",
  day: "numeric",
});
const withYear = new Intl.DateTimeFormat(undefined, {
  month: "numeric",
  day: "numeric",
  year: "numeric",
});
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
 * @remarks Adapted from T3 Code. Local calendar dates keep yesterday correct across daylight saving changes.
 */
export function messageTime(at: string | undefined, now: Date) {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = clock.format(date);
  const day = date.getDate();
  const year = date.getFullYear();
  const formatter = year === now.getFullYear() ? numeric : withYear;
  const label =
    date.toDateString() === now.toDateString()
      ? time
      : date.toDateString() === yesterday.toDateString()
        ? `yesterday at ${time}`
        : `${formatter.format(date)} ${time}`;
  return {
    label,
    tooltip: `${time}, ${day}${suffix[ordinal.select(day)]} ${month.format(date)} ${year}`,
  };
}
