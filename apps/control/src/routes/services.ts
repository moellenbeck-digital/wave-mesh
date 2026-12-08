import { createMemoryNonceStore, type NonceStore } from "@wave/crypto";
import { ServiceSyncRequest } from "@wave/proto";
import { Hono } from "hono";
import type { Database } from "../db/client.ts";
import { listServices, syncServices } from "../waves/services.ts";
import type { NetmapHub } from "./control-ws.ts";
import { authenticateMachine, nodeForRequest } from "./machine-auth.ts";

/**
 * Where a cluster says which names it answers for (D11).
 *
 * Authenticated with the connector's machine key, because the connector *is*
 * the cluster's membership in the wave: one identity, one tunnel, and the
 * services are addresses routed to it. The operator that watches the Ingresses
 * holds that same key -- it is not a second participant, it is the part of the
 * connector that reads Kubernetes.
 *
 * The whole set is declared at once. A cluster's objects come and go, and
 * "these are the services now" is the only shape that cannot drift: a missed
 * delete would otherwise leave a name in the wave that nothing answers for.
 */
export interface ServiceRouteDeps {
  db: Database;
  hub?: NetmapHub;
  nonces?: NonceStore;
}

export function serviceRoutes({ db, hub, nonces }: ServiceRouteDeps) {
  const app = new Hono();
  const nonceStore = nonces ?? createMemoryNonceStore();

  for (const source of ["connector", "local"] as const) {
    // A distinct route fails safely with 404 on an older control server. An
    // optional request field would be ignored there and overwrite all services.
    const path = source === "local" ? "/v1/local-services" : "/v1/services";
    app.post(path, async (c) => {
      const { result, body } = await authenticateMachine(c, nonceStore);
      if (!result.ok) return c.json({ error: result.reason }, 401);

      const found = await nodeForRequest(db, c, result.machineKey);
      if (!found.ok) return c.json({ error: found.error }, found.status);
      const node = found.node;

      const parsed = ServiceSyncRequest.safeParse(JSON.parse(body || "{}"));
      if (!parsed.success) return c.json({ error: "invalid request", detail: parsed.error.issues }, 400);

      const synced = await syncServices(db, {
        waveId: node.waveId,
        viaNodeId: node.id,
        names: parsed.data.names,
        secure: source === "local" ? [] : parsed.data.secure,
        source,
      });
      // A name that is already a device, or somebody else's service: something a
      // person has to rename, not something that broke.
      if ("conflict" in synced) return c.json({ error: synced.conflict }, 409);

      // Every device in the wave routes these addresses, so they all need the new
      // netmap -- and only when something actually moved.
      if (synced.changed) await hub?.broadcast(node.waveId);

      // Said in the log as well: an operator from before `conflicts` reads
      // only `services`, and a name that silently is not there would be found
      // by whoever tries to open it.
      for (const conflict of synced.conflicts) {
        console.warn(`services: ${conflict.reason}; not synced for node ${node.id}`);
      }

      return c.json({
        services: synced.services.map((service) => ({
          name: service.name,
          ipv4: service.ipv4,
          ipv6: service.ipv6,
        })),
        // Left out when empty, so the answer is byte for byte what it was.
        ...(synced.conflicts.length > 0 ? { conflicts: synced.conflicts } : {}),
      });
    });

    /** What this node currently answers for, for an operator that restarted. */
    app.get(path, async (c) => {
      const { result } = await authenticateMachine(c, nonceStore);
      if (!result.ok) return c.json({ error: result.reason }, 401);

      const found = await nodeForRequest(db, c, result.machineKey);
      if (!found.ok) return c.json({ error: found.error }, found.status);
      const node = found.node;

      const services = await listServices(db, node.waveId, source);
      return c.json({
        services: services
          .filter((service) => service.viaNodeId === node.id)
          .map((service) => ({ name: service.name, ipv4: service.ipv4, ipv6: service.ipv6 })),
      });
    });
  }

  return app;
}
