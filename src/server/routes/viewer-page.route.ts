import { Router } from "express";
import { WEB_DIST_DIR } from "../shared/config/index.js";

/** This file serves the PAGE only. See docs/adr/web-routing.md. */
export const viewerPageRouter = Router();

viewerPageRouter.get("{/*rest}", (req, res) => {
  const rest = req.params.rest as string | string[] | undefined;
  const relPath = Array.isArray(rest) ? rest.join("/") : (rest ?? "");

  if (relPath === "" && !req.originalUrl.startsWith("/viewer/")) {
    const suffix = req.originalUrl.slice("/viewer".length);
    res.redirect(302, `/viewer/${suffix}`);
    return;
  }

  res.set("Cache-Control", "no-cache");
  res.sendFile(
    relPath === "" ? "viewer.html" : relPath,
    { root: WEB_DIST_DIR },
    (err) => {
      if (err && !res.headersSent) {
        res.status(404).type("text/plain").send("Not found");
      }
    },
  );
});
