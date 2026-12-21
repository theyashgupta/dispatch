import type {
  CalendarChoice,
  CalendarMode,
  CalendarSettingsPatch,
} from "../../../../shared/types.js";

export const CALENDAR_MODE_LABELS: Record<CalendarMode, string> = {
  macos: "This Mac's Calendar",
  ical: "iCal URL",
};

/** Keep the first calendar of each title. See docs/adr/calendar-selection.md. */
export function uniqueChoices(
  loaded: readonly CalendarChoice[],
): CalendarChoice[] {
  const seen = new Set<string>();
  return loaded.filter((choice) => {
    if (seen.has(choice.title)) return false;
    seen.add(choice.title);
    return true;
  });
}

export function selectionAfterLoad(
  loaded: readonly CalendarChoice[],
  selected: ReadonlySet<string>,
  previous: readonly CalendarChoice[] | null,
  saved: readonly string[],
): ReadonlySet<string> {
  if (previous === null && saved.length === 0) {
    return new Set(
      loaded.filter((c) => !c.ignoredByDefault).map((c) => c.title),
    );
  }
  const titles = new Set(loaded.map((c) => c.title));
  return new Set([...selected].filter((title) => titles.has(title)));
}

/** The settings patch for Connect or Save. See docs/adr/calendar-selection.md. */
export function settingsDraft(
  mode: CalendarMode,
  choices: readonly CalendarChoice[] | null,
  selected: ReadonlySet<string>,
  saved: readonly string[],
): CalendarSettingsPatch {
  if (mode !== "macos" || choices === null) return { mode };
  if (saved.length > 0) return { mode, calendars: [...selected] };
  const defaults = choices.filter((c) => !c.ignoredByDefault);
  const isDefault =
    selected.size === defaults.length &&
    defaults.every((c) => selected.has(c.title));
  return { mode, calendars: isDefault ? [] : [...selected] };
}
