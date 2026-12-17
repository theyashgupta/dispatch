import { expect, test } from "@playwright/test";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const ID = "11111111-1111-4111-8111-111111111111";
const REVIEW = "owner__repo__1";
const ROUTES = [
  `/api/sessions/${ID}/stream/requests/req-x`,
  `/api/chats/${ID}/stream/requests/req-x`,
  `/api/pr-reviews/${REVIEW}/stream/requests/req-x`,
];
const ANSWERS = [
  { choice: "allow_once" },
  { choice: "answer", answers: { q: "a" } },
];

/**
 * Posts every answer shape to every answer route from the page and returns the statuses.
 *
 * @remarks The request ids do not exist, so a request that passes the guard ends in a 404 or 409.
 */
function fromPage(page: import("@playwright/test").Page) {
  return page.evaluate(
    async ({ routes, answers }) => {
      const out: number[] = [];
      for (const r of routes)
        for (const body of answers) {
          const res = await fetch(r, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          out.push(res.status);
        }
      return out;
    },
    { routes: ROUTES, answers: ANSWERS },
  );
}

test("the page passes the user-fetch guard on every answer route, also after a reload", async ({
  page,
}) => {
  await page.goto(seeded);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    for (const status of await fromPage(page)) {
      expect(status).not.toBe(403);
      expect([404, 409]).toContain(status);
    }
  }
});

test("a call without a browser gets 403 answer-needs-user on every answer route", async ({
  request,
}) => {
  for (const r of ROUTES)
    for (const data of ANSWERS) {
      const res = await request.post(`${seeded}${r}`, { data });
      expect(res.status()).toBe(403);
      expect(await res.json()).toMatchObject({ error: "answer-needs-user" });
    }
});
