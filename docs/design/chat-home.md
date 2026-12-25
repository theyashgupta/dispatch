# Chat home: a chat without a board (LOCAL-293, phase 1 design)

Status: approved by Yash. Each decision is option A. The build follows the phases below.

## Summary

1. A chat is a first-class record. It is not a card. It has its own table, its own sidebar history and its own page.
2. A chat is a third owner of the stream session that Dispatch has today. Cards and PR reviews are the other two owners. The stream engine, the chat view and resume after a restart exist already. The new code is the record, the launch, the idle stop and the pages.
3. A chat runs in a folder that the user picks, or in a scratch folder. It gets no worktree and no branch unless the user asks for one.
4. The app opens on a chat input. Boards stay one click away in the sidebar.
5. A chat and a board connect through two actions: "Make a ticket" (from a chat) and "Open a chat" (from a ticket). The conversation does not move into the card. The ticket carries text and a link.

## Research

### T3 Code (public repository `pingdotgg/t3code` and its `docs/user/` pages)

| Topic                        | Finding                                                                                                                                                                                                                                                       | Source                                                             |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------- |
| Home                         | No separate chat home. The index route sends the user to a draft thread in the most recent project. With no project, it shows a "no projects" screen.                                                                                                         | `apps/web/src/routes/_chat.index.tsx`                              |
| Sidebar                      | Thread rows, thread groups, project folder headers, a draft block, an undo notice. Optional grouping by project (a Labs setting). In project mode: Pinned, then Active, then Settled.                                                                         | `apps/web/src/components/sidebar/*`, `docs/user/thread-sidebar.md` |
| New thread                   | Opens a project picker when several projects are open. Shift-click uses the current project. A key shortcut starts a "scratch thread".                                                                                                                        | `docs/user/thread-sidebar.md`                                      |
| Thread without a project     | Yes. A scratch thread uses a scratch folder with automatic cleanup.                                                                                                                                                                                           | `docs/user/project-settings.md`                                    |
| Search                       | The command palette searches title, branch, PR, project and message text.                                                                                                                                                                                     | `docs/user/thread-sidebar.md`                                      |
| Rename, pin, archive, delete | Menu has "Regenerate title" (direct rename not documented). Pin from the menu or by drag. Archive hides a thread and refuses new messages. A discarded draft has a 5 second undo.                                                                             | `docs/user/thread-sidebar.md`                                      |
| Thread record                | `id`, `projectId`, `title`, `titleRenamed`, `modelSelection`, `branch`, `worktreePath`, `runtimeMode`, `interactionMode`, `createdAt`, `updatedAt`, `archivedAt`, `deletedAt`, `pinnedAt`, `lastVisitedAt`, `forkedFrom`, `activeProviderThreadId`, and more. | `packages/contracts/src/orchestrationV2.ts`                        |
| Storage                      | Event-sourced orchestration. Events and projections commit in one transaction. SQLite files under `~/.t3/userdata` (likely, not confirmed).                                                                                                                   | `AGENTS.md`, `docs/internals/01_architecture.md`                   |
| Resume and idle              | An idle reaper stops provider sessions. A stop keeps the provider binding, and the next turn resumes from the stored resume cursor. A maintainer later said this "caused a lot of pain". The timeout value is not verified.                                   | PR #2125, `docs/internals/03_providers.md`                         |
| Worktree                     | Optional per thread (`branch`, `worktreePath`). Set per project in Settings. The composer toggle for local or new worktree is not verified.                                                                                                                   | README, `docs/user/project-settings.md`                            |
| Model picker                 | Per thread (`modelSelection`). The README says the model can change in a thread. The picker location is not verified.                                                                                                                                         | README, `orchestrationV2.ts`                                       |
| Title                        | A background text task makes the title, with its own model setting. The trigger is not documented.                                                                                                                                                            | `docs/user/text-generation.md`                                     |
| Narrow layout                | The native app pushes pages over the sidebar under 600pt. The web drawer is not verified.                                                                                                                                                                     | `docs/internals/11_mobile-layout.md`                               |

Lessons for Dispatch:

1. A scratch chat with no project is a normal thing. T3 Code has one.
2. Keep the record flat and simple. Do not copy the event-sourced store. Dispatch has one SQLite writer already.
3. An idle stop with resume works, but it is the source of bugs. Keep one rule: stop only a chat with no running turn and no open request.

### Claude desktop and Claude Code desktop (public documentation only)

| Topic                        | Finding                                                                                                                                                                 | Source                                                                          |
| :--------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ |
| Sidebar of the chat app      | New chat at the top, then Pinned, Recents ("Show all" opens the library), Projects. Search at the bottom and on Cmd+K. Pin in the row menu. Bulk delete in the library. | support.claude.com, "Get started with the new look in Claude"                   |
| Projects                     | A project can be starred, archived and deleted.                                                                                                                         | support.claude.com, "Projects"                                                  |
| Chat home                    | A centered input with a greeting is not verified in the public pages.                                                                                                   | not verified                                                                    |
| Claude Code desktop composer | The row under the input has, in order: environment, project folder, permission mode, and the model at the right end.                                                    | code.claude.com/docs/en/desktop                                                 |
| Claude Code desktop worktree | Off by default. When on, it uses a worktree folder under the project root. A folder can be added in a session with no worktree.                                         | code.claude.com/docs/en/desktop                                                 |
| Claude Code desktop sidebar  | "New" (Cmd+N) at the top. Group and sort control. Archive in the row menu. Rename by a click on the title. Sessions archive when their PR merges or closes.             | code.claude.com/docs/en/desktop, claude.com blog "Claude Code desktop redesign" |

Lessons for Dispatch:

1. "New chat" is the first row of the sidebar. History is next. Other areas come after.
2. The folder, the permission mode and the model are controls under the input, not a form before the chat.
3. Worktree is off by default and the user turns it on.

### Dispatch today

What a card session needs from its card:

| Need                     | Where it comes from                                                                | A chat gets it from                                                                |
| :----------------------- | :--------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| Folder (cwd)             | `session.workspacePath` or `card.workspacePath`, a worktree made by the start saga | the chat record (`folder`)                                                         |
| Worktree and branch      | the start saga in `steps.ts`                                                       | none, unless the user asks (phase 5)                                               |
| Playbook, kickoff prompt | `card.startIntent.playbook`                                                        | none. The first message is the prompt.                                             |
| Account                  | `session.claudeAccountId`, `resolveLaunchAccount`                                  | the chat record. LOCAL-294 owns the choice.                                        |
| Claude args and policy   | `buildLaunch`: board policy args, cross-session inbound, hooks                     | the configured Claude args, the chat permission mode, no board policy, no hooks    |
| Hooks                    | `mintHooks(cardId, sessionId)`                                                     | none. `buildClaudeLaunch` accepts `hooks: null`. The stream frames give the state. |
| Memory admission         | `memoryCheck(boardKey)` with the board policy                                      | a policy that is not a board policy (extraction E2)                                |

The stream session (`src/server/services/orchestration/stream-session.ts`):

1. One Claude child for each session id, in stream JSON mode, in a registry in memory.
2. `setStreamOwner(prefix, port)` registers an owner for session ids that start with `<prefix>:`. PR review uses `review:`. A card session id has no colon and goes to the card port.
3. The port gives `find`, `isStarting`, `setState`, `addCost`, `setModelChoice`, `setClaudeSessionId`, `exited`, `launch`.
4. `sendStream` starts the child when none runs. It calls `port.launch` with the stored Claude session id, so the child resumes the conversation. This is how a chat resumes after a restart of the service.
5. Approval requests, interrupt, model change, held messages, unsent text and notices exist already.
6. `stopStream` stops a child with no notice. The next send starts it again. No idle stop exists today.

The protocol (`src/server/modules/providers/utils/claude-stream-protocol.ts`) parses the CLI frames: `init` (the Claude session id and model), `request`, `cancel`, `rate_limit`, `result`, `models`.

The chat view (`src/web/components/chat/`): `SessionChat` takes events, a composer state, a stream state, a model control and an optional "Move to chat" bar. The card detail (`SessionChatContainer`) and the PR review (`PrReviewChatContainer`) both use it. A chat page can use it the same way.

"Move to chat" (`move-to-chat.ts`, `MoveToChatBar`, `MoveToChatDialog`): it moves a card session from tmux to the stream runtime. The session stays on the card. It does not make a separate chat. The word "chat" then has two meanings. Decision D6 fixes the label.

`listConversations` (`modules/providers/utils/claude-transcript.ts`): it lists the Claude conversation files in one project folder of one config dir. Resume uses it to pick a conversation. Important fact: Claude keys a conversation by config dir (account) and by folder. A conversation cannot resume in a different folder or under a different account.

Other facts:

1. `DEFAULT_CLAUDE_ARGS` is the skip-permissions flag. A card session in a worktree does not ask before an edit. A chat in a real checkout must not copy this default (decision D2).
2. The app opens on the remembered route, else on `#/board` (`initialHash` in `src/shared/route.ts`).
3. The "Ask" page sends a question about the board with the history from the browser. It stores nothing.
4. The PR review list polls. It does not use the server events stream.

## Design

### Chat record

One row for each chat in a new table `chats` in the board database. The row has an id column and a JSON data column, the same as `cards`.

| Field                                     | Type                                 | Note                                                           |
| :---------------------------------------- | :----------------------------------- | :------------------------------------------------------------- |
| `id`                                      | string                               | `randomUUID()`. The stream session id is `chat:<id>`.          |
| `title`                                   | string                               | From the first message (first line, at most 80 characters).    |
| `titleSet`                                | boolean                              | True after a rename. The automatic title then does not change. |
| `folder`                                  | string                               | The real path of the folder. Fixed after the first message.    |
| `scratch`                                 | boolean                              | True when Dispatch made the folder.                            |
| `permissionMode`                          | `ask`, `acceptEdits`, `auto`, `skip` | See D2.                                                        |
| `modelChoice`                             | `{ model?, effort? }`                | The same shape as a session.                                   |
| `claudeAccountId`                         | string, optional                     | LOCAL-294 owns the logic. This design only stores it.          |
| `claudeSessionId`                         | string, optional                     | From the `init` frame. The resume id.                          |
| `state`                                   | `SupervisorState`                    | The last state, for the sidebar mark.                          |
| `turnLost`                                | boolean                              | True when a restart cut a turn.                                |
| `cost`                                    | number                               | The sum of the turn costs.                                     |
| `pinnedAt`                                | string, optional                     | Pinned chats sort first.                                       |
| `fromCardId`                              | string, optional                     | Set by "Open a chat" from a ticket.                            |
| `ticketIds`                               | string[]                             | The cards made with "Make a ticket".                           |
| `createdAt`, `updatedAt`, `lastMessageAt` | string                               | ISO times. History sorts on `lastMessageAt`.                   |

The link fields are on the chat only. The card record does not change. The card detail finds its chats with a query on `fromCardId` and `ticketIds`.

History source: Dispatch records only. Claude conversations on disk that Dispatch did not start do not show. Reason: a file on disk has no folder choice, no account choice and no permission mode. An import can come later.

Delete: the row goes, and the scratch folder goes when `scratch` is true. The Claude conversation file stays in the Claude folder, so the CLI can still resume it. A picked folder never changes.

### Storage and resume after a restart

1. The `chats` table is in the board database. `BoardStore` and the `BoardRepository` interface get the methods `listChats`, `getChat`, `putChat`, `deleteChat`. Each write goes through the single-writer queue. `modules/chats/data/chats.repository.ts` calls them. This is step 1 of the store split, the same as `push`. `backend-legacy-store.md` allows new `boardRepository` methods for a module repository. No new store pattern.
2. A restart of the service stops every child (`stopAllStreams`). The record keeps `claudeSessionId`.
3. At boot, a chat with state `working` or an asking state gets `state: idle` and `turnLost: true`. The chat then shows the turn lost notice. This is the card rule.
4. The next send calls `sendStream`. `sendStream` calls `ensureStream`, and the chat port launches Claude with the resume flag and `claudeSessionId`.
5. When the conversation file is not there, the launch starts a new conversation in the same folder. It sets the notice "The old conversation could not resume. This is a new conversation in the same folder." The old file stays on disk. Phase 1 does not show the old messages.
6. An account change of a chat must keep resume. `moveSessionAccount` (`session-account-move.ts`) moves a card session between accounts today. LOCAL-294 owns this for chats. This design does not decide it.

### Folder rule

1. The home input has a folder control. The default is "Scratch folder".
2. Scratch folder: Dispatch makes `<Dispatch data dir>/chats/<chat id>/`, one for each chat (D1).
3. Picked folder: the control lists the workspaces of Dispatch and the recent chat folders first, then "Choose a folder" opens `FolderBrowserDialog`.
4. The folder does not change after the first message, because Claude keys a conversation by folder. To change it, the user starts a new chat. The control shows the folder as text after the first message.
5. A chat uses the picked folder by default. At the top of a git repository, the user can select "New worktree for this chat". Dispatch uses the session start code to create a worktree and a branch named `chat/<first 8 characters of the chat id>` from the default branch. The chat runs in that worktree. A folder change turns the option off. Deleting the chat keeps the worktree by default. Removing a worktree with changes requires a separate confirmation. The branch stays in both cases.
6. The permission control offers Supervised (default), Auto-accept edits, Auto and Full access (D2).

### Navigation

Sidebar, expanded, from top to bottom:

1. **New chat** button. It opens the chat home.
2. **Search chats** row. It opens the command palette with chats as a source. Phase 2 searches titles. A search in message text is later work.
3. **Chats** history:
   - Groups: Pinned, Today, Yesterday, Previous 7 days, Older. The first 20 rows show, then "Show all chats" opens the chat list page.
   - A row has the title and one state mark: working (a spinner), asking (a dot and the word "Needs you"), or none.
   - The row menu has: Rename, Pin or Unpin, Make a ticket, Delete. Delete asks for a confirmation.
   - A double click on the title or on the chat page header starts a rename.
4. **Today**, **Inbox** and **Ask** (they stay in the Home group, see D5).
5. **Sources** group (Tickets, Pull requests, Meetings, Calendar).
6. **Boards** (the board list, as today).
7. The footer keeps the System pages and the account slot.

Collapsed rail: a "New chat" icon and a "Chats" icon at the top. The "Chats" icon opens the chat list page.

Home page: the route `#/chat` with no id. It shows a centered input with the folder, permission, model and account controls under it (see the wireframe). A send makes the chat, sends the message and moves to `#/chat/<id>`. The app opens on this page when the URL has no route (D3).

Chat page: `#/chat/<id>`. The header has the title, the folder, the state and a menu (Rename, Pin, Make a ticket, Delete). The body is `SessionChat`. The composer has the model control and the account control (LOCAL-294).

Phone: the sidebar is the existing sheet. The home and the chat fill the screen. The composer stays at the bottom. The header has the menu button, the title and the chat menu.

### Chat and board

**Make a ticket from this chat**

1. The chat menu and the sidebar row menu have "Make a ticket".
2. The dialog has: Board (select, default the last board used), Title (default the chat title), Description, and "Add a link to this chat" (on).
3. The description is filled from the chat: the first user message, the last answer of Claude, and the folder. See D4.
4. Create calls the existing `createTicket(board, { title, fullDescription })`. The chat adds the card id to `ticketIds`. A toast has "Open ticket".
5. The chat stays and can continue. The conversation does not move into the card, because the card runs in its own worktree and a conversation cannot resume in a different folder. The ticket carries text and a link.

**Open a chat from a ticket**

1. The card detail has "Open a chat" when the card has no running session.
2. It opens the chat home with these values:
   - Folder: the first repository of the board. A board can have more than one repository, so the folder control lists all of them.
   - `fromCardId`: the card.
   - Input: the ticket title and description. The user edits the text and sends it.
3. The card detail lists its linked chats (from `fromCardId` and `ticketIds`).

**Move to chat (existing)**

1. It stays a card action. It moves a card session from the terminal to the chat view. The session stays on the card and does not show in the chat history.
2. The label changes to "Switch to chat view", so "chat" in the sidebar has one meaning (D6). The behaviour does not change.

### Not changed

1. Boards, columns, cards, the start saga, worktrees of cards and loops.
2. Playbooks and the kickoff of a card.
3. PR review and its chat.
4. Card sessions in tmux and in the stream runtime, and "Move to chat" (only its label, D6).
5. The Ask page (D5).
6. The account logic (LOCAL-294).

### Backend

New module `src/server/modules/chats/` in the shape of `docs/standards/backend-modules.md`:

```
modules/chats/
  index.ts                     chatsRouter and startChats (bootstrap calls it)
  chats.controller.ts          routes, zod parse, service call
  chats.service.ts             create, list, get, rename, pin, delete, send, make a ticket
  chat-stream.service.ts       the StreamOwnerPort, the launch, the transcript owner, the idle stop
  data/
    index.ts
    chats.repository.ts        listChats, getChat, putChat, deleteChat through boardRepository
    chats.schema.ts            ChatRow
  dto/
    index.ts
    chats.request.dto.ts       create, patch, input, answer, model, ticket bodies
    chats.response.dto.ts      ChatSummary, ChatDetail
  utils/
    index.ts
    chat-title.ts              title from the first message (pure)
    idle-stop.ts               which live chats to stop (pure)
```

Routes:

| Method and path                                                                              | Use                                                                                                                              |
| :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
| `GET /chats`                                                                                 | The history list. Query `cardId` filters by link.                                                                                |
| `PUT /chats/:id/permission-mode`                                                             | Save the selected mode for the next launch and return the updated chat.                                                          |
| `POST /chats`                                                                                | Make a chat and send the first message. Body: folder or scratch, permission mode, model choice, text, attachments, `fromCardId`. |
| `GET /chats/:id`                                                                             | One chat.                                                                                                                        |
| `PATCH /chats/:id`                                                                           | Title, pin.                                                                                                                      |
| `DELETE /chats/:id`                                                                          | Stop the child, delete the row and the scratch folder.                                                                           |
| `POST /chats/:id/input`                                                                      | Send a message.                                                                                                                  |
| `GET /chats/:id/stream`, `POST /chats/:id/stream/answer`, `POST /chats/:id/stream/interrupt` | Stream state, approval answers, stop a turn.                                                                                     |
| `GET /chats/:id/model`, `POST /chats/:id/model`                                              | Model list and choice.                                                                                                           |
| `GET /chats/:id/transcript`, `GET /chats/:id/transcript/stream`                              | The messages.                                                                                                                    |
| `GET /chats/:id/ticket-draft`                                                                | The ticket title and description from the transcript, with no model call.                                                        |
| `POST /chats/:id/ticket`                                                                     | Make a ticket on a board.                                                                                                        |

These routes copy the PR review chat routes. The web list polls while a chat works, the same as the PR review list.

Reused as they are (imported from the legacy files, as `push` imports legacy services today):

| What                                                                                                                            | From                                                                    |
| :------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------- |
| `setStreamOwner`, `sendStream`, `stopStream`, `streamStatus`, `streamBusy`, `answerStream`, `interruptStream`, `stopAllStreams` | `services/orchestration/stream-session.ts`                              |
| `setTranscriptOwner`, `ownedTranscriptPage`, `subscribeTranscript`                                                              | `services/orchestration/session-transcript.ts`                          |
| `streamSendInput`                                                                                                               | `services/orchestration/session-input.ts`                               |
| `setOwnerStreamModel`, `streamSessionModelState`                                                                                | `services/orchestration/session-model.ts`                               |
| `resolveTranscriptPath`, `projectsDirOf`                                                                                        | `modules/providers/utils/claude-transcript.ts`                          |
| `buildClaudeLaunch` (with `hooks: null`), `modelChoiceArgs`, `parseClaudeArgs`                                                  | `services/domain/`                                                      |
| `resolveLaunchAccount`                                                                                                          | `services/orchestration/claude-accounts.ts` (LOCAL-294 owns the choice) |
| `createTicket`                                                                                                                  | the cards code                                                          |
| `admitStart`                                                                                                                    | `services/domain/memory-admission.ts`                                   |

Extract first (the first commits of phase 1, no behaviour change):

| Id  | Extraction                                                                                                                                                                                           | Reason                                                                                                                                                                                                                                                                     |
| :-- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Move `STREAM_ARGS`, `streamChildEnv` and `prepareAccountDir` out of `steps.ts` into `src/server/modules/providers/utils/claude-stream-launch.ts`. Cards, PR review and chats import them from there. | `steps.ts` registers the card launcher when it loads and holds the start saga. A chat must not load it. A new file in `services/` is not allowed. `prepareAccountDir` writes the folder trust and the loop settings into the account config dir. A chat launch needs both. |
| E2  | Add a memory check that takes a policy (memory floor, swap ceiling) next to `memoryCheck(boardKey)` in `memory-governor.ts`.                                                                         | `memoryCheck` needs a board key. A chat has no board.                                                                                                                                                                                                                      |

Not a precondition: the move of the `sessions` module (about 11,500 lines). The chats module imports the legacy files now. When `sessions` moves, the imports change to the `sessions` index.

Startup: `bootstrap/` calls `startChats()` from the module index. It registers the chat stream owner and the transcript owner, marks the lost turns, and starts the idle timer. The service rule allows a timer that the module starts.

Web: a new module `src/web/modules/chats/`. Use the `scaffold-module` skill. The module has:

1. Views for the home, the chat and the chat list.
2. A container that adapts `SessionChat`, the same as `PrReviewChatContainer`.
3. The sidebar history and the "Make a ticket" dialog.
4. Queries, and a pure date grouping in `domain/`.

Add the routes `chat.{-$id}.lazy.tsx` and `chats.lazy.tsx`. Add `chat` and `chats` to `PAGES`. The root route resolves a board for each page today. Check that the chat pages render when no board exists.

### Memory and idle chats

A live chat is one Claude process. The machine has 8 GB and already runs loop sessions. Rules:

1. **Start on send only.** A chat has no process until a message goes. Opening a chat starts nothing.
2. **Admission.** Before a spawn, the chat port runs the memory check (E2) with the memory floor and the swap ceiling of the default board policy. When the check fails, Dispatch first stops idle chat processes, the oldest first, and checks again. When it still fails, Dispatch refuses the send and shows the reason. The composer keeps the text.
3. **Idle stop.** A chat process with no running turn, no open request and no held message for 10 minutes stops with `stopStream`. The stop shows no notice. The sidebar shows nothing different.
4. **Stop and send at the same time.** `sendStream` refuses a send while a stop runs (`session-busy`). The chat service keeps the promise of each idle stop that runs. A send waits for that promise, then sends. The user never sees `session-busy` from an idle stop.
5. **Cap.** At most N chat processes run at one time. N is a setting from 1 to 6, the default is 2. One more start stops the oldest idle one. When all N run a turn, Dispatch refuses the send and names N: "2 chats are working. Wait for one to finish, or stop one." For N = 1: "1 chat is working. Wait for it to finish, or stop it."
6. **Resume.** The next send resumes the conversation with the resume flag. The chat shows "Resuming" until the `init` frame comes.
7. **Never stopped:** a chat with a running turn, an open approval request or a held message.
8. The idle time (10 minutes) and the cap (2) are defaults of this design, not values from the ticket. Settings has both. Yash can change them.
9. Chat processes do not use the loop slots. The memory check protects the machine. This is a choice of this design.

## Build phases

Each phase is one pull request that a user can use. Build on main after LOCAL-288 to LOCAL-291 merge. LOCAL-294 adds the account control.

| Phase | Pull request                                                                                                                                                                                                                                               | The user can                                                                                                                          |
| :---- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Extractions E1 and E2. The chats module with the record, the table, the stream owner, the launch, resume, the memory rules and the idle stop. The web chat home and chat page. A "New chat" row and a flat list of recent chats at the top of the sidebar. | Start a chat in a scratch folder or a picked folder, talk, answer approvals, change the model, close the app, come back and continue. |
| 2     | Chat history: date groups, pin, rename, delete, search of titles in the command palette, the chat list page.                                                                                                                                               | Find, sort and clean up old chats.                                                                                                    |
| 3     | Chat home as the app home: the bare URL opens the chat home, the sidebar order of this design, the collapsed rail icons, the phone layout.                                                                                                                 | Open Dispatch and type at once. Use chats on the phone.                                                                               |
| 4     | Chat and board: "Make a ticket", "Open a chat" from a ticket, the links on both sides, the "Switch to chat view" label.                                                                                                                                    | Turn a chat into a ticket on a board, and talk about a ticket before it starts.                                                       |
| 5     | Worktree on request: "New worktree for this chat" in the folder control.                                                                                                                                                                                   | Let a chat work on a branch without a card.                                                                                           |

## Wireframes

File: `docs/design/chat-home-wireframes.html`. Frames:

1. Home with the chat input.
2. Sidebar with the chat history and an open row menu.
3. A chat in progress, with a tool row, an approval request and the composer.
4. "Make a ticket" from a chat.
5. Phone: home, chat, and the sidebar sheet.

Each composer shows the model control and the account control. The account control belongs to LOCAL-294.

## Decisions

Yash approved option A of each decision. The text "(recommended)" below marks the approved option.

### D1. Scratch folder: one for each chat, or one shared

- **A (recommended): one for each chat**, `<Dispatch data dir>/chats/<chat id>/`. The files of two chats do not mix, and a delete can remove the folder.
- B: one shared scratch folder. Claude sees the files of older chats.

### D2. Permission mode of a chat

The configured Claude args (`DEFAULT_CLAUDE_ARGS`) hold the skip-permissions flag, and card sessions use them. The flag is not limited to the chat folder. With the flag, Claude can edit any file and run any command without a prompt, also from a scratch folder. A chat can run in a real checkout with no worktree.

Supervised is the default. The composer lists Supervised, Auto-accept edits, Auto and Full access in order of increasing access. Codex chats stay Supervised. A change stops the idle process and applies on the next launch. A running turn, open request, queued message or pending model change blocks the change. Live background work blocks increases in access. Lowering access stops that work and records the stop in the chat.

The user-fetch guard checks `Sec-Fetch-Site: same-origin` for permission changes and for creating chats with wider access. It blocks supported agent paths only. A local process running as the same OS user can forge the same-origin header.

### D3. What the app opens on

Today the app opens on the remembered route, else on the board.

- **A (recommended): the bare URL opens the chat home.** A link with a route still opens that route.
- B: keep the remembered route. The chat home is the fallback only.

### D4. The description of "Make a ticket"

- **A (recommended): fill it from the chat with no extra model call** (first user message, last Claude answer, folder, link). The user edits it. A "Draft with Claude" button can come later as an LLM feature with its own evals.
- B: Claude writes the ticket from the whole chat in phase 4. This needs a new prompt, a fork of the conversation and evals.

### D5. The Ask page

- **A (recommended): keep it as it is in this ticket.** Decide later if a chat with board context replaces it.
- B: remove Ask now and point its sidebar row at the chat home.

### D6. The "Move to chat" label

- **A (recommended): rename it to "Switch to chat view"** in the bar and the board dialog. The behaviour does not change.
- B: keep "Move to chat". The sidebar "Chats" and this action then use the same word for two things.
