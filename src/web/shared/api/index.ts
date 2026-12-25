import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import type { Router } from "../../../worker/router";
export const rpc: RouterClient<Router> = createORPCClient(
  new RPCLink({
    url: location.origin + "/api/rpc",
    fetch: async (request) => {
      const response = await fetch(request, {
        keepalive: request.url.endsWith("/progress"),
      });
      if (request.url.endsWith("/me"))
        document.documentElement.dataset.authMode =
          response.headers.get("X-Auth-Mode") ?? "google";
      if (response.status === 401 && !request.url.endsWith("/me"))
        location.replace("/");
      return response;
    },
  }),
);
export type Doc = Awaited<ReturnType<typeof rpc.catalog>>[number];
export type Passage = Awaited<ReturnType<typeof rpc.passages>>[number];
export type Note = Awaited<ReturnType<typeof rpc.annotations>>[number];
export type User = Awaited<ReturnType<typeof rpc.me>>;
