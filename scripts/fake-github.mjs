/**
 * Loopback fake of the GitHub REST API for sandbox runs (dev tooling, never imported by the app).
 *
 * Usage: node scripts/fake-github.mjs <port> <state.json>
 *
 * Point a sandbox server at it with DISPATCH_GITHUB_API_URL=http://127.0.0.1:<port>. The state
 * file is re-read on every request, so a QA step edits it to change what GitHub reports. Every
 * request's method, path and body (never its headers) is appended to requests.jsonl beside the
 * state file. Shape of state.json:
 *   { auth: boolean, token?: string, login: string, ssoOrgs?: string[], rateLimited?: boolean,
 *     totals?: { review?: number, mention?: number, assigned?: number },
 *     prs: [{ owner, repo, number, title, body?, author, draft?, state?: "open" | "closed",
 *             merged?: boolean, createdAt?, updatedAt?, base?, head?, headSha?, additions?, deletions?,
 *             categories: ("review" | "mention" | "assigned")[],
 *             files?: [{ filename, status?, additions?, deletions?, patch? }],
 *             checks?: [{ name, status?, conclusion?, url? }],
 *             statuses?: [{ context, state, url? }], mergeable?: boolean,
 *             reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED",
 *             rollup?: "SUCCESS" | "FAILURE" | "PENDING",
 *             threads?: [{ id, resolved?, outdated?, path, line?, originalLine?,
 *                          comments: [{ id, reviewId?, commit, author, bot?, body, createdAt?,
 *                                       inReplyTo? }] }],
 *             failReplies?: number[] }] }
 * A token is valid when auth is true and, if state.token is set, the bearer equals it. Reviews and
 * merges are recorded; a merge sets the PR merged and closed. A review POST answers a numeric id.
 * GraphQL `reviewThreads` pages the threads with first and after (the cursor is an index string).
 * GET /comments serves reviewComments, then each thread comment in REST shape. A reply POST to
 * /comments/:id/replies answers 422 when :id is not the first comment of a thread, 500 when :id is
 * in failReplies, else appends the reply to the thread in the state file. It binds 127.0.0.1 only
 * and refuses ports 4700 and 4710.
 */
import {
  appendFileSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";

const port = Number(process.argv[2] ?? 47955);
const statePath = process.argv[3];
if (!statePath) {
  console.error("usage: node scripts/fake-github.mjs <port> <state.json>");
  process.exit(1);
}
if (port === 4700 || port === 4710) {
  console.error("refusing a port reserved for a live Dispatch instance");
  process.exit(1);
}
const requestsPath = join(dirname(statePath), "requests.jsonl");

/** Read the current fake state from disk. */
function readState() {
  return JSON.parse(readFileSync(statePath, "utf8"));
}

/** Write the fake state through a temp file so a concurrent read never sees a partial file. */
function writeState(state) {
  writeFileSync(`${statePath}.fake-tmp`, JSON.stringify(state, null, 2));
  renameSync(`${statePath}.fake-tmp`, statePath);
}

/** The search category a query string names, or null. */
function categoryOf(q) {
  if (q.includes("review-requested:@me")) return "review";
  if (q.includes("mentions:@me")) return "mention";
  if (q.includes("assignee:@me")) return "assigned";
  return null;
}

/** A PR as a search result item. */
function searchItem(pr) {
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? "",
    html_url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
    repository_url: `https://api.github.com/repos/${pr.owner}/${pr.repo}`,
    user: {
      login: pr.author,
      avatar_url: `https://avatars.githubusercontent.com/u/${pr.number}?v=4`,
    },
    draft: pr.draft === true,
    updated_at: pr.updatedAt ?? "2026-09-25T09:00:00Z",
    pull_request: {},
  };
}

/** A PR as a node of the open pull request GraphQL search. */
function graphqlNode(state, pr) {
  const requested = pr.categories.includes("review") ? [state.login] : [];
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? "",
    url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
    createdAt: pr.createdAt ?? pr.updatedAt ?? "2026-09-25T09:00:00Z",
    updatedAt: pr.updatedAt ?? "2026-09-25T09:00:00Z",
    isDraft: pr.draft === true,
    reviewDecision: pr.reviewDecision ?? null,
    headRefName: pr.head ?? `feature-${pr.number}`,
    baseRefName: pr.base ?? "main",
    changedFiles: pr.changedFiles ?? (pr.files ?? []).length,
    mergeable:
      pr.mergeable === false
        ? "CONFLICTING"
        : pr.mergeable === true
          ? "MERGEABLE"
          : "UNKNOWN",
    author: {
      login: pr.author,
      avatarUrl: `https://avatars.githubusercontent.com/u/${pr.number}?v=4`,
    },
    repository: { nameWithOwner: `${pr.owner}/${pr.repo}` },
    reviewRequests: {
      nodes: requested.map((login) => ({ requestedReviewer: { login } })),
    },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: pr.rollup ? { state: pr.rollup } : null,
          },
        },
      ],
    },
  };
}

/** Find the PR a REST path names. */
function findPr(state, owner, repo, number) {
  return state.prs.find(
    (p) => p.owner === owner && p.repo === repo && p.number === Number(number),
  );
}

/**
 * Answer the GraphQL review thread query with one page of the PR's threads.
 *
 * @remarks The page size comes from the `first:` literal in the query text, so a QA step sees the
 * same page size the app asks for.
 */
function reviewThreadsAnswer(state, body) {
  const v = body?.variables ?? {};
  const pr = findPr(state, v.owner, v.name, v.number);
  if (!pr) {
    return {
      data: { repository: { pullRequest: null } },
      errors: [
        {
          type: "NOT_FOUND",
          message: `Could not resolve to a PullRequest with the number of ${v.number}.`,
        },
      ],
    };
  }
  const first = Number(
    /reviewThreads\(\s*first:\s*(\d+)/.exec(body.query)?.[1] ?? 100,
  );
  const start = v.after ? Number(v.after) : 0;
  const all = pr.threads ?? [];
  const end = Math.min(start + first, all.length);
  return {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            pageInfo: {
              hasNextPage: end < all.length,
              endCursor: end > start ? String(end) : null,
            },
            nodes: all.slice(start, end).map((t) => ({
              id: t.id,
              isResolved: t.resolved === true,
              isOutdated: t.outdated === true,
              path: t.path,
              line: t.line ?? null,
              originalLine: t.originalLine ?? t.line ?? null,
              comments: {
                nodes: t.comments
                  .slice(0, 20)
                  .map((c) => ({ fullDatabaseId: String(c.id) })),
              },
            })),
          },
        },
      },
    },
  };
}

/**
 * One thread comment in the REST shape of GET /pulls/:n/comments.
 *
 * @remarks GitHub sets `in_reply_to_id` on each reply, so a comment after the first one replies to
 * the first comment when the fixture gives no `inReplyTo`.
 */
function restComment(pr, thread, c) {
  const top = thread.comments[0];
  const inReplyTo = c.inReplyTo ?? (c === top ? undefined : top.id);
  return {
    id: c.id,
    pull_request_review_id: c.reviewId ?? null,
    original_commit_id: c.commit,
    commit_id: pr.headSha ?? `sha-${pr.number}`,
    ...(inReplyTo ? { in_reply_to_id: inReplyTo } : {}),
    user: { login: c.author, type: c.bot ? "Bot" : "User" },
    body: c.body,
    created_at: c.createdAt ?? "2026-09-25T09:00:00Z",
    path: thread.path,
    line: thread.outdated ? null : (thread.line ?? null),
    original_line: thread.originalLine ?? thread.line ?? null,
    html_url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}#discussion_r${c.id}`,
  };
}

/** Answer one request from the current state as [status, body, headers]. */
function answer(state, method, url, body, bearer) {
  if (!state.auth || (state.token && bearer !== state.token)) {
    return [401, { message: "Bad credentials" }, {}];
  }
  if (state.rateLimited) {
    return [
      403,
      { message: "API rate limit exceeded" },
      { "x-ratelimit-remaining": "0" },
    ];
  }
  const path = url.pathname;
  if (
    method === "POST" &&
    path === "/graphql" &&
    String(body?.query ?? "").includes("reviewThreads")
  ) {
    return [200, reviewThreadsAnswer(state, body), {}];
  }
  if (method === "POST" && path === "/graphql") {
    const q = String(body?.variables?.q ?? "");
    const repos = new Set(
      [...q.matchAll(/repo:(\S+)/g)].map((match) => match[1]),
    );
    const nodes = state.prs
      .filter(
        (p) =>
          (p.state ?? "open") === "open" && repos.has(`${p.owner}/${p.repo}`),
      )
      .map((p) => graphqlNode(state, p));
    return [200, { data: { search: { issueCount: nodes.length, nodes } } }, {}];
  }
  if (method === "GET" && path === "/user") {
    return [200, { login: state.login }, {}];
  }
  if (method === "GET" && path === "/search/issues") {
    const q = url.searchParams.get("q") ?? "";
    const cat = categoryOf(q);
    const open = state.prs.filter(
      (p) => (p.state ?? "open") === "open" && p.categories.includes(cat),
    );
    const sso = state.ssoOrgs?.length
      ? {
          "x-github-sso": `partial-results; organizations=${state.ssoOrgs.join(",")}`,
        }
      : {};
    return [
      200,
      {
        total_count: state.totals?.[cat] ?? open.length,
        incomplete_results: false,
        items: open.slice(0, 100).map(searchItem),
      },
      sso,
    ];
  }
  const m = /^\/repos\/([^/]+)\/([^/]+)\/(pulls|commits)\/([^/]+)(\/.*)?$/.exec(
    path,
  );
  if (!m) return [404, { message: "Not Found" }, {}];
  const [, owner, repo, kind, id, rest = ""] = m;
  if (state.ssoOrgs?.includes(owner)) {
    return [
      403,
      { message: "Resource protected by organization SAML enforcement." },
      {
        "x-github-sso": `required; url=https://github.com/orgs/${owner}/sso?authorization_request=fake`,
      },
    ];
  }
  if (kind === "commits") {
    const pr = state.prs.find(
      (p) =>
        p.owner === owner &&
        p.repo === repo &&
        (p.headSha ?? `sha-${p.number}`) === id,
    );
    if (!pr) return [404, { message: "Not Found" }, {}];
    if (rest === "/check-runs") {
      return [
        200,
        {
          total_count: (pr.checks ?? []).length,
          check_runs: (pr.checks ?? []).map((c) => ({
            name: c.name,
            status: c.status ?? "completed",
            conclusion: c.conclusion ?? "success",
            html_url:
              c.url ?? `https://github.com/${owner}/${repo}/runs/${c.name}`,
          })),
        },
        {},
      ];
    }
    if (rest === "/status") {
      return [
        200,
        {
          state: "success",
          statuses: (pr.statuses ?? []).map((s) => ({
            context: s.context,
            state: s.state,
            target_url: s.url ?? null,
          })),
        },
        {},
      ];
    }
    return [404, { message: "Not Found" }, {}];
  }
  const pr = findPr(state, owner, repo, id);
  if (!pr) return [404, { message: "Not Found" }, {}];
  if (method === "GET" && rest === "") {
    return [
      200,
      {
        number: pr.number,
        title: pr.title,
        body: pr.body ?? null,
        html_url: `https://github.com/${owner}/${repo}/pull/${pr.number}`,
        user: { login: pr.author },
        state: pr.state ?? "open",
        merged_at: pr.merged ? "2026-09-25T10:00:00Z" : null,
        draft: pr.draft === true,
        base: { ref: pr.base ?? "main" },
        head: {
          ref: pr.head ?? `feature-${pr.number}`,
          sha: pr.headSha ?? `sha-${pr.number}`,
        },
        additions: pr.additions ?? 0,
        deletions: pr.deletions ?? 0,
        changed_files: pr.changedFiles ?? (pr.files ?? []).length,
        review_comments: (pr.reviewComments ?? []).length,
      },
      {},
    ];
  }
  if (method === "GET" && rest === "/files") {
    return [
      200,
      (pr.files ?? []).map((f) => ({
        filename: f.filename,
        status: f.status ?? "modified",
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
        ...(f.patch !== undefined ? { patch: f.patch } : {}),
      })),
      {},
    ];
  }
  if (method === "GET" && rest === "/comments") {
    const all = [
      ...(pr.reviewComments ?? []),
      ...(pr.threads ?? []).flatMap((t) =>
        t.comments.map((c) => restComment(pr, t, c)),
      ),
    ];
    const perPage = Number(url.searchParams.get("per_page") ?? 30);
    const page = Number(url.searchParams.get("page") ?? 1);
    return [200, all.slice((page - 1) * perPage, page * perPage), {}];
  }
  const reply = /^\/comments\/(\d+)\/replies$/.exec(rest);
  if (method === "POST" && reply) {
    const commentId = Number(reply[1]);
    const thread = (pr.threads ?? []).find(
      (t) => t.comments[0]?.id === commentId,
    );
    if (!thread) {
      return [422, { message: "Validation Failed" }, {}];
    }
    if ((pr.failReplies ?? []).includes(commentId)) {
      return [500, { message: "The fake refuses this reply" }, {}];
    }
    const id =
      Math.max(
        0,
        ...(pr.threads ?? []).flatMap((t) => t.comments.map((c) => c.id)),
      ) + 1;
    thread.comments.push({
      id,
      commit: thread.comments[0].commit,
      author: state.login,
      body: String(body?.body ?? ""),
      createdAt: new Date().toISOString(),
      inReplyTo: commentId,
    });
    writeState(state);
    return [
      201,
      {
        id,
        html_url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}#discussion_r${id}`,
      },
      {},
    ];
  }
  if (method === "GET" && rest === "/reviews") {
    return [200, pr.reviews ?? [], {}];
  }
  if (method === "POST" && rest === "/reviews") {
    if (pr.author === state.login && body?.event === "APPROVE") {
      return [422, { message: "Can not approve your own pull request" }, {}];
    }
    const id = Date.now();
    return [
      200,
      {
        id,
        state: body?.event ?? "COMMENTED",
        html_url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}#pullrequestreview-${id}`,
      },
      {},
    ];
  }
  if (method === "PUT" && rest === "/merge") {
    if (pr.mergeable === false) {
      return [405, { message: "Pull Request is not mergeable" }, {}];
    }
    if (body?.sha && body.sha !== (pr.headSha ?? `sha-${pr.number}`)) {
      return [
        409,
        {
          message: "Head branch was modified. Review and try the merge again.",
        },
        {},
      ];
    }
    pr.merged = true;
    pr.state = "closed";
    writeState(state);
    return [
      200,
      { merged: true, message: "Pull Request successfully merged" },
      {},
    ];
  }
  return [404, { message: "Not Found" }, {}];
}

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
  });
  req.on("end", () => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    let body;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
    appendFileSync(
      requestsPath,
      JSON.stringify({
        at: new Date().toISOString(),
        method: req.method,
        path: url.pathname,
        query: url.search,
        body,
      }) + "\n",
    );
    const auth = req.headers.authorization ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    let status;
    let payload;
    let headers;
    try {
      [status, payload, headers] = answer(
        readState(),
        req.method,
        url,
        body,
        bearer,
      );
    } catch (err) {
      [status, payload, headers] = [
        500,
        { message: `fake state error: ${err.message}` },
        {},
      ];
    }
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(payload));
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`fake-github listening on 127.0.0.1:${port}`);
});
