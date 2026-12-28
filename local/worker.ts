import { servePage, type Templates } from "../src/worker/seo";
declare const __TEMPLATES__: Templates;
﻿import { api, reply } from "../src/worker/api";
import { check, json } from "../src/worker/input";
const accounts = {
  maker: "Ayu Wibowo",
  member: "Bayu Putra",
  organizer: "Indah Dewi",
};
const cookie = (r: Request) =>
  r.headers
    .get("cookie")
    ?.match(/(?:^|; *)demo_session=([a-f0-9-]{36})(?:;|$)/)?.[1] ?? "";
const worker = api(
  async (r, e) => {
    const row = await e.DB.prepare(
      "SELECT account FROM sessions WHERE token=? AND expires>?",
    )
      .bind(cookie(r), Date.now())
      .first<{ account: keyof typeof accounts }>();
    return row
      ? {
          id: row.account,
          organizer: row.account === "organizer",
          credit: async () => accounts[row.account],
        }
      : null;
  },
  async (r, e) => {
    const token = crypto.randomUUID();
    if (r.method === "POST") {
      const { account } = await json(r);
      check(typeof account === "string" && Object.hasOwn(accounts, account));
      await e.DB.prepare("INSERT INTO sessions VALUES (?,?,?)")
        .bind(token, account, Date.now() + 86400000)
        .run();
    } else check(r.method === "DELETE", 405);
    await e.DB.prepare("DELETE FROM sessions WHERE token=? OR expires<=?")
      .bind(cookie(r), Date.now())
      .run();
    return reply({}, 200, {
      "Set-Cookie":
        "demo_session=" +
        token +
        "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" +
        (r.method === "POST" ? 86400 : 0),
    });
  },
);
export default {
  fetch(r: Request, e: Parameters<typeof worker.fetch>[1]) {
    const { hostname, pathname } = new URL(r.url);
    if (!["127.0.0.1", "localhost"].includes(hostname)) return reply({}, 403);
    return pathname === "/api" || pathname.startsWith("/api/")
      ? worker.fetch(r, e)
      : servePage(r, e.DB, __TEMPLATES__);
  },
};
