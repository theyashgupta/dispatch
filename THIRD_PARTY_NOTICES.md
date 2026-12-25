# Third party notices

Dispatch adapts code and layout patterns from the projects below. Each project keeps its own license.

## T3 Code

Source: https://github.com/pingdotgg/t3code (commit 00b469ab). License: MIT. The T3 Code names, logos and trade dress are not used.

Adapted in Dispatch:

| Dispatch file                                                                        | T3 Code source                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/web/components/chat/SessionChat.tsx`, `ChatEventRow.tsx`, `composer-draft.ts`   | `apps/web/src/components/chat/TimelineUserMessageRow.tsx`, `ChatOverlayHosts.tsx`, `useTimelineRewind.ts`, `chatViewSend.ts`                                                                                                      |
| `src/server/modules/chats/chat-stream.service.ts`                                    | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`, `apps/web/src/components/chat/chatViewSend.ts`                                                                                                                      |
| `src/server/services/orchestration/stream-session.ts`                                | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`, `CodexAdapter.ts`                                                                                                                                                   |
| `src/server/modules/providers/utils/claude-launch.ts`                                | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`                                                                                                                                                                      |
| `src/server/modules/providers/codex-client.service.ts`, `codex-session.service.ts`   | `apps/server/src/provider/CodexThreadRevert.ts`                                                                                                                                                                                   |
| `src/web/queries/use-session-chat.ts`                                                | `apps/web/src/components/chat/useTimelineRewind.ts`                                                                                                                                                                               |
| `src/shared/model-picker.ts`, `src/web/modules/chats/domain/chat-home.ts`            | `apps/web/src/components/ChatView.logic.ts`, `apps/web/src/composerDraftStore.ts`                                                                                                                                                 |
| `src/shared/file-mentions.ts`                                                        | `packages/shared/src/searchRanking.ts`, `packages/shared/src/composerTrigger.ts`                                                                                                                                                  |
| `src/web/components/chat/CommandMenu.tsx`, `ChatComposer.tsx`                        | `apps/web/src/components/chat/ComposerCommandMenu.tsx`, `useComposerMenuItems.ts`, `composerCommandKey.ts`                                                                                                                        |
| `src/server/modules/handoff/`                                                        | `packages/provider-core/src/server/handoffBudget.ts`, `apps/server/src/orchestration-v2/ContextHandoffDelivery.ts`, `ContextHandoffService.ts`, `ContextHandoffBudget.test.ts`, `ContextHandoffService.test.ts` (commit 0bac1d9c) |
| `src/server/modules/tool-server/registry.service.ts`                                 | `apps/server/src/mcp/McpSessionRegistry.ts`                                                                                                                                                                                       |
| `src/server/modules/providers/utils/session-transition.ts`                           | `apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts`                                                                                                                                                             |
| `src/server/modules/providers/codex-client.service.ts`, `codex-session.service.ts`   | `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`                                                                                                                                                                       |
| `src/web/components/chat/ChatComposer.tsx`                                           | `packages/shared/src/keybindings.ts`                                                                                                                                                                                              |
| `src/web/components/chat/QueuedMessages.tsx`, `queued-messages.ts`                   | `apps/web/src/components/chat/QueuedRunsControl.tsx` (commit fb88a6e9)                                                                                                                                                            |
| `src/web/components/chat/composer-history.ts`                                        | `apps/web/src/components/chat/composerPromptHistory.ts`, `composerCommandKey.ts`                                                                                                                                                  |
| `src/shared/markdown-stream-blocks.ts`, `src/web/components/markdown/Markdown.tsx`   | `packages/shared/src/markdownStreamBlocks.ts`, `apps/web/src/components/ChatMarkdown.tsx`                                                                                                                                         |
| `src/shared/chat-groups.ts` (`summarizeWorkGroup`, `groupChatEvents`)                | `packages/client-runtime/src/work-log/presentation.ts` (`summarizeToolGroup`, `toolGroupActionLabel`), `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`                                                                   |
| `src/web/components/chat/ChatWorkGroup.tsx`, `ChatDisclosure.tsx`, `ChatToolRow.tsx` | `apps/web/src/components/chat/WorkLog.tsx`, `TimelineWorkGroupRows.tsx`, `TimelineWorkEntryRow.tsx`                                                                                                                               |
| `src/web/components/chat/ChatDiff.tsx` (`ChatDiffStat`)                              | `apps/web/src/components/chat/DiffStatLabel.tsx`                                                                                                                                                                                  |
| `src/web/components/chat/ChatPictureDialog.tsx`, `picture-gallery.ts`                | `apps/web/src/components/chat/ExpandedImageDialog.tsx`, `ZoomableImage.tsx`                                                                                                                                                       |
| `src/web/components/chat/ZoomablePicture.tsx`, `picture-viewport.ts`                 | `apps/web/src/components/chat/ZoomableImage.tsx`                                                                                                                                                                                  |
| `src/web/components/chat/ChatAttachments.tsx`, `attachment-layout.ts`                | `apps/web/src/components/chat/TimelineUserMessageRow.tsx`                                                                                                                                                                         |
| `src/web/components/chat/ChatEventRow.tsx`, `ChatMessageList.tsx`                    | `apps/web/src/components/chat/TimelineUserMessageRow.tsx`, `TimelineAssistantRows.tsx`, `MessagesTimeline.tsx`                                                                                                                    |
| `src/web/components/chat/ChatComposer.tsx`, `SessionChat.tsx`                        | `apps/web/src/components/chat/ComposerSurface.tsx`, `ChatComposer.tsx`, `ComposerPrimaryActions.tsx`                                                                                                                              |
| `src/web/components/chat/ChatRequestCard.tsx`                                        | `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`, `ComposerPendingApprovalActions.tsx`                                                                                                                               |
| `src/web/styles/tokens.css` (the dark and light palette)                             | `apps/web/src/index.css` (`:root` and its dark variant)                                                                                                                                                                           |
| `src/web/components/icons/brands/ClaudeMark.tsx` (the Claude provider mark)          | `apps/web/src/components/Icons.tsx` (`ClaudeAI`)                                                                                                                                                                                  |
| Dispatch file                                                                        | T3 Code source                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                   |
| `src/server/modules/providers/utils/session-transition.ts`                           | `apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts`                                                                                                                                                             |
| `src/shared/chat-answers.ts`                                                         | `apps/web/src/components/chat/MessagesTimeline.logic.ts` (commit 0bac1d9c)                                                                                                                                                        |
| `src/shared/message-time.ts`                                                         | `apps/web/src/timestampFormat.ts` (commit 0bac1d9c)                                                                                                                                                                               |
| `src/web/components/chat/MessageMeta.tsx`, `ChatEventRow.tsx`                        | `apps/web/src/components/chat/TimelineRowParts.tsx`, `MessageCopyButton.tsx`, `TimelineAssistantRows.tsx`, `TimelineUserMessageRow.tsx` (commit 0bac1d9c)                                                                         |
| `src/web/components/markdown/CodeBlock.tsx`, `Markdown.tsx`                          | `apps/web/src/components/chat/MarkdownCodeBlock.tsx` (commit 0bac1d9c)                                                                                                                                                            |
| `src/web/components/chat/QueuedMessages.tsx`, `queued-messages.ts`                   | `apps/web/src/components/chat/QueuedRunsControl.tsx` (commit fb88a6e9)                                                                                                                                                            |
| `src/web/components/chat/composer-history.ts`                                        | `apps/web/src/components/chat/composerPromptHistory.ts`, `composerCommandKey.ts`                                                                                                                                                  |
| `src/shared/markdown-stream-blocks.ts`, `src/web/components/markdown/Markdown.tsx`   | `packages/shared/src/markdownStreamBlocks.ts`, `apps/web/src/components/ChatMarkdown.tsx`                                                                                                                                         |
| `src/shared/chat-groups.ts` (`summarizeWorkGroup`, `groupChatEvents`)                | `packages/client-runtime/src/work-log/presentation.ts` (`summarizeToolGroup`, `toolGroupActionLabel`), `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`                                                                   |
| `src/web/components/chat/ChatWorkGroup.tsx`, `ChatDisclosure.tsx`, `ChatToolRow.tsx` | `apps/web/src/components/chat/WorkLog.tsx`, `TimelineWorkGroupRows.tsx`, `TimelineWorkEntryRow.tsx`                                                                                                                               |
| `src/web/components/chat/ChatDiff.tsx` (`ChatDiffStat`)                              | `apps/web/src/components/chat/DiffStatLabel.tsx`                                                                                                                                                                                  |
| `src/web/components/chat/ChatEventRow.tsx`, `ChatMessageList.tsx`                    | `apps/web/src/components/chat/TimelineUserMessageRow.tsx`, `TimelineAssistantRows.tsx`, `MessagesTimeline.tsx`                                                                                                                    |
| `src/web/components/chat/ChatComposer.tsx`, `SessionChat.tsx`                        | `apps/web/src/components/chat/ComposerSurface.tsx`, `ChatComposer.tsx`, `ComposerPrimaryActions.tsx`                                                                                                                              |
| `src/web/components/chat/ChatRequestCard.tsx`                                        | `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`, `ComposerPendingApprovalActions.tsx`                                                                                                                               |
| `src/web/styles/tokens.css` (the dark and light palette)                             | `apps/web/src/index.css` (`:root` and its dark variant)                                                                                                                                                                           |
| `src/web/components/icons/brands/ClaudeMark.tsx` (the Claude provider mark)          | `apps/web/src/components/Icons.tsx` (`ClaudeAI`)                                                                                                                                                                                  |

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

## @pierre/trees file icons

Source: https://www.npmjs.com/package/@pierre/trees (version 1.1.1), the file icon set T3 Code uses. License: Apache-2.0.

Used in Dispatch: `src/web/components/icons/file-icon.ts` and `FileTypeIcon.tsx` use the built-in "complete" icon sprite and the file name resolver of the package. Changes: `file-icon.ts` splits the sprite into its symbols, removes the whitespace between tags and renders each symbol body inline; the per-type hue table is copied from the package stylesheet into `file-icon.ts`; the hue values are moved into `src/web/styles/tokens.css` as `--icon-<hue>` tokens.

The package NOTICE:

```
This project includes some code derived from
[@headless-tree/core](https://github.com/lukasbach/headless-tree).

The initial version of this project used `headless-tree` as the underlying tree
implementation. We have since written our own core at `packages/path-store`, but
many of the best ideas from `headless-tree` made their way to `path-store` and
`trees`. It's hard to identify exactly which code this is at this point, but
definitely things like the drag and drop implementation and the general list
approach to rendering and I'm sure more. The work that `@lukasbach` has
contributed to this space is greatly appreciated. `<3`

Original license for `headless-tree/core`:

```

MIT License

Copyright (c) 2023 Lukas Bach

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

```

```

The package license:

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1.  Definitions.

    "License" shall mean the terms and conditions for use, reproduction, and
    distribution as defined by Sections 1 through 9 of this document.

    "Licensor" shall mean the copyright owner or entity authorized by the
    copyright owner that is granting the License.

    "Legal Entity" shall mean the union of the acting entity and all other
    entities that control, are controlled by, or are under common control with
    that entity. For the purposes of this definition, "control" means (i) the
    power, direct or indirect, to cause the direction or management of such
    entity, whether by contract or otherwise, or (ii) ownership of fifty percent
    (50%) or more of the outstanding shares, or (iii) beneficial ownership of
    such entity.

    "You" (or "Your") shall mean an individual or Legal Entity exercising
    permissions granted by this License.

    "Source" form shall mean the preferred form for making modifications,
    including but not limited to software source code, documentation source, and
    configuration files.

    "Object" form shall mean any form resulting from mechanical transformation
    or translation of a Source form, including but not limited to compiled
    object code, generated documentation, and conversions to other media types.

    "Work" shall mean the work of authorship, whether in Source or Object form,
    made available under the License, as indicated by a copyright notice that is
    included in or attached to the work (an example is provided in the Appendix
    below).

    "Derivative Works" shall mean any work, whether in Source or Object form,
    that is based on (or derived from) the Work and for which the editorial
    revisions, annotations, elaborations, or other modifications represent, as a
    whole, an original work of authorship. For the purposes of this License,
    Derivative Works shall not include works that remain separable from, or
    merely link (or bind by name) to the interfaces of, the Work and Derivative
    Works thereof.

    "Contribution" shall mean any work of authorship, including the original
    version of the Work and any modifications or additions to that Work or
    Derivative Works thereof, that is intentionally submitted to Licensor for
    inclusion in the Work by the copyright owner or by an individual or Legal
    Entity authorized to submit on behalf of the copyright owner. For the
    purposes of this definition, "submitted" means any form of electronic,
    verbal, or written communication sent to the Licensor or its
    representatives, including but not limited to communication on electronic
    mailing lists, source code control systems, and issue tracking systems that
    are managed by, or on behalf of, the Licensor for the purpose of discussing
    and improving the Work, but excluding communication that is conspicuously
    marked or otherwise designated in writing by the copyright owner as "Not a
    Contribution."

    "Contributor" shall mean Licensor and any individual or Legal Entity on
    behalf of whom a Contribution has been received by Licensor and subsequently
    incorporated within the Work.

2.  Grant of Copyright License. Subject to the terms and conditions of this
    License, each Contributor hereby grants to You a perpetual, worldwide,
    non-exclusive, no-charge, royalty-free, irrevocable copyright license to
    reproduce, prepare Derivative Works of, publicly display, publicly perform,
    sublicense, and distribute the Work and such Derivative Works in Source or
    Object form.

3.  Grant of Patent License. Subject to the terms and conditions of this
    License, each Contributor hereby grants to You a perpetual, worldwide,
    non-exclusive, no-charge, royalty-free, irrevocable (except as stated in
    this section) patent license to make, have made, use, offer to sell, sell,
    import, and otherwise transfer the Work, where such license applies only to
    those patent claims licensable by such Contributor that are necessarily
    infringed by their Contribution(s) alone or by combination of their
    Contribution(s) with the Work to which such Contribution(s) was submitted.
    If You institute patent litigation against any entity (including a
    cross-claim or counterclaim in a lawsuit) alleging that the Work or a
    Contribution incorporated within the Work constitutes direct or contributory
    patent infringement, then any patent licenses granted to You under this
    License for that Work shall terminate as of the date such litigation is
    filed.

4.  Redistribution. You may reproduce and distribute copies of the Work or
    Derivative Works thereof in any medium, with or without modifications, and
    in Source or Object form, provided that You meet the following conditions:

    (a) You must give any other recipients of the Work or Derivative Works a
    copy of this License; and

    (b) You must cause any modified files to carry prominent notices stating
    that You changed the files; and

    (c) You must retain, in the Source form of any Derivative Works that You
    distribute, all copyright, patent, trademark, and attribution notices from
    the Source form of the Work, excluding those notices that do not pertain to
    any part of the Derivative Works; and

    (d) If the Work includes a "NOTICE" text file as part of its distribution,
    then any Derivative Works that You distribute must include a readable copy
    of the attribution notices contained within such NOTICE file, excluding
    those notices that do not pertain to any part of the Derivative Works, in at
    least one of the following places: within a NOTICE text file distributed as
    part of the Derivative Works; within the Source form or documentation, if
    provided along with the Derivative Works; or, within a display generated by
    the Derivative Works, if and wherever such third-party notices normally
    appear. The contents of the NOTICE file are for informational purposes only
    and do not modify the License. You may add Your own attribution notices
    within Derivative Works that You distribute, alongside or as an addendum to
    the NOTICE text from the Work, provided that such additional attribution
    notices cannot be construed as modifying the License.

    You may add Your own copyright statement to Your modifications and may
    provide additional or different license terms and conditions for use,
    reproduction, or distribution of Your modifications, or for any such
    Derivative Works as a whole, provided Your use, reproduction, and
    distribution of the Work otherwise complies with the conditions stated in
    this License.

5.  Submission of Contributions. Unless You explicitly state otherwise, any
    Contribution intentionally submitted for inclusion in the Work by You to the
    Licensor shall be under the terms and conditions of this License, without
    any additional terms or conditions. Notwithstanding the above, nothing
    herein shall supersede or modify the terms of any separate license agreement
    you may have executed with Licensor regarding such Contributions.

6.  Trademarks. This License does not grant permission to use the trade names,
    trademarks, service marks, or product names of the Licensor, except as
    required for reasonable and customary use in describing the origin of the
    Work and reproducing the content of the NOTICE file.

7.  Disclaimer of Warranty. Unless required by applicable law or agreed to in
    writing, Licensor provides the Work (and each Contributor provides its
    Contributions) on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
    KIND, either express or implied, including, without limitation, any
    warranties or conditions of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or
    FITNESS FOR A PARTICULAR PURPOSE. You are solely responsible for determining
    the appropriateness of using or redistributing the Work and assume any risks
    associated with Your exercise of permissions under this License.

8.  Limitation of Liability. In no event and under no legal theory, whether in
    tort (including negligence), contract, or otherwise, unless required by
    applicable law (such as deliberate and grossly negligent acts) or agreed to
    in writing, shall any Contributor be liable to You for damages, including
    any direct, indirect, special, incidental, or consequential damages of any
    character arising as a result of this License or out of the use or inability
    to use the Work (including but not limited to damages for loss of goodwill,
    work stoppage, computer failure or malfunction, or any and all other
    commercial damages or losses), even if such Contributor has been advised of
    the possibility of such damages.

9.  Accepting Warranty or Additional Liability. While redistributing the Work or
    Derivative Works thereof, You may choose to offer, and charge a fee for,
    acceptance of support, warranty, indemnity, or other liability obligations
    and/or rights consistent with this License. However, in accepting such
    obligations, You may act only on Your own behalf and on Your sole
    responsibility, not on behalf of any other Contributor, and only if You
    agree to indemnify, defend, and hold each Contributor harmless for any
    liability incurred by, or claims asserted against, such Contributor by
    reason of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

Copyright 2025 Pierre Computer Company

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
this file except in compliance with the License. You may obtain a copy of the
License at

       http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.
```

## Lucide icons

Source: https://lucide.dev (`lucide-react`), the UI icon set of Dispatch and of T3 Code. License: ISC, with the icons derived from Feather under MIT.

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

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
