type Probe = {
  detect(): Promise<{ state: string }>;
  models(): Promise<unknown[]>;
};

export async function capabilities(
  ids: Iterable<string>,
  lookup: (id: string) => Probe,
) {
  const ready = await Promise.all(
    Array.from(ids, async (id) => {
      try {
        const provider = lookup(id);
        if ((await provider.detect()).state === "ready")
          return [{ id, models: await provider.models() }];
      } catch {
        return [];
      }
      return [];
    }),
  );
  return ready.flat();
}

export async function callTool(
  name: "capabilities" | "read_history",
  chatId: string,
) {
  if (name === "read_history") {
    const { readChatHistory } = await import("../handoff/index.js");
    return readChatHistory(chatId);
  }
  const { providerIds, lookupProvider } = await import("../providers/index.js");
  return JSON.stringify(await capabilities(providerIds(), lookupProvider));
}
