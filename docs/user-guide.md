# Dispatch user guide

This guide explains boards, groups and loops in Dispatch. It covers boards, the board setup, the board policy, groups, loops, budgets, usage limits and handoff. It also lists the seeded playbooks and the manual scripts that Dispatch replaces.

## Boards, groups and the supervisor

Dispatch runs Claude sessions in tmux. Three parts work on top of these sessions.

- **Boards.** A board holds the tickets, the repositories and the policy of one project.
- **Groups.** A group is one session that works on several tickets. You start a group from the board.
- **Supervisor.** The supervisor is part of the Dispatch server. It watches every live session of a board. It sends the fixed prompts that need no judgment, such as a continue prompt, a handoff request or a resume.

A loop is a roadmap that a group session runs unit by unit. The supervisor reads the loop files to follow the progress.

## Boards

### Create a board

1. Press `Cmd+K` (or `Ctrl+K`) to open the command palette.
2. Choose **Manage boards**. On the boards page, choose **New board**. The dialog **New board** opens.
3. Fill the fields. Only **Name** is required. The repository rows and **Advanced** are optional. **Advanced** is closed at first. It holds **Key**, **Folder** and **Linear team keys**.

| Field                | What to enter                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Key**              | 2 to 6 capital letters or digits. The key starts with a letter. You cannot change the key later. `LOCAL` and `GROUP` are reserved. |
| **Name**             | The name of the board.                                                                                                             |
| **Folder**           | The folder in which Dispatch makes one folder for each session.                                                                    |
| **Repository path**  | The path of a git repository. Choose **Add repository** to add more rows.                                                          |
| **Base branch**      | The base branch of that repository.                                                                                                |
| **Check command**    | The check command of that repository. The row shows the placeholder `npm run check`.                                               |
| **Linear team keys** | Linear team keys, separated by commas. New Linear issues of these teams go to this board.                                          |

4. Choose **Create**. The dialog closes, the message "Created board <name> (<KEY>)" shows and Dispatch opens the new board.

Dispatch derives the key from the name when you give no key. When you give no folder, Dispatch makes the folder `<workspaces root>/<key>`. The form shows an error under a field that is empty or wrong. **Key**, **Folder**, **Repository path**, **Base branch**, **Check command** and **Linear team keys** are optional. An empty **Check command** becomes `npm run check`. Enter the folder and the repository path as absolute paths.

In the dialog, **Browse** next to **Repository path** opens the folder browser. Choose a git folder to fill the path. In **Advanced**, **Key** and **Folder** have placeholders that show the values Dispatch uses when you leave them empty.

The key must be new. Dispatch refuses a key that another board or a Linear team already uses. A board can have no repository. Add a repository later in the board settings. The server can also make a local repository in `<board folder>/<lowercase key>`.

### Switch boards

The sidebar has a **Boards** section at its end, after the System group. It lists every active board, in list order. The board you are on is marked. Each row shows the number of items that need attention and the number of cards with a live session, excluding parked sessions. Select a row to open the kanban board of that board. The last row, **Create board**, opens the create dialog.

Select the label **Boards** to fold or unfold the section. Press `Enter` or `Space` on the label to do the same. When the sidebar is narrow, the section is one icon that opens the boards page. On a phone, the section shows in the sidebar sheet, and the sheet closes when you select a board.

Press `B` to open the command palette with the boards only. Type to filter the boards. The palette lists **Switch to board** for each active board except the current one, then **Manage boards** and **Create board**. `B` does nothing while you type in a text field or while a dialog is open. Select a board in the palette to show the same page on that board.

The address of a board page holds the board key. The pages with a keyed address are the board (`/boards/<key>`), the inbox (`/boards/<key>/inbox`) and the board settings (`/boards/<key>/settings`). The other pages keep the `board` search parameter, for example `/tickets?board=<key>`. The old addresses, such as `/board` and `/inbox`, still open the same pages. An old link to the dashboard or the orchestrator, such as `/dashboard` or `/boards/<key>/orchestrator`, opens the board.

### Split the board view

On a screen 1024 px wide or wider, you can show two boards at once.

1. Open a board. Choose **Split** at the right end of the search row. Dispatch opens the first other active board beside the first one. **Split** is off when no other board exists.
2. In the second pane, use the **Board** list to choose another board.
3. Use **Side by side** or **Stacked** to put the second board beside or below the first one.
4. Drag the divider **Resize boards** to change the size of the panes. Dispatch remembers the size for each direction.
5. Choose the close button of a pane (**Close <board name> pane**). The other board stays. Closing the first pane keeps the second board and opens it as the one board.

You can also open the palette (`Cmd+K`) and choose **Split board view** or **Close split view**.

The address holds the split, for example `/boards/LOCAL?split=OPS&dir=column`. A reload opens the same two boards, and Back undoes a change. Below 1024 px only the first board shows and the split controls are hidden. The address keeps the split, and the split shows again on a wider screen. The pane with the colored top border is the active pane.

### Create a board from the palette

1. Press `Cmd+K` (or `Ctrl+K`). Choose **Create board**.
2. Type the board name in the field **Board name**. Press `Enter`.
3. Dispatch shows the message "Created board <name> (<KEY>)" and opens the board.

An empty name does nothing. Press `Escape` to go back to the command list. If Dispatch refuses the name, it shows the reason and keeps the palette open.

### Create a board from the Ask page

Write "create a board called <name>" on the **Ask** page. Dispatch creates the board with the default values. The answer gives the key and the link **Open <name>**. If you write "create a board" with no name, Dispatch asks "What should the board be called?". Write the name, or write "cancel".

### Manage boards

**Manage boards** opens the boards page. The table has the columns **Name**, **Key**, **Repositories**, **Running**, **Open groups**, **Attention** and **Loops**. The **Loops** column shows each running loop as a group id and a percent, for example `ORC-6 40%`.

The row menu **Board actions** has three items.

- **Open board** opens the board.
- **Edit** opens the board settings page (see "Board settings"). You can change the name, the team keys and the repositories. The key and the folder do not change.
- **Archive** hides the board from the **Boards** section. The cards and sessions stay. The item is off while sessions run on the board. Restore the board from **Archived boards** with **Restore**.

### Board settings

Choose **Edit** in the row menu **Board actions**, or open `/boards/<key>/settings`. The page changes the name, the repositories and the Linear team keys of the board. It also holds the board policy (see "Board policy"). The key does not change. An active board shows **Create a repository here**. It makes the repository `<folder>/<lowercase key>`.

### Start a card on a board with no repository

If the board has no repository, **Start** shows "This board has no repository." and three actions.

- **Start without a repository** runs the session in the board folder.
- **Create a repository here** makes the repository and selects it. Then choose **Start**.
- **Add a repository** opens **Browse**. Choose a git folder. Dispatch adds it to the board and selects it.

### The default board

`LOCAL` is the default board. It is the board that Dispatch shows when no other board is selected.

- You cannot archive it.
- Its repositories come from **Settings**, **Workspaces**. A change on its board settings page also changes that list. The page shows the repository path only.
- Its supervisor starts **Off**. A new board starts with the supervisor **On**.

## Board setup

A board needs repositories and a policy.

### Repositories

Add the repositories when you create the board, or choose **Edit** later. Each repository has a path, a base branch and a check command.

### Board policy

To open the policy form of a board:

1. If the board does not exist, create it (see "Create a board").
2. Open the board settings page (see "Board settings").
3. Find the policy form on that page.

Only you can change the policy.

| Label                                    | Allowed values                                                   | Default                     |
| ---------------------------------------- | ---------------------------------------------------------------- | --------------------------- |
| **Loops at once**                        | A whole number from 1 to 10                                      | 3                           |
| **Free memory floor (MB)**               | A whole number from 0 to 65536. 0 turns the floor off            | 1024                        |
| **Swap ceiling (MB)**                    | A whole number from 256 to 65536                                 | 8192                        |
| **Loop model**                           | **Session settings**, or a model with the effort `high` or `max` | **Session settings**        |
| **Default account**                      | **Use the active account**, or an account                        | **Use the active account**  |
| **Group playbook**                       | **None**, or a playbook name                                     | **None**                    |
| **Messages from other sessions (loops)** | **Refuse (default)**, **Accept**, **Hold for review**            | **Refuse (default)**        |
| **Handoff at context percent**           | A whole number from 10 to 95                                     | 50                          |
| **Hard handoff at context percent**      | A whole number above the handoff percent, up to 100              | 80                          |
| **At a usage limit**                     | **Wait for the reset**, **Stop and ask me**                      | **Wait for the reset**      |
| **Budget per group (USD)**               | An amount above 0 and at most 100000, or empty for **No limit**  | Empty (**No limit**)        |
| **Budget warning (%)**                   | A whole number from 1 to 99                                      | 80                          |
| **Supervisor**                           | **On**, **Off**                                                  | **On** (**Off** on `LOCAL`) |

Notes on the fields:

- **Memory floor and swap ceiling.** Dispatch reads the memory of this Mac every 15 seconds. When free memory is below the board's memory floor (default 1024 MB) or swap used is above its swap ceiling (default 8192 MB), Dispatch refuses a group start. A card start and a resume of a lost session wait instead: Dispatch reads the memory again every 30 seconds for up to 30 minutes, the card shows "Waiting for memory…", and the start or the resume continues when memory recovers. After 30 minutes it fails with the reason, for example "free memory 812 MB is below the 1024 MB floor after 30 minutes of retries". The refusal names the reading and the limit, for example "free memory 812 MB is below the 1024 MB floor". On Linux there is no reading and nothing is refused. A start, a group start or a resume that Dispatch refuses for memory shows the reason in the usual place for that action. See also "Memory and paused loops".
- **Loops at once** is the concurrency cap of the board. It covers groups and the blocked cards that Dispatch starts by itself. The blocked start and the boot resume wait while the board is at the cap. A card or group in Agent done frees its slot.
- **Loop model**: The model and effort of the sessions of a group. When you choose a model, Dispatch starts each group session with that model and effort, and it ignores any model or effort in the Settings Claude arguments. When you choose **Session settings**, Dispatch uses the Settings.
- **Default account**: the account that a card of this board starts on when the card has no account of its own. The start dialog then shows "Board default". **Use the active account** sets no default. A signed-out account or an account with no folder is off in the list and shows the reason. You can choose an account at its limit: the start dialog handles the limit at each start. The field shows only when Dispatch has two accounts or more. When the stored account was removed, the field shows **Use the active account** and the line "The old default account is gone. Save the policy to clear it."
- **Group playbook**: the playbook of a blocked card that Dispatch starts by itself when the card has no playbook of its own. When the playbook no longer exists, the card starts with no playbook. When the stored name is not in the list of playbooks, the select shows it as "<name> (not found)", and **Save policy** keeps the name.
- **Messages from other sessions (loops)**: how a Roadmap Loop session of this board treats a message from another Claude session on this computer. **Refuse (default)** blocks the message. **Accept** delivers it. **Hold for review** shows a dialog in the session. The supervisor denies that dialog only when the board supervisor is **On**. When it is **Off**, you answer the dialog in the terminal. The value applies at the next session start.
- **Supervisor**: **On** lets the supervisor watch the loops of this board.
- Choose **Save policy** to save. The button is off until a field changes. The message "Policy saved." confirms the save.
- The number fields are text inputs. The form checks the ranges while you type and shows an error under the field. **Save policy** saves nothing while a field has an error.

The server accepts wider number ranges than the form does. The form ranges in the table are the ones to use.

### Messages from other Claude sessions

Another Claude session on this computer can send a message to a session that Dispatch started. To set how a session that you start from a ticket treats these messages:

1. Open **Settings**.
2. Open **Board**.
3. In **Messages from other Claude sessions**, choose **Accept**, **Hold for review** or **Refuse**. The default is **Accept**.
4. Choose **Save**.

The page says: "Applies to sessions that you start from a ticket. Roadmap Loop sessions refuse these messages unless the board policy or the start request sets a value. A running session keeps its value until it restarts."

A session that runs a playbook whose name starts with "Roadmap Loop" uses the board policy value (see "Board policy"). The start route also accepts the field `crossSessionInbound` for one card; the card keeps that value for each later launch only when the request starts the session of the card itself. A "start another session" request applies the value to the first launch of that new session only.

A session that starts without hooks gets no settings file, so this value does not apply to it. A session starts without hooks when the status channel is the pane, when the Claude CLI is below the hooks version, or when hooks are off.

## Groups and loops

### How a group starts

A group is one session for several tickets.

1. On the board, hold `Cmd` (or `Ctrl`) and click two or more cards in **To Do**. Group cards and cards already in a group cannot join. A card cannot join while it is starting or if it still has a terminal, conversation ID, branch or session folder. A failed first start is fine if it left only an error and an empty session record. You can still move cards with session history together.
2. Choose **Start N as group** in the selection bar. The dialog **New group** opens.
3. Check the **Title**, the **Repositories** and the **Playbook**. Dispatch can suggest a title.
4. Type an optional direction. It applies to the whole group.
5. Choose **Start group**.

### The loop files

A loop is a roadmap that the group session runs. The session writes the loop files. The loop reader of Dispatch only reads them. The supervisor makes one change: it renames the engine file at the end of a loop. Paths are relative to the session folder of the group.

| File                                    | What it holds                                                                                            |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `ROADMAP*.md`                           | The units of the roadmap, the status of each unit and the path of each unit PRD.                         |
| `.roadmap/<slug>/progress.md`           | The current unit and phase, and the branch of each unit.                                                 |
| The unit PRD                            | The phases of the unit, as headings of the form `### Phase <N>:`. A line `Retry budget` gives the limit. |
| `.planning/<slug>-unit-<N>/state.md`    | One line for each passed phase gate.                                                                     |
| `.planning/<slug>-unit-<N>/attempts.md` | One line for each failed attempt.                                                                        |
| `.claude/ralph-loop.local.md`           | The loop engine file. It shows if the loop is active. The supervisor renames it to `.done` at the end.   |
| `.roadmap/<slug>/resume.md`             | The resume prompt that the loop writes at a handoff.                                                     |

Dispatch reads these files again when a file changes and every 60 seconds. A bad or missing file gives a partial result. It never stops the board.

### How progress shows

The boards page **Loops** column shows each running loop as a group id and a percent. The card detail panel of a group card shows its cost, for example "Cost $12.40 of $20.00".

## Memory and paused loops

Dispatch reads the memory of a Mac every 15 seconds. Off macOS there is no reading.

The two limits are **Free memory floor (MB)** (0 to 65536, where 0 turns the floor off) and **Swap ceiling (MB)** (256 to 65536). Set them in the board policy (see "Board policy"). When a group start is refused for memory, or a card start or a resume still has no memory after 30 minutes, Dispatch shows the reason, for example "free memory 812 MB is below the 1024 MB floor".

When free memory is below the floor and a start or a resume must wait or be refused, Dispatch first stops Claude in each finished session on the board. A finished session is a card in **Agent done** or **Done**, or a card whose loop has closed. Dispatch does not stop a loop that still runs or a paused card. The card keeps its terminal text and its column, its session badge shows **Released**, and you can still choose **Run Claude**. Dispatch then waits up to 30 seconds for memory to come back before it waits longer or refuses.

To stop a loop by hand:

1. Open the card of a loop that has a live session. The card panel header shows **Pause** next to **Reset**.
2. Choose **Pause**. Dispatch stops Claude and the commands that it runs until you resume the loop. The terminal stays usable, and keys that you type while the loop is paused reach Claude after the resume. On a narrow panel the button shows only its icon and keeps the name **Pause**.
3. The card shows a paused badge. The panel shows a note. The note reads "Paused. Resume it when you are ready." after you pause the loop. It reads "Paused for memory. Dispatch resumes it when swap falls." when Dispatch paused the loop because of memory.
4. Choose **Resume** in the same place to continue the loop.

**Run Claude** is off on a paused card. Its tooltip reads "Resume the loop first". When a pause or a resume fails, a message names the reason.

## Inbox

The Inbox lists the things that wait for your decision. It shows the Linear Inbox cards.

GitHub, Calendar and Meeting items do not show in the Inbox. They stay on their own pages.

### Act on a row

Select a row, then press a key. Each key acts on the selected row only. You can also choose the button on the row.

| Action      | Key | What it does                                                                                        |
| ----------- | --- | --------------------------------------------------------------------------------------------------- |
| **Allow**   | `y` | Opens the Start dialog. The dialog has the playbook picker. Choose a playbook to start the session. |
| **Dismiss** | `d` | Hides the row. A toast shows **Undo**. Choose **Undo** to bring the row back.                       |
| **Restore** | `r` | Brings a dismissed row back. It works on a dismissed row only.                                      |

### Dismissed rows

The toggle **Dismissed (n)** shows the rows that you dismissed. The number n is the count of dismissed rows. Choose the toggle again to hide them. With no dismissed row the list shows "No dismissed items."

## Pull requests

The **Pull requests** page lists every open pull request of the board repositories. It also lists the pull requests that wait on you and the pull requests that your sessions opened.

A board repository is a repository that a board holds. Dispatch reads the `origin` remote of each board repository. It uses the remote only when the remote is on github.com. Dispatch skips a repository that has no GitHub remote. Dispatch also skips every repository of an archived board. Dispatch reads the list of remotes again every 10 minutes.

### The table

The table has these columns:

- The number of the pull request. It links to the pull request on GitHub.
- The title.
- The author.
- The repository.
- The state.
- The checks.
- The age.
- The linked card.

At a narrow width the table shows only the number, the title and the state. The wide table also has a **Review** button on each row.

The state is one of these texts. Dispatch shows the first text that applies, in this order:

1. "Draft"
2. "Review requested from me"
3. "Changes requested"
4. "Approved"
5. "Open"

### Filters

The filter bar has four controls. A row must pass every control that you set.

- **Mine** shows only the pull requests that you wrote. Dispatch compares the author with your GitHub login and ignores case.
- **Review requested** shows only the pull requests with the state "Review requested from me".
- The **Author** select shows the pull requests of one author.
- The **Repository** select shows the pull requests of one repository.

### Empty table

The table shows one of these texts when it has no row:

- "No open pull requests in the board repositories."
- "No board repository has a GitHub remote."
- "No pull requests match the filters."

The page shows the third text when pull requests exist but the filters hide all of them.

### More than 100 pull requests

Dispatch reads up to 1000 open pull requests of the board repositories, 100 per page. If GitHub has more, Dispatch cuts the list. The page then shows this note: "Some pull requests may be missing: a GitHub search matched more than 1000 results or did not finish, or an organization needs SAML single sign-on."

The page shows the same note in two more cases. In the first case, GitHub answers the open pull request search with an error and with some pull requests. Dispatch keeps the pull requests that GitHub returned and writes the error messages to the server log. In the second case, the open pull request search fails. Dispatch then keeps the pull requests that wait on you and the pull requests that your sessions opened. A rate limit or an authentication error still fails the whole poll.

### Review a pull request

Choose **Review** on a row or in the detail pane. Dispatch does these steps:

1. It makes one card for the pull request. If you choose **Review** again, Dispatch opens the same card. The card goes on the board that you are on, if that board has a repository for the pull request. If not, the card goes on the first open board that has one.
2. It switches the page to the board of the card, if that board is not the board that you are on.
3. It moves the card to To Do.
4. It opens the Start dialog. The dialog lists only the playbooks that have the tag `review`. The playbook "Review a pull request" is selected.

The Start dialog has the review prompt as the extra direction. Start the session from the dialog.

Dispatch matches the pull request to a repository by the GitHub name of the `origin` remote. It ignores case. The session starts in the worktree of that repository on the local branch `review/pr-<number>`. The branch is at the head of the pull request. The other repositories of the workspace stay on the normal card branch. The first prompt of the session names the branch `review/pr-<number>` for the matching repository only. The prompt tells the session to post nothing to GitHub until you approve it in the session.

The card stores the path of the repository that Dispatch matched. The Start dialog of a review card selects the registered folder that is this path or holds this path. If more than one folder holds the path, the dialog selects the longest folder. You can select another folder.

If you tick the repositories in the Start dialog and none of them has the pull request repository as its `origin`, the start fails at the step "creating worktrees".

The **Pull requests** page hides a pull request when the card of the pull request is in Done. A review card that is not in Done keeps the row of its pull request on every board that holds the repository, also when the card is on another board.

If the card is already past To Do, Dispatch opens the card. It does not start a second session.

If no open board has a repository that matches the pull request, the page shows the notice "No board repository matches this pull request." If GitHub is not connected, the page shows the notice "GitHub is not connected. Connect it in Settings."

### The header of a review card

A review card shows a header block for its pull request. The block has these parts:

- The link "PR #<number>". It opens the pull request on GitHub.
- The checks state: "Checks passing", "Checks failing" or "Checks pending".
- The verdict. It is the text after "Review verdict: " in the last DONE line of the session.

The block shows no verdict until the session writes a DONE line with "Review verdict: ".

## Budgets and usage limits

### Budget per group

The field **Budget per group (USD)** sets a cost limit for each group. The cost of a group is the sum of the costs of its sessions, as the status line reports them. The card detail panel of a group card shows the cost, for example "Cost $12.40 of $20.00", or "Cost $12.40" with no budget.

- The supervisor checks the cost when the last gate of a loop changes.
- When the cost has reached the budget, the session moves to **Needs input** with the reason "budget". The supervisor sends no key to the loop.
- To continue, raise or remove the budget in the board policy. The supervisor clears the budget reason within one minute. Then type a continue line in the card terminal.

The usage meters of the Claude account come from the status line of the sessions. No control offers usage credits.

### Usage limits: wait or stop

Claude shows a usage limit dialog when the account reaches its limit. The field **At a usage limit** decides what the supervisor does.

**Wait for the reset** (`wait`, the default):

1. The supervisor selects the wait or stop row of the dialog. It presses Enter only after a new capture of the pane shows the cursor on that row.
2. It never selects a row that offers usage credits. If it finds no safe row, it does not press Enter. The session moves to **Needs input**.
3. If another account of the chain has weekly headroom, the supervisor moves the session to the account with the most headroom and the loop continues there. A pinned session does not move. The steps below apply when no account has headroom.
4. It finds the reset time in the pane. If the pane gives none, it uses the usage poll of the account. If that gives none, it waits 5 hours from the dialog.
5. Two minutes after the reset, it sends one continue prompt.
6. If the loop waits for a handoff, the supervisor leaves the automatic continue and starts a fresh session after the reset.

**Stop and ask me** (`stop`):

1. The supervisor answers the dialog in the same safe way.
2. The session moves to **Needs input** with the reason "usage_stop". The supervisor sends nothing more.
3. After the limit resets, open the card and type a continue line in the card terminal.

Only you resume a loop that stopped at a usage limit or a budget.

### Claude accounts

On the **Accounts** page, check the state beside each Claude account.

- **Available** means the account has allowance.
- **Near limit** means a usage window is at 80 percent or more.
- **Limited** means a usage window is full. The row shows when the account resets.
- **Logged out** means the saved login has expired or Claude confirmed that the account is signed out. Choose **Log in again** on the connected account.
- **Renewing the login** means Claude is refreshing the saved login. Wait for it to finish. You can keep using other accounts.
- **The login renewal does not respond** appears after ten minutes. Dispatch leaves Claude running to protect the saved login. Until renewal finishes, you cannot start a session on that account, log in again or remove it.
- **Same login as Default** means the account uses the same login as your home login (**Default**). The chain skips it.
- **Unknown** means Dispatch has no usable usage read for the account yet.

A limited account returns to the chain when its usage shows a new period, even if the old reset time has yet to pass.

The account usage chip in the sidebar counts accounts that need attention. To reconnect a logged-out account, follow these steps.

1. Open the **Accounts** page and find the row marked **Logged out**.
2. Choose **Log in again** on that row.
3. Open the sign-in address and paste the code into the dialog.

**Switch** is disabled while the account is logged out. When you finish signing in, the account returns to its place in the chain with its label and settings. You can keep Dispatch running.

When an account shows **Same login as Default**, choose **Remove duplicate**. The button removes the account and signs out only the folder of that account. Your home login stays signed in. Dispatch refuses a switch to an account that shows **Same login as Default**. The switch dialog tells you to switch to **Default** or remove the duplicate.

When every account is at its limit, the **Accounts** page shows each account as **Limited** with its reset time. Work resumes when the first account resets. To continue sooner, choose **Add account** on the **Accounts** page.

When the home login is signed in and you did not move Default, the **Accounts** page shows the panel **Move the Default account to a Dispatch login**. If an added account has the same login as Default, remove that duplicate first; the panel then shows. You cannot dismiss the panel. It goes away when you finish the move.

After the move, Dispatch can track the usage of **Default** and can move its sessions, as it does for any other account. To do the move:

1. Choose **Log in** in the panel.
2. Open the sign-in address and paste the code into the dialog.
3. Sign in with the same Claude account as your terminal login.

If you sign in with another account, the login fails. The dialog shows "Sign in with the same Claude account as your terminal login (<email>)." Choose **Log in** again and use the account of your terminal login.

Running sessions keep running. New starts, resumes and moves use the Dispatch login. Your terminal login stays signed in.

To undo the move, remove the account with the meta **Default (Dispatch login)**. **Default** is then your home login again, and the panel shows again.

### Usage thresholds

The usage thresholds set the colours of the usage displays. They also set the percent at which Dispatch makes an account limited. To change them:

1. Open **Settings**.
2. Open **Accounts and usage**.
3. In **Usage thresholds**, type the values. Each value is a whole number from 1 to 100.
4. Choose **Save thresholds**.

The fields are:

- **Warning (%)**: usage shows the warning colour at this percent or more. The default is 70.
- **Critical (%)**: usage shows the critical colour at this percent or more. The default is 90.
- **Session limit (%)**, **Weekly limit (%)** and **Weekly scoped limit (%)**: the account is limited when that usage window gets to this percent. The weekly scoped window is the weekly window of one model. The default is 100. The value 100 is the limit of Claude.

The warning value must be less than the critical value. The critical value must be equal to or less than each limit value. When a value is not correct, the block shows the problem and **Save thresholds** is off.

Choose **Reset to defaults** to set all the values to the defaults and save them.

## Resume a lost session

When the tmux session of a card ends, for example after a shutdown, the card shows **Resume**. Resume starts Claude again in the card workspace and opens the newest conversation of the card.

- Dispatch reads the conversation folder of the card before each Resume. When a newer conversation is on disk than the stored one, Resume opens the newer conversation.
- When the stored conversation has no file on disk, Resume continues the newest conversation of the workspace.
- The detail panel shows the line "Resume: <id>, started <time>" beside **Resume**, or "Resume: newest conversation in the workspace". When Dispatch replaced the stored conversation, a tooltip on the line gives the stored id and the reason.

## A frozen session

Sometimes Claude compacts its conversation while it is idle and then stops reacting. The session is frozen. A frozen session shows these signs:

- The pane shows the line "Compacted while idle" above the input line.
- The status line shows context 0 percent.
- A line that you type stays in the prompt box. Claude does not run it.
- The transcript does not grow.

When the supervisor is on, Dispatch finds the freeze and handles it:

1. The card badge shows **Frozen after compaction**. The card detail shows "Frozen after an idle compaction since <time>. Dispatch relaunches Claude with resume 15 minutes after that."
2. After 15 minutes, Dispatch stops Claude. It starts Claude again with `--resume` in the same tmux window, so the session keeps its conversation.
3. Dispatch types the loop prompt one time.
4. The timeline of the card detail panel shows "session relaunched after a freeze".

Dispatch relaunches a session one time for each freeze. When the session freezes a second time in the same unit and phase, Dispatch does not relaunch it again. The card moves to **Needs input** with a failed resume. When memory is low, Dispatch does not stop Claude. The card moves to **Needs input** and Claude keeps running.

While a line stays in the prompt box, a call to `POST /api/sessions/<card id>/input` answers `unconfirmed` with the reason "held in prompt box". Dispatch does not count the line as received.

## Handoff

A handoff gives the loop a fresh conversation and keeps its place in the roadmap. The supervisor starts a handoff when the context of the session fills.

The supervisor reads the context percent from the status line of the session.

- **At the handoff percent** (default 50), the supervisor sends one handoff request. The request tells the loop not to interrupt work in progress. The loop lets background agents finish and records the current phase gate. Then it invokes the session-handoff skill and writes `resume.md`. It updates `progress.md` with the exact unit and phase. As its last action, it sets the `session_id` line of the engine file to `handoff-pending`. It prints `HANDOFF_READY <slug>` and ends its turn.
- **At the hard handoff percent** (default 80), if the loop has not handed off, the supervisor sends one hard request. The request tells the loop to hand off now and to start no new work.
- The supervisor sends each request once for each crossing. The crossing re-arms when the percent falls under the handoff percent, for example after a clear.

When the loop shows the state **Handing off** and the engine file says `handoff-pending`:

1. The supervisor waits up to 60 seconds for the turn to end.
2. It clears the conversation with `/clear`.
3. It sends the resume prompt. The prompt tells the new session to write its own session id into the engine file, and to read `resume.md`.
4. It checks that the new session id is in the engine file within 80 seconds.
5. If a step is not confirmed, the session moves to **Needs input**.

If a repeated handoff request arrives in the first five minutes after the resume, the supervisor sends one line that cancels it.

The supervisor also hands off a single PRD loop at the handoff percent. The loop writes its resume prompt in its feature folder.

## Ship a branch

Dispatch does not ship branches by itself. To ship the branch of a card or a group, type `/ship` in the card terminal.

## Playbook reference

A playbook is a markdown file with a name. Dispatch gives its text to Claude when a session starts. Dispatch seeds four playbooks on the first boot of a machine. Each seeded playbook is a file in the `playbooks` folder of the Dispatch data folder. Dispatch seeds a name once. If you delete a seeded playbook, it stays deleted. Open **Playbooks** in the sidebar, group **System**, to edit, copy or delete playbooks.

Every seeded playbook has one input: the extra direction. It is the optional text that you type in the start dialog. The token `{extra}` in the playbook marks where the text goes. When you type nothing, Dispatch removes the block that holds the token.

Dispatch no longer seeds the PRD + Ralph Loop and Roadmap Loop playbooks (LOCAL-256). At startup it deletes an installed copy that you did not edit. A copy that you edited stays as your own playbook.

### Superpowers

- **File:** `superpowers.md`
- **When to use:** a ticket that needs an approved design before code.
- **Inputs:** the extra direction.
- **What it does:** it tells Claude to use the Superpowers brainstorming skill and reach an approved design before any code. Then it tells Claude to use the writing-plans and executing-plans skills to write a plan and run it. For large work, Claude can use the subagent-driven-development skill.

### GSD

- **File:** `gsd.md`
- **When to use:** a repository that uses the GSD workflow.
- **Inputs:** the extra direction.
- **What it does:** if the repository has a GSD project for related work, Claude plans and runs the ticket with the gsd-plan-phase and gsd-execute-phase skills. Otherwise Claude starts with gsd-new-project, or with gsd-new-milestone when a project exists but needs a new milestone. Then it plans and runs the resulting phase.

### Write code directly

- **File:** `write-code-directly.md`
- **When to use:** a small ticket that needs no process.
- **Inputs:** the extra direction.
- **What it does:** it adds no workflow text. The session gets your extra direction. Dispatch still adds its standard kickoff text, such as the workspace orientation and the status protocol.

### Review a pull request

- **File:** `review-pull-request.md`
- **When to use:** one pull request to review before it merges. Dispatch selects it when you choose **Review** on the **Pull requests** page.
- **Inputs:** the extra direction. The Review action fills it with the review prompt.
- **What it does:** it tells Claude to read the pull request first with `gh pr view` and `gh pr diff`. Then it tells Claude to review the pull request with subagents from three perspectives: correctness, edge cases and security. Claude verifies each finding against the code and drops a finding that the code does not support. Claude shows the comments to you in the session. Claude posts a comment with `gh` only after you approve it in the session. Claude ends with the DONE status line. The summary of that line starts with "Review verdict: ", then approve, request changes or comment, then one line of reason.
- **Tag:** the playbook has the tag `review`.

### Release

- **File:** `release.md`
- **When to use:** a release card that you write and start yourself.
- **Inputs:** the extra direction.
- **What it does:** it tells Claude to read the release card, bump the version in `package.json` and run checks. If the repository limits checks in a card session, Claude runs only the permitted checks and the changed test files. Otherwise, Claude runs the check command. Claude then commits the bump, drafts the release notes and records the demo. Claude never pushes, tags or opens a pull request. Claude never publishes by hand. It asks you to publish.

### The tags key

A playbook can have a `tags:` line in its front matter. The value is a comma separated list. Dispatch makes each tag lower case and removes a repeated tag.

The Review action of the **Pull requests** page lists only the playbooks that have the tag `review`. To use your own review playbook, add `tags: review` to its front matter. The playbook then shows in the Start dialog of the Review action.

When no playbook has the tag, the Start dialog shows "No playbook has the tag review.".

The Start dialog and the group dialog select the playbook that you used for the last start. They skip this playbook when it has the tag `review`. A start that is not a Review start therefore does not select the review playbook. The Review action still selects "Review a pull request".

## Replaced manual scripts

Before this feature, a person ran a set of manual scripts next to Dispatch. Dispatch now does each job. The scripts are outside this repository, in the workspaces folder. This release deletes no file. Remove a script when no running loop uses it.

| Manual script or session     | What Dispatch does instead                                                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `watch-loops.zsh`            | The marker watcher and the status-line parser. The marker watcher reads every live pane every 2 seconds. The supervisor sorts each session into one of 12 states. It marks a session idle when the pane is unchanged in three reads, 60 seconds apart, and shows no busy sign. |
| `resume-loop.zsh`            | The resume loop. The supervisor resumes a lost session or a session at a shell prompt, and sends the resume prompt. If the resume fails, the card shows **Resume**. To continue a loop at **Needs input**, type in the card terminal.                                          |
| `resume-after-reset.zsh`     | The usage limit flow. With **Wait for the reset**, the supervisor sends one continue prompt two minutes after the reset. With **Stop and ask me**, the loop waits at **Needs input** until you type a continue line in the card terminal.                                      |
| `handoff-request.md`         | The supervisor handoff request. It sends the request at the handoff percent and the hard request at the hard handoff percent, and then starts the fresh session itself.                                                                                                        |
| The `keepawake` tmux session | The supervisor keep-awake. The supervisor holds one `caffeinate -is` process while a session of a supervised board runs. It stops the process when no such session runs. The `-w` option ties the process to the server, so a crashed server never keeps the Mac awake.        |

## Run the scenario tests

The steps to run the scenario tests are in the "Scenario Tests" section of `docs/ARCHITECTURE.md`.
