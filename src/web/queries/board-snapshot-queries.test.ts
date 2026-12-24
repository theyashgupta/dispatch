import { staleVersion } from "@/lib/http";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { DEFAULT_BOARD_KEY as LOCAL } from "../../shared/board-key.js";
import { columnCount, pageCounts } from "../../shared/snapshot-counts.js";
import type {
  ActivityEvent,
  BoardKey,
  BoardSnapshot,
  TunnelState,
} from "../../shared/types.js";
import { activityFeedQueryOptions, activityKeys } from "./activity-queries.js";
import { fetchBoardSnapshot } from "./board-snapshot-api.js";
import {
  applyActivityEvent,
  applyBoardSnapshot,
  applyTunnelState,
  boardSnapshotKeys,
  boardSnapshotQueryOptions,
  connectBoardStream,
  latestBoard,
  newestBoardSnapshot,
  sameBoard,
  shouldPrefetchBoard,
  tunnelKeys,
  usePageBoardSnapshotQuery,
  type ConnectBoardStreamOptions,
} from "./board-snapshot-queries.js";

type Handler = (event: MessageEvent) => void;

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: Handler | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Handler[]>();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Handler): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
  }

  emitOpen(): void {
    this.onopen?.(new Event("open"));
  }

  emitError(): void {
    this.onerror?.(new Event("error"));
  }

  emitMessage(data: unknown): void {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  }

  emitRaw(type: string, data: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data } as MessageEvent);
    }
  }

  emitNamed(type: string, data?: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: JSON.stringify(data) } as MessageEvent);
    }
  }
}

function snap(n: number): BoardSnapshot {
  return { cards: [], syncedAt: String(n), boardKey: LOCAL };
}

function ev(id: number, reason: string | null = null): ActivityEvent {
  return {
    id,
    cardId: null,
    type: "move_manual",
    fromCol: null,
    toCol: null,
    reason,
    source: null,
    ts: "t",
  };
}

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

const realFetch = globalThis.fetch;

beforeEach(() => {
  FakeEventSource.instances = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

function start(overrides: Partial<ConnectBoardStreamOptions> = {}) {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const queryClient = newClient();
  let snapshotCalls = 0;
  const dispose = connectBoardStream({
    board: LOCAL,
    doneLimit: 50,
    queryClient,
    eventSource: FakeEventSource,
    fetchSnapshot: () => {
      snapshotCalls++;
      return Promise.resolve(snap(100 + snapshotCalls));
    },
    ...overrides,
  });
  return {
    queryClient,
    dispose,
    source: () => FakeEventSource.instances.at(-1) as FakeEventSource,
    snapshotCalls: () => snapshotCalls,
  };
}

test("boardSnapshotKeys and tunnelKeys have the documented shapes", () => {
  assert.deepEqual(boardSnapshotKeys.all, ["board-snapshot"]);
  assert.deepEqual(boardSnapshotKeys.detail(LOCAL, 50), [
    "board-snapshot",
    "LOCAL",
    50,
  ]);
  assert.deepEqual(tunnelKeys.state, ["tunnel"]);
});

test("boardSnapshotQueryOptions has the snapshot key and requests the done limit", async () => {
  const urls: string[] = [];
  globalThis.fetch = (url: string | URL | Request) => {
    urls.push(typeof url === "string" ? url : "other");
    return Promise.resolve(new Response(JSON.stringify(snap(1))));
  };
  const options = boardSnapshotQueryOptions(LOCAL, 75);
  assert.deepEqual(options.queryKey, ["board-snapshot", "LOCAL", 75]);
  assert.deepEqual(await newClient().fetchQuery(options), snap(1));
  assert.deepEqual(urls, ["/api/board?doneLimit=75"]);
});

test("boardSnapshotQueryOptions rejects a failure status so the query errors", async () => {
  globalThis.fetch = () => Promise.resolve(new Response("{}", { status: 503 }));
  await assert.rejects(
    newClient().fetchQuery(boardSnapshotQueryOptions(LOCAL, 50)),
    /board snapshot failed: 503/,
  );
});

test("boardSnapshotQueryOptions rejects a 200 with a garbled body instead of caching null", async () => {
  globalThis.fetch = () => Promise.resolve(new Response("not json"));
  const client = newClient();
  await assert.rejects(
    client.fetchQuery(boardSnapshotQueryOptions(LOCAL, 50)),
    /board snapshot failed: 200/,
  );
  assert.equal(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    undefined,
  );
});

test("boardSnapshotQueryOptions rejects a 200 with a null body instead of caching null", async () => {
  globalThis.fetch = () => Promise.resolve(new Response("null"));
  const client = newClient();
  await assert.rejects(
    client.fetchQuery(boardSnapshotQueryOptions(LOCAL, 50)),
    /board snapshot failed: unreadable body/,
  );
  assert.equal(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    undefined,
  );
});

test("fetchBoardSnapshot rejects a 200 with a non-object body", async () => {
  globalThis.fetch = () => Promise.resolve(new Response("7"));
  await assert.rejects(
    fetchBoardSnapshot(LOCAL, 50),
    new Error("board snapshot failed: unreadable body"),
  );
});

test("applyBoardSnapshot writes under the key for its done limit only", () => {
  const client = newClient();
  applyBoardSnapshot(client, LOCAL, 50, snap(1));
  assert.deepEqual(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(1),
  );
  assert.equal(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 100)),
    undefined,
  );
});

test("applyActivityEvent merges into an existing feed, newest id first", () => {
  const client = newClient();
  client.setQueryData(activityKeys.feed(LOCAL), [ev(3), ev(1)]);
  applyActivityEvent(client, LOCAL, ev(2));
  applyActivityEvent(client, LOCAL, ev(3, "replayed"));
  assert.deepEqual(client.getQueryData(activityKeys.feed(LOCAL)), [
    ev(3),
    ev(2),
    ev(1),
  ]);
});

test("an activity frame does not create a feed cache", () => {
  const client = newClient();
  applyActivityEvent(client, LOCAL, ev(7));
  assert.equal(client.getQueryData(activityKeys.feed(LOCAL)), undefined);
  const h = start();
  h.source().emitNamed("activity", ev(8));
  assert.equal(h.queryClient.getQueryData(activityKeys.feed(LOCAL)), undefined);
  h.dispose();
});

test("an activity frame during an in-flight feed fetch is kept", async () => {
  const client = newClient();
  let resolveGet: (response: Response) => void = () => undefined;
  globalThis.fetch = () =>
    new Promise<Response>((resolve) => {
      resolveGet = resolve;
    });
  const pending = client.fetchQuery(activityFeedQueryOptions(LOCAL));
  applyActivityEvent(client, LOCAL, ev(5));
  resolveGet(new Response(JSON.stringify({ events: [ev(4), ev(2)] })));
  await pending;
  assert.deepEqual(client.getQueryData(activityKeys.feed(LOCAL)), [
    ev(5),
    ev(4),
    ev(2),
  ]);
});

test("applyActivityEvent drops the oldest event at the 201st", () => {
  const client = newClient();
  client.setQueryData(activityKeys.feed(LOCAL), [ev(1)]);
  for (let id = 1; id <= 201; id++) applyActivityEvent(client, LOCAL, ev(id));
  const feed =
    client.getQueryData<ActivityEvent[]>(activityKeys.feed(LOCAL)) ?? [];
  assert.equal(feed.length, 200);
  assert.equal(feed[0]?.id, 201);
  assert.equal(feed.at(-1)?.id, 2);
});

test("applyTunnelState writes the tunnel key", () => {
  const client = newClient();
  const state: TunnelState = { status: "starting" };
  applyTunnelState(client, state);
  assert.deepEqual(client.getQueryData(tunnelKeys.state), state);
});

test("a default message reaches onBoardUpdate before the cache, then the cache", () => {
  const seen: unknown[] = [];
  const holder: { client?: QueryClient } = {};
  const h = start({
    onBoardUpdate: () => {
      seen.push(
        holder.client?.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
      );
    },
  });
  holder.client = h.queryClient;
  h.source().emitMessage(snap(9));
  assert.deepEqual(seen, [undefined]);
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(9),
  );
  h.dispose();
});

test("activity and tunnel frames route to their callbacks and cache keys", () => {
  const tunnels: TunnelState[] = [];
  const h = start({
    onTunnelState: (state) => tunnels.push(state),
  });
  h.queryClient.setQueryData(activityKeys.feed(LOCAL), [ev(3), ev(1)]);
  h.source().emitNamed("activity", ev(4));
  h.source().emitNamed("tunnel", { status: "off" });
  assert.deepEqual(tunnels, [{ status: "off" }]);
  assert.deepEqual(h.queryClient.getQueryData(activityKeys.feed(LOCAL)), [
    ev(4),
    ev(3),
    ev(1),
  ]);
  assert.deepEqual(h.queryClient.getQueryData(tunnelKeys.state), {
    status: "off",
  });
  h.dispose();
});

test("a snapshot frame invalidates only the orchestration queries of its board", () => {
  const h = start();
  const seed = (key: readonly unknown[]) =>
    h.queryClient.setQueryData(key, { seeded: true });
  seed(["orchestration", "LOCAL", "summary"]);
  seed(["orchestration", "ACME", "summary"]);
  seed(["accounts", "list"]);
  const stale = (key: readonly unknown[]) =>
    h.queryClient.getQueryState(key)?.isInvalidated;
  h.source().emitMessage({ ...snap(5), boardKey: "ACME" });
  assert.equal(stale(["orchestration", "LOCAL", "summary"]), false);
  h.source().emitMessage(snap(6));
  assert.equal(stale(["orchestration", "LOCAL", "summary"]), true);
  assert.equal(stale(["orchestration", "ACME", "summary"]), false);
  assert.equal(stale(["accounts", "list"]), false);
  h.dispose();
});

test("no listener reads an orchestration frame", () => {
  const h = start();
  h.queryClient.setQueryData(["orchestration", "LOCAL", "summary"], {});
  h.source().emitNamed("orchestration", { boardKey: "LOCAL" });
  assert.equal(
    h.queryClient.getQueryState(["orchestration", "LOCAL", "summary"])
      ?.isInvalidated,
    false,
  );
  h.dispose();
});

test("a reconnect and each successful poll invalidate the orchestration queries of the board", async () => {
  const h = start();
  await flush();
  const key = ["orchestration", "LOCAL", "summary"] as const;
  const stale = () => h.queryClient.getQueryState(key)?.isInvalidated;
  h.queryClient.setQueryData(key, { seeded: true });
  h.source().emitOpen();
  assert.equal(stale(), false);

  h.source().emitError();
  mock.timers.tick(0);
  await flush();
  assert.equal(stale(), true);

  h.queryClient.setQueryData(key, { seeded: true });
  mock.timers.tick(1_000);
  h.source().emitOpen();
  assert.equal(stale(), true);

  h.queryClient.setQueryData(key, { seeded: true });
  h.source().emitOpen();
  assert.equal(stale(), false);
  h.dispose();
});

test("ping changes no cache entry and reports connected", () => {
  const statuses: string[] = [];
  const h = start({
    fetchSnapshot: () => new Promise<BoardSnapshot>(() => {}),
    onConnection: (status) => statuses.push(status),
  });
  h.source().emitNamed("ping");
  assert.equal(h.queryClient.getQueryCache().getAll().length, 0);
  assert.deepEqual(statuses, ["connected"]);
  h.dispose();
});

test("a reopen does not refetch an observed board query and the next frame writes the cache", async () => {
  const h = start();
  let fetches = 0;
  const observer = new QueryObserver(h.queryClient, {
    ...boardSnapshotQueryOptions(LOCAL, 50),
    queryFn: () => {
      fetches++;
      return Promise.resolve(snap(1));
    },
  });
  const unsubscribe = observer.subscribe(() => undefined);
  await flush();
  assert.equal(fetches, 1);
  h.source().emitOpen();
  h.source().emitError();
  mock.timers.tick(1_000);
  assert.equal(FakeEventSource.instances.length, 2);
  h.source().emitOpen();
  await flush();
  assert.equal(fetches, 1);
  h.source().emitMessage(snap(7));
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(7),
  );
  unsubscribe();
  h.dispose();
});

test("a stream frame written during the fetch survives an older GET result", async () => {
  mock.timers.enable({ apis: ["Date"] });
  const client = newClient();
  let resolveGet: (response: Response) => void = () => undefined;
  globalThis.fetch = () =>
    new Promise<Response>((resolve) => {
      resolveGet = resolve;
    });
  const pending = client.fetchQuery(boardSnapshotQueryOptions(LOCAL, 50));
  mock.timers.tick(10);
  applyBoardSnapshot(client, LOCAL, 50, snap(9));
  mock.timers.tick(10);
  resolveGet(new Response(JSON.stringify(snap(1))));
  assert.deepEqual(await pending, snap(9));
  assert.deepEqual(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(9),
  );
});

test("connectBoardStream reuses a fresh cached snapshot for its first fetch and forces the poll fallback", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: 30_000 } },
  });
  let gets = 0;
  globalThis.fetch = () => {
    gets++;
    return Promise.resolve(new Response(JSON.stringify(snap(gets))));
  };
  await client.prefetchQuery(boardSnapshotQueryOptions(LOCAL, 50));
  const dispose = connectBoardStream({
    board: LOCAL,
    doneLimit: 50,
    queryClient: client,
    eventSource: FakeEventSource,
  });
  await flush();
  assert.equal(gets, 1);
  mock.timers.tick(7_000);
  await flush();
  assert.equal(gets, 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(2),
  );
  dispose();
});

test("onerror reconnects with a doubling backoff capped at 5 seconds", () => {
  const h = start();
  h.source().emitError();
  assert.equal(FakeEventSource.instances[0]?.closed, true);
  mock.timers.tick(999);
  assert.equal(FakeEventSource.instances.length, 1);
  mock.timers.tick(1);
  assert.equal(FakeEventSource.instances.length, 2);
  h.source().emitError();
  mock.timers.tick(1_999);
  assert.equal(FakeEventSource.instances.length, 2);
  mock.timers.tick(1);
  assert.equal(FakeEventSource.instances.length, 3);
  h.source().emitError();
  mock.timers.tick(4_000);
  assert.equal(FakeEventSource.instances.length, 4);
  h.source().emitError();
  mock.timers.tick(4_999);
  assert.equal(FakeEventSource.instances.length, 4);
  mock.timers.tick(1);
  assert.equal(FakeEventSource.instances.length, 5);
  h.dispose();
});

test("a silent stream past 45 seconds is reconnected by the watchdog", () => {
  const h = start();
  h.source().emitOpen();
  mock.timers.tick(50_000);
  assert.equal(FakeEventSource.instances[0]?.closed, true);
  mock.timers.tick(1_000);
  assert.equal(FakeEventSource.instances.length, 2);
  h.dispose();
});

test("the idle timer starts polling through fetchSnapshot and feeds the cache", async () => {
  const updates: BoardSnapshot[] = [];
  const h = start({ onBoardUpdate: (s) => updates.push(s) });
  assert.equal(h.snapshotCalls(), 1);
  await flush();
  mock.timers.tick(7_000);
  await flush();
  assert.equal(h.snapshotCalls(), 2);
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(102),
  );
  assert.deepEqual(updates, [snap(101), snap(102)]);
  h.dispose();
});

test("a stream message stops polling and discards an older polled snapshot", async () => {
  const h = start();
  h.source().emitMessage(snap(9));
  await flush();
  mock.timers.tick(60_000);
  await flush();
  assert.equal(h.snapshotCalls(), 1);
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(9),
  );
  h.dispose();
});

test("a poll that resolves after a stream frame and a later error does not overwrite the frame", async () => {
  const resolvers: Array<(snapshot: BoardSnapshot) => void> = [];
  const h = start({
    fetchSnapshot: () =>
      new Promise<BoardSnapshot>((resolve) => {
        resolvers.push(resolve);
      }),
  });
  resolvers[0]?.(snap(1));
  await flush();
  h.source().emitError();
  mock.timers.tick(1);
  await flush();
  assert.equal(resolvers.length, 2);
  mock.timers.tick(1_000);
  h.source().emitMessage(snap(9));
  h.source().emitError();
  resolvers[1]?.(snap(2));
  await flush();
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(9),
  );
  h.dispose();
});

test("dispose closes the source and no timer fires afterwards", async () => {
  const h = start();
  h.source().emitError();
  mock.timers.tick(1_000);
  await flush();
  const instances = FakeEventSource.instances.length;
  const calls = h.snapshotCalls();
  h.dispose();
  assert.equal(h.source().closed, true);
  mock.timers.tick(600_000);
  await flush();
  assert.equal(FakeEventSource.instances.length, instances);
  assert.equal(h.snapshotCalls(), calls);
});

test("dispose during the initial snapshot fetch leaves the callback and the cache untouched", async () => {
  let resolveFetch: (snapshot: BoardSnapshot) => void = () => undefined;
  const updates: BoardSnapshot[] = [];
  const statuses: string[] = [];
  const h = start({
    fetchSnapshot: () =>
      new Promise<BoardSnapshot>((resolve) => {
        resolveFetch = resolve;
      }),
    onBoardUpdate: (s) => updates.push(s),
    onConnection: (status) => statuses.push(status),
  });
  h.dispose();
  resolveFetch(snap(5));
  await flush();
  assert.deepEqual(updates, []);
  assert.deepEqual(statuses, []);
  assert.equal(h.queryClient.getQueryCache().getAll().length, 0);
  assert.equal(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    undefined,
  );
});

test("poll failures back off 8, 16 then 30 seconds and a success resets the interval to 4 seconds", async () => {
  const times: number[] = [];
  const h = start({
    fetchSnapshot: () => {
      const call = times.push(Date.now());
      return call <= 6
        ? Promise.reject(new Error("down"))
        : Promise.resolve(snap(call));
    },
  });
  for (let second = 0; second < 129; second++) {
    mock.timers.tick(1_000);
    await flush();
  }
  assert.deepEqual(
    times,
    [0, 7_000, 15_000, 31_000, 61_000, 91_000, 121_000, 125_000, 129_000],
  );
  h.dispose();
});

test("an error on a replaced source does not close the live source or schedule another reconnect", () => {
  const statuses: string[] = [];
  const h = start({ onConnection: (status) => statuses.push(status) });
  const stale = h.source();
  stale.emitError();
  mock.timers.tick(1_000);
  assert.equal(FakeEventSource.instances.length, 2);
  const live = h.source();
  assert.notEqual(live, stale);
  stale.emitError();
  assert.equal(live.closed, false);
  mock.timers.tick(10_000);
  assert.equal(FakeEventSource.instances.length, 2);
  assert.equal(live.closed, false);
  assert.deepEqual(statuses, ["disconnected"]);
  h.dispose();
});

test("ping frames every 10 seconds keep the watchdog from reconnecting for 120 seconds", () => {
  const h = start({
    fetchSnapshot: () => new Promise<BoardSnapshot>(() => {}),
  });
  const source = h.source();
  for (let i = 0; i < 12; i++) {
    mock.timers.tick(10_000);
    source.emitNamed("ping");
  }
  assert.equal(FakeEventSource.instances.length, 1);
  assert.equal(source.closed, false);
  h.dispose();
});

test("a default message resets the backoff so the next error reconnects after 1 second", () => {
  const h = start();
  h.source().emitError();
  mock.timers.tick(1_000);
  h.source().emitError();
  mock.timers.tick(2_000);
  assert.equal(FakeEventSource.instances.length, 3);
  h.source().emitMessage(snap(1));
  h.source().emitError();
  mock.timers.tick(999);
  assert.equal(FakeEventSource.instances.length, 3);
  mock.timers.tick(1);
  assert.equal(FakeEventSource.instances.length, 4);
  h.dispose();
});

test("onerror starts polling without waiting for the 7 second idle timer", async () => {
  const h = start();
  await flush();
  mock.timers.tick(1_000);
  await flush();
  assert.equal(h.snapshotCalls(), 1);
  h.source().emitError();
  mock.timers.tick(0);
  await flush();
  assert.equal(h.snapshotCalls(), 2);
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    snap(102),
  );
  h.dispose();
});

const pendingState = {
  data: undefined,
  status: "pending",
  fetchStatus: "idle",
};

test("shouldPrefetchBoard is true for an empty cache", () => {
  assert.equal(shouldPrefetchBoard([]), true);
});

test("shouldPrefetchBoard is false when a query has data", () => {
  assert.equal(
    shouldPrefetchBoard([
      { state: { ...pendingState, data: {}, status: "success" } },
    ]),
    false,
  );
});

test("shouldPrefetchBoard is false when a query is fetching", () => {
  assert.equal(
    shouldPrefetchBoard([
      { state: { ...pendingState, fetchStatus: "fetching" } },
    ]),
    false,
  );
});

test("shouldPrefetchBoard is false when a query errored", () => {
  assert.equal(
    shouldPrefetchBoard([{ state: { ...pendingState, status: "error" } }]),
    false,
  );
});

test("shouldPrefetchBoard is true for an idle pending query without data", () => {
  assert.equal(shouldPrefetchBoard([{ state: pendingState }]), true);
});

test("latestBoard prefers the current snapshot", () => {
  const current = { cards: [] } as unknown as BoardSnapshot;
  const previous = { cards: [] } as unknown as BoardSnapshot;
  assert.equal(latestBoard(current, previous, LOCAL), current);
});

test("latestBoard keeps the previous snapshot when current is undefined", () => {
  const previous = { cards: [] } as unknown as BoardSnapshot;
  assert.equal(latestBoard(undefined, previous, LOCAL), previous);
});

test("latestBoard is null when both are empty", () => {
  assert.equal(latestBoard(undefined, null, LOCAL), null);
});

test("newestBoardSnapshot picks the most recently updated board at any done limit", () => {
  const client = newClient();
  assert.equal(newestBoardSnapshot(client, LOCAL), undefined);
  client.setQueryData(boardSnapshotKeys.detail(LOCAL, 50), snap(1), {
    updatedAt: 10,
  });
  client.setQueryData(boardSnapshotKeys.detail(LOCAL, 100), snap(2), {
    updatedAt: 20,
  });
  client.setQueryData(boardSnapshotKeys.detail(LOCAL, 150), snap(3), {
    updatedAt: 5,
  });
  assert.equal(newestBoardSnapshot(client, LOCAL)?.syncedAt, "2");
});

const ACME = "ACME" as BoardKey;

function boardSnap(board: BoardKey | undefined, n: number): BoardSnapshot {
  return { cards: [], syncedAt: String(n), boardKey: board as BoardKey };
}

function recordUrls(): string[] {
  const urls: string[] = [];
  globalThis.fetch = (url: string | URL | Request) => {
    urls.push(typeof url === "string" ? url : "other");
    return Promise.resolve(new Response(JSON.stringify(snap(1))));
  };
  return urls;
}

test("split panes keep their own Done totals and the header keeps the primary board", () => {
  const client = newClient();
  for (const [key, total] of [
    [LOCAL, 400],
    [ACME, 70],
  ] as const) {
    applyBoardSnapshot(client, key, 50, {
      ...boardSnap(key, 1),
      cardCount: total + 10,
      ticketCount: total,
      doneCounts: { total, awaiting: 0, cleaned: total },
    });
  }
  const primary = newestBoardSnapshot(client, LOCAL);
  const secondary = newestBoardSnapshot(client, ACME);
  assert.ok(primary && secondary);
  assert.deepEqual(pageCounts(primary), { board: 410, tickets: 400 });
  assert.equal(columnCount("done", 50, primary.doneCounts?.total), 400);
  assert.equal(columnCount("done", 50, secondary.doneCounts?.total), 70);
  assert.equal(latestBoard(undefined, secondary, LOCAL), null);
});

test("the detail and board keys carry the board", () => {
  assert.deepEqual(boardSnapshotKeys.board(ACME), ["board-snapshot", "ACME"]);
  assert.deepEqual(boardSnapshotKeys.detail(ACME, 50), [
    "board-snapshot",
    "ACME",
    50,
  ]);
  assert.notDeepEqual(
    boardSnapshotKeys.detail(ACME, 50),
    boardSnapshotKeys.detail(LOCAL, 50),
  );
});

test("fetchBoardSnapshot for LOCAL requests the legacy URL with no board parameter", async () => {
  const urls = recordUrls();
  await fetchBoardSnapshot(LOCAL, 50);
  assert.deepEqual(urls, ["/api/board?doneLimit=50"]);
});

test("fetchBoardSnapshot for ACME appends the board parameter", async () => {
  const urls = recordUrls();
  await fetchBoardSnapshot(ACME, 50);
  assert.deepEqual(urls, ["/api/board?doneLimit=50&board=ACME"]);
});

test("applyBoardSnapshot for ACME writes under the ACME key and not the LOCAL key", () => {
  const client = newClient();
  applyBoardSnapshot(client, ACME, 50, snap(1));
  assert.deepEqual(
    client.getQueryData(boardSnapshotKeys.detail(ACME, 50)),
    snap(1),
  );
  assert.equal(
    client.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    undefined,
  );
});

test("the stream URL for LOCAL has no board parameter", () => {
  const h = start();
  assert.equal(h.source().url, "/api/stream?doneLimit=50");
  h.dispose();
});

test("the stream URL for ACME ends with the board parameter", () => {
  const h = start({ board: ACME });
  assert.equal(h.source().url, "/api/stream?doneLimit=50&board=ACME");
  h.dispose();
});

test("a stream frame for ACME is written under the ACME key", () => {
  const h = start({ board: ACME });
  h.source().emitMessage(boardSnap(ACME, 9));
  assert.deepEqual(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(ACME, 50)),
    boardSnap(ACME, 9),
  );
  assert.equal(
    h.queryClient.getQueryData(boardSnapshotKeys.detail(LOCAL, 50)),
    undefined,
  );
  h.dispose();
});

test("an activity frame of an ACME stream lands in the ACME feed only", () => {
  const h = start({ board: ACME });
  h.queryClient.setQueryData(activityKeys.feed(ACME), [ev(2)]);
  h.queryClient.setQueryData(activityKeys.feed(LOCAL), [ev(3)]);
  h.source().emitNamed("activity", { ...ev(5), boardKey: ACME });
  assert.deepEqual(h.queryClient.getQueryData(activityKeys.feed(ACME)), [
    { ...ev(5), boardKey: ACME },
    ev(2),
  ]);
  assert.deepEqual(h.queryClient.getQueryData(activityKeys.feed(LOCAL)), [
    ev(3),
  ]);
  h.dispose();
});

test("a snapshot frame of another board changes no cache entry, callback or connection state", async () => {
  const updates: string[] = [];
  const statuses: string[] = [];
  const h = start({
    board: ACME,
    fetchSnapshot: () => Promise.resolve(boardSnap(ACME, 1)),
    onBoardUpdate: (s) => updates.push(s.syncedAt ?? ""),
    onConnection: (status) => statuses.push(status),
  });
  await flush();
  assert.deepEqual(statuses, ["connected"]);
  h.source().emitMessage(boardSnap(LOCAL, 7));
  h.source().emitMessage(snap(8));
  assert.deepEqual(statuses, ["connected"]);
  assert.deepEqual(updates, ["1"]);
  assert.equal(
    h.queryClient.getQueryData<BoardSnapshot>(
      boardSnapshotKeys.detail(ACME, 50),
    )?.syncedAt,
    "1",
  );
  h.dispose();
});

test("a foreign frame leaves the poll fallback running", async () => {
  const h = start({ board: ACME });
  mock.timers.tick(7_000);
  await flush();
  const calls = h.snapshotCalls();
  h.source().emitMessage(boardSnap(LOCAL, 7));
  mock.timers.tick(4_000);
  await flush();
  assert.ok(h.snapshotCalls() > calls);
  h.dispose();
});

test("a polled snapshot of the selected board still reaches the cache and onBoardUpdate after a foreign frame", async () => {
  const updates: string[] = [];
  let call = 0;
  const h = start({
    board: ACME,
    fetchSnapshot: () => Promise.resolve(boardSnap(ACME, 100 + ++call)),
    onBoardUpdate: (s) => updates.push(s.syncedAt ?? ""),
  });
  await flush();
  h.source().emitMessage(boardSnap(LOCAL, 7));
  mock.timers.tick(7_000);
  await flush();
  mock.timers.tick(4_000);
  await flush();
  assert.ok(updates.length >= 2);
  const latest = updates.at(-1);
  assert.notEqual(latest, "1");
  assert.equal(
    h.queryClient.getQueryData<BoardSnapshot>(
      boardSnapshotKeys.detail(ACME, 50),
    )?.syncedAt,
    latest,
  );
  h.dispose();
});

test("an activity frame of another board changes no feed", () => {
  const h = start({ board: ACME });
  h.queryClient.setQueryData(activityKeys.feed(ACME), [ev(2)]);
  h.queryClient.setQueryData(activityKeys.feed(LOCAL), [ev(3)]);
  h.source().emitNamed("activity", ev(5));
  h.source().emitNamed("activity", { ...ev(6), boardKey: LOCAL });
  assert.deepEqual(h.queryClient.getQueryData(activityKeys.feed(ACME)), [
    ev(2),
  ]);
  assert.deepEqual(h.queryClient.getQueryData(activityKeys.feed(LOCAL)), [
    ev(3),
  ]);
  h.dispose();
});

test("a LOCAL stream accepts an activity frame with no boardKey", () => {
  const h = start();
  h.queryClient.setQueryData(activityKeys.feed(LOCAL), [ev(2)]);
  h.source().emitNamed("activity", ev(5));
  assert.deepEqual(h.queryClient.getQueryData(activityKeys.feed(LOCAL)), [
    ev(5),
    ev(2),
  ]);
  h.dispose();
});

test("applyActivityEvent writes into the feed of the board it is given", () => {
  const client = newClient();
  client.setQueryData(activityKeys.feed(ACME), [ev(2)]);
  client.setQueryData(activityKeys.feed(LOCAL), [ev(3)]);
  applyActivityEvent(client, ACME, ev(1));
  assert.deepEqual(client.getQueryData(activityKeys.feed(ACME)), [
    ev(2),
    ev(1),
  ]);
  assert.deepEqual(client.getQueryData(activityKeys.feed(LOCAL)), [ev(3)]);
});

test("newestBoardSnapshot ignores a newer snapshot of another board", () => {
  const client = newClient();
  client.setQueryData(boardSnapshotKeys.detail(LOCAL, 50), snap(1), {
    updatedAt: 10,
  });
  client.setQueryData(boardSnapshotKeys.detail(ACME, 50), snap(2), {
    updatedAt: 20,
  });
  assert.equal(newestBoardSnapshot(client, LOCAL)?.syncedAt, "1");
  assert.equal(newestBoardSnapshot(client, ACME)?.syncedAt, "2");
});

test("newestBoardSnapshot is undefined for a board with no cached snapshot", () => {
  const client = newClient();
  client.setQueryData(boardSnapshotKeys.detail(LOCAL, 50), snap(1));
  assert.equal(newestBoardSnapshot(client, ACME), undefined);
});

test("latestBoard keeps a previous snapshot of the same board", () => {
  const previous = boardSnap(ACME, 1);
  assert.equal(latestBoard(undefined, previous, ACME), previous);
});

test("latestBoard returns null for a previous snapshot of another board", () => {
  assert.equal(latestBoard(undefined, boardSnap(LOCAL, 1), ACME), null);
  assert.equal(latestBoard(undefined, boardSnap(ACME, 1), LOCAL), null);
});

test("latestBoard ignores a current snapshot of another board", () => {
  const previous = boardSnap(ACME, 1);
  assert.equal(latestBoard(boardSnap(LOCAL, 2), previous, ACME), previous);
  assert.equal(latestBoard(boardSnap(LOCAL, 2), null, ACME), null);
});

test("latestBoard prefers the current snapshot over a previous one of another board", () => {
  const current = boardSnap(ACME, 2);
  assert.equal(latestBoard(current, boardSnap(LOCAL, 1), ACME), current);
});

test("sameBoard treats a snapshot with no boardKey as LOCAL", () => {
  assert.equal(sameBoard(boardSnap(undefined, 1), LOCAL), true);
  assert.equal(sameBoard(boardSnap(undefined, 1), ACME), false);
  assert.equal(sameBoard(boardSnap(ACME, 1), ACME), true);
  assert.equal(sameBoard(boardSnap(ACME, 1), LOCAL), false);
  assert.equal(sameBoard(undefined, LOCAL), false);
});

test("a card_board_moved frame of another board refreshes the source and target boards and calls onBoardChange", () => {
  const seen: ActivityEvent[] = [];
  const h = start({ onBoardChange: (event) => seen.push(event) });
  const OTHER = "OTHER" as BoardKey;
  for (const key of [
    boardSnapshotKeys.detail(LOCAL, 50),
    boardSnapshotKeys.detail(ACME, 50),
    boardSnapshotKeys.detail(OTHER, 50),
  ]) {
    h.queryClient.setQueryData(key, snap(1));
  }
  const moved: ActivityEvent = {
    ...ev(9, "LOCAL-4"),
    cardId: "c1",
    type: "card_board_moved",
    source: LOCAL,
    boardKey: ACME,
  };
  h.source().emitNamed("activity", moved);
  const stale = (board: BoardKey) =>
    h.queryClient.getQueryState(boardSnapshotKeys.detail(board, 50))
      ?.isInvalidated;
  assert.equal(stale(LOCAL), true);
  assert.equal(stale(ACME), true);
  assert.equal(stale(OTHER), false);
  assert.deepEqual(seen, [moved]);
  h.dispose();
});

test("an account_moved frame marks the chats and the reviews stale", () => {
  const h = start();
  const reads = [
    ["chats", "detail", "c1"],
    ["pr-reviews", "session", "r1"],
  ];
  for (const key of reads) h.queryClient.setQueryData(key, {});
  h.source().emitNamed("activity", {
    ...ev(11, "LOCAL-4"),
    cardId: "chat1",
    type: "account_moved",
  });
  assert.deepEqual(
    reads.map((key) => h.queryClient.getQueryState(key)?.isInvalidated),
    [true, true],
  );
  h.dispose();
});

test("a board_deleted frame refreshes the board list and calls onBoardChange", () => {
  const seen: ActivityEvent[] = [];
  const h = start({ onBoardChange: (event) => seen.push(event) });
  h.queryClient.setQueryData(["boards", "list"], { boards: [] });
  const deleted: ActivityEvent = {
    ...ev(10, "ACME"),
    type: "board_deleted",
    boardKey: ACME,
  };
  h.source().emitNamed("activity", deleted);
  assert.equal(
    h.queryClient.getQueryState(["boards", "list"])?.isInvalidated,
    true,
  );
  assert.deepEqual(seen, [deleted]);
  h.dispose();
});

test("a plain activity frame never calls onBoardChange", () => {
  const seen: ActivityEvent[] = [];
  const h = start({ onBoardChange: (event) => seen.push(event) });
  h.source().emitNamed("activity", ev(11));
  assert.deepEqual(seen, []);
  h.dispose();
});

test("onBoardUpdate marks the initial cache-backed read as not fresh and each stream frame as fresh", async () => {
  const updates: [string | null, boolean][] = [];
  const h = start({
    fetchSnapshot: () => Promise.resolve(snap(1)),
    onBoardUpdate: (s, fresh) => updates.push([s.syncedAt, fresh]),
  });
  await flush();
  FakeEventSource.instances.at(-1)?.emitMessage(snap(2));
  await flush();
  h.dispose();
  assert.deepEqual(updates, [
    ["1", false],
    ["2", true],
  ]);
});

test("version frames report a change without a snapshot", () => {
  const h = start();
  h.source().emitRaw("version", "1");
  h.source().emitRaw("version", "2");
  h.dispose();
  assert.equal(staleVersion(), "2");
});

test("a page snapshot error clears on a frame for the same limit", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  globalThis.fetch = () => Promise.resolve(new Response("{}", { status: 503 }));
  await client.prefetchQuery(boardSnapshotQueryOptions(LOCAL, 100));
  function Probe() {
    const query = usePageBoardSnapshotQuery(LOCAL, 100);
    return query.isError ? "failed" : query.data?.syncedAt;
  }
  function read() {
    return renderToStaticMarkup(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
  }
  applyBoardSnapshot(client, LOCAL, 50, snap(1));
  assert.equal(read(), "failed");
  applyBoardSnapshot(client, LOCAL, 100, snap(2));
  assert.equal(read(), "2");
});
