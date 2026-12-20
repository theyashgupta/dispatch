# Preserve contrast across theme surfaces

Status: accepted

## Context

The browser placeholder grey falls below the text contrast floor on light columns and all dark tiers.
The status colour check expects one hex value per signal name.

## Decision

Use the accent for interaction and selection.
Reserve the destructive signal for graphics and fills.
Give destructive text a separate colour with at least 4.5:1 contrast on each tier and the Lost chip tint.
Use a separate danger button fill so the white label meets 4.5:1 at rest and on hover.
Set the placeholder colour explicitly.
Keep light syntax colours at 4.5:1 or more on each surface tier.
Darken the Claude mark for 3:1 on light surfaces.
Keep the QR surface white in both themes so the code scans.

Keep each signal hex in the root rule.
Mix it with black in the light theme in the proportion for that signal.
Use source tokens only through `SOURCE_ACCENT`.
Derive hover and pressed colours from the base surfaces.

## Consequences

Changes to base colours propagate to interaction states.
The status check can read one hex value per signal.

Code: `src/web/styles/tokens.css` (`:root`, `:root[data-theme="light"]`, `::placeholder`).
