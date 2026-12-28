import { servePage, type Templates } from "./seo";
declare const __TEMPLATES__: Templates;
import { api } from "./api";
import { clerk } from "./auth";
const worker = api(clerk);
export default {
  fetch(
    request: Request,
    env: Parameters<typeof worker.fetch>[1],
    ctx: ExecutionContext,
  ) {
    const { pathname } = new URL(request.url);
    return pathname === "/api" || pathname.startsWith("/api/")
      ? worker.fetch(request, env, ctx)
      : servePage(request, env.DB, __TEMPLATES__);
  },
};
