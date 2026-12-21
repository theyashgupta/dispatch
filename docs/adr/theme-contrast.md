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

Require each palette name and read its hex value from the token file at each run.
Check the colour maps because inline variable references can bypass a check for hex values.
Check source token names so a spelling error cannot silently select an inherited colour.
Scan stylesheets and HTML as well as components.

Check rendered mixes separately because raw token pairs omit them.
Keep the Lost chip tint on the resting card surface.
The same tint on the hover surface gave a text contrast ratio of 4.48:1.
Use destructive text on the danger badge because the status colour falls below the text limit.
Check column counts as mixed text and source marks as graphics.
Exclude muted text from soft tints because it does not appear there.
Keep the residual list empty so every new failure stops the check.

## Consequences

Changes to base colours propagate to interaction states.
The status check can read one hex value per signal.

Code: `src/web/styles/tokens.css` (`:root`, `:root[data-theme="light"]`, `::placeholder`),
`scripts/contrast-113.mjs` (`buildDerivedTextPairs`, `checkPairs`),
`scripts/check-invariants.mjs` (`checkStatusColorSingleSource`, `checkStatusColorMechanism`, `checkSourceAccentMechanism`).
