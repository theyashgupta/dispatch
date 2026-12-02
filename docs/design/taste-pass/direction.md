# LOCAL-243 taste pass: direction

The direction for the whole Dispatch web app, in the unslop format (unslop by Damir Sokolovsky, [@heydamir](https://x.com/heydamir), CC BY 4.0). Every proposal in `proposals.md` and every mockup follows it. The audit is in `audit.md`.

## The five lines

- **Product.** Dispatch is a local control room where one developer starts, watches and finishes many Claude Code sessions, each tied to a ticket, a branch and a pull request.
- **Character.** Exact, unhurried, on watch.
- **World.** A dispatcher's console on a night shift: a graphite panel of labelled switches, one terminal lit inside its frame, and lamps that light only when a session needs a person.
- **Moments.** The live terminal in the ticket panel, with the panel chrome quiet around it. The one card or tile that needs an answer, which is the only warm thing on its screen.
- **Signature.** The session lamp: a 6 px dot in the session status colour followed by the state word in mono (`working`, `needs input`, `lost`). It is the one way a session state is shown, on the card, the panel session row, the sidebar board row and the command centre tile.

## What the direction means for each pass

- **Spacing.** One inset per surface. The panel uses 16 px on every row, which is the horizontal half of the contract's reading surface padding. Scan surfaces keep the v3.4 density scale. Equal things get equal heights: action rows 28 px inside cards and rows, 32 px everywhere else.
- **Colour.** The graphite ramp in `tokens.css` stays. The accent stays the "selected or live" signal of the contract's accent row and appears once or twice per screen. One primary button per view. The needs input orange is the warm moment; it is not used for decoration. Brand colours stay inside the brand marks of the content (a PR row, a Linear link), not in navigation.
- **Icons.** Lucide, one size per button size (12 px in a 28 px button, 14 px in a 32 px button, 16 px in an icon button), the colour of the text role. Every icon only button has a tooltip with its name. Reset gets a glyph of its own, because it destroys work.
- **Copy.** Sentence case. Placeholders without an ellipsis. One verb per action across the app. No greeting headline. A fact appears once per screen.
- **Type.** No change to sizes, families or weights without an option picked by Yash. Hierarchy comes from the title having room, not from more weight.
- **Layout.** The title of a ticket gets its own line. Primary action last in an action row, close fixed in the top right corner, back fixed in the top left on a phone. Rare actions move behind one overflow menu, never behind an unlabelled icon.
- **Details.** A mark that is the same on every row is removed from the row. A mark that repeats the column or the group header is shown only when it disagrees.
- **Visuals.** None added. The terminal and the cards are the visuals.
- **Motion.** No change. The only looping motion left is on live state (the working token on the flow edge and the lamp of a working session).

## Template check

Swap the name for another product and the screen should stop fitting: the lamp with a mono state word, the terminal as the lit centre of the panel, and the needs you card as the one warm object belong to a tool that runs agent sessions, not to a generic kanban.
