# Serialize admission of chat processes

Status: accepted

## Context

Two starts can count the same free place.
The sampler needs a new reading after a stop.

## Decision

Admit one process at a time.
Stop the oldest idle chat first.
Exclude running turns, open requests, held messages and sends in progress.
Try each chat once.
Read memory again after a stop.

## Consequences

A send cannot lose its process between the check and the write.
A process that refuses to stop cannot cause an endless check.

Code: `src/server/modules/chats/chat-stream.service.ts` (`admitChat`, `admitNow`, `chatMemoryCheck`, `liveChats`),
`src/server/modules/chats/utils/idle-stop.ts` (`idleChatsToStop`).
