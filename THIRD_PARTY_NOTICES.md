# Third party notices

Dispatch adapts code and layout patterns from the projects below. Each project keeps its own license.

## T3 Code

Source: https://github.com/pingdotgg/t3code (commit 00b469ab). License: MIT. The T3 Code names, logos and trade dress are not used.

Adapted in Dispatch:

| Dispatch file                                                                                  | T3 Code source                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/web/modules/detail/domain/chat-groups.ts` (`summarizeWorkGroup`, `groupChatEvents`)       | `packages/client-runtime/src/work-log/presentation.ts` (`summarizeToolGroup`, `toolGroupActionLabel`), `apps/web/src/components/chat/TimelineWorkGroupRows.tsx` |
| `src/web/modules/detail/components/ChatWorkGroup.tsx`, `ChatDisclosure.tsx`, `ChatToolRow.tsx` | `apps/web/src/components/chat/WorkLog.tsx`, `TimelineWorkGroupRows.tsx`, `TimelineWorkEntryRow.tsx`                                                             |
| `src/web/modules/detail/components/ChatDiff.tsx` (`ChatDiffStat`)                              | `apps/web/src/components/chat/DiffStatLabel.tsx`                                                                                                                |
| `src/web/modules/detail/components/ChatEventRow.tsx`, `ChatMessageList.tsx`                    | `apps/web/src/components/chat/TimelineUserMessageRow.tsx`, `TimelineAssistantRows.tsx`, `MessagesTimeline.tsx`                                                  |
| `src/web/modules/detail/components/ChatComposer.tsx`, `SessionChat.tsx`                        | `apps/web/src/components/chat/ComposerSurface.tsx`, `ChatComposer.tsx`, `ComposerPrimaryActions.tsx`                                                            |
| `src/web/modules/detail/components/ChatRequestCard.tsx`                                        | `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`, `ComposerPendingApprovalActions.tsx`                                                             |

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
