import type { Route } from "@playwright/test";

/** When the page closes during the request, the response is disposed and the read throws. */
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
