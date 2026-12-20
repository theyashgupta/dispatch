import type { Route } from "@playwright/test";

/**
 * Fulfills a board route with the real response, patched by `patch`.
 *
 * @remarks When the page closes during the request, the response is disposed and the
 * read throws. Nobody reads the response then, so only that case is ignored. Every
 * other error still fails the test.
 */
export const patchBoardRoute = async <T>(
  route: Route,
  patch: (body: T) => unknown,
): Promise<void> => {
  try {
    const response = await route.fetch();
    const body = (await response.json()) as T;
    await route.fulfill({ response, json: patch(body) });
  } catch (error) {
    if (route.request().frame().page()?.isClosed() !== false) return;
    throw error;
  }
};
