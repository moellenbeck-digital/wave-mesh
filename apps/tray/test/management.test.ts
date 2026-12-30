import { expect, test } from "bun:test";
import { ExposedList, ExposedName, type Request, type Response, Status, UpdateStatus } from "@wave/ipc";
import { TrayController } from "../src/controller.ts";
import { ManagementController } from "../src/management.ts";

const status = Status.parse({
  profiles: [
    { id: "one", controlUrl: "https://control.example", state: "up", label: "one.example" },
    { id: "two", controlUrl: "https://control.example", state: "up", label: "two.example" },
  ],
});
const exposed = ExposedName.parse({
  profileId: "one",
  controlUrl: "https://control.example",
  name: "app",
  dnsName: "app.pier.one.example",
  port: 443,
  localUrl: "http://localhost:3000",
  state: "no-certificate",
});
const list = ExposedList.parse({
  profileId: "one",
  controlUrl: "https://control.example",
  allowed: true,
  zone: "pier.one.example",
  pier: { publicIpv4: "192.0.2.1", publicIpv6: null },
  names: [exposed],
});
function setup(send: (request: Request) => Promise<Response>) {
  const tray = new TrayController(send, () => {});
  tray.accept(status);
  const model = new ManagementController(tray, () => {});
  model.sync();
  return { tray, model };
}

test("publication review cannot authorize edited inputs, another wave, offline writes or duplicate clicks", async () => {
  const sent: Request[] = [];
  const { model, tray } = setup(async (request) => {
    sent.push(request);
    return { type: "ok" };
  });
  model.section = 2;
  model.piers.set("one", { list, checkedAt: Date.now() });
  model.startEdit("one", "app", 2);
  model.reviewPublication("one");
  model.draft("one").localUrl = "http://localhost:4000";
  await model.publishReviewed("one");
  expect(sent).toHaveLength(0);
  expect(model.publicationReview?.localUrl).toBe("http://localhost:4000");
  model.selected = "two";
  await model.publishReviewed("one");
  model.selected = "one";
  tray.disconnect("unreachable");
  await model.publishReviewed("one");
  expect(sent).toHaveLength(0);
  tray.accept(status);
  await Promise.all([model.publishReviewed("one"), model.publishReviewed("one")]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ command: "expose", controlUrl: "one", localUrl: "http://localhost:4000" });
  expect(model.publicationReview).toBeNull();
});

test("publishing captures the wave identity through navigation and preserves a certificate refusal", async () => {
  const claim = Promise.withResolvers<Response>();
  const requests: Request[] = [];
  const { model } = setup(async (request) => {
    requests.push(request);
    if (request.command === "expose") return claim.promise;
    if (request.command === "cert") return { type: "error", message: "DNS unavailable", notice: null };
    if (request.command === "exposed") return { type: "exposed-list", list };
    return { type: "certs", certs: [] };
  });
  const draft = { name: "app", localUrl: "http://localhost:3000", port: "443" };
  model.section = 2;
  const work = model.publish("one", draft);
  model.section = 4;
  model.selected = "two";
  draft.name = "changed";
  claim.resolve({ type: "exposed", exposed });
  await work;
  expect(
    requests.filter((r) => "controlUrl" in r).every((r) => "controlUrl" in r && r.controlUrl === "one"),
  ).toBe(true);
  expect(requests[0]).toMatchObject({ name: "app" });
  expect(model.results.get("one")).toBe("DNS unavailable");
  expect(model.resultSections.get("one")).toBe(2);
  expect(model.piers.get("one")?.list.names).toHaveLength(1);
  expect(model.piers.has("two")).toBe(false);
});

test("manual DNS remains visible after refreshing a partial publication", async () => {
  const { model } = setup(async (request) => {
    if (request.command === "expose") return { type: "exposed", exposed };
    if (request.command === "cert")
      return {
        type: "cert-waiting",
        waiting: { name: exposed.dnsName, records: [{ name: "_acme-challenge.app", value: "proof" }] },
      };
    if (request.command === "exposed") return { type: "exposed-list", list };
    return { type: "certs", certs: [] };
  });
  await model.publish("one", { name: "app", localUrl: "http://localhost:3000", port: "443" });
  expect(model.results.get("one")).toContain("_acme-challenge.app = proof");
});

test("a saved service empties its form; a refused one keeps it", async () => {
  let refuse = true;
  const sent: Request[] = [];
  const saved = [
    { name: "app", localUrl: "http://localhost:3000", state: "listening", url: null, detail: null },
  ];
  const { model } = setup(async (request) => {
    sent.push(request);
    return refuse
      ? { type: "error", message: "busy", notice: null }
      : ({ type: "local-services", services: saved } as Response);
  });
  model.section = 4;
  model.startNew("one").draft.name = "app";
  await model.savePrivate("one");
  expect(model.editor("one")?.draft.name).toBe("app");
  refuse = false;
  await model.savePrivate("one");
  expect(model.editor("one")).toBeUndefined();
  expect(model.startNew("one").draft).toEqual({ name: "", localUrl: "http://localhost:3000", port: "443" });
  // Adding never overwrites: the daemon would replace the entry of that name.
  model.draft("one", true).name = " App ";
  await model.savePrivate("one");
  expect(sent).toHaveLength(2);
  expect(model.results.get("one")).toContain("already exists");
  // Editing the same entry is the way to change it.
  const edit = model.startEdit("one", "app");
  expect(edit?.draft.localUrl).toBe("http://localhost:3000");
  await model.savePrivate("one");
  expect(sent).toHaveLength(3);
});

test("a claimed name empties the public form even when its certificate fails", async () => {
  const { model } = setup(async (request) => {
    if (request.command === "expose") return { type: "exposed", exposed };
    if (request.command === "cert") return { type: "error", message: "DNS unavailable", notice: null };
    if (request.command === "exposed") return { type: "exposed-list", list };
    return { type: "certs", certs: [] };
  });
  model.section = 2;
  model.piers.set("one", { list: { ...list, names: [] }, checkedAt: Date.now() });
  model.startNew("one").draft.name = "app";
  model.reviewPublication("one");
  await model.publishReviewed("one");
  expect(model.editor("one")).toBeUndefined();
  expect(model.results.get("one")).toBe("DNS unavailable");
  // The same name again is an edit, not a new service.
  model.startNew("one").draft.name = "app";
  model.reviewPublication("one");
  expect(model.publicationReview).toBeNull();
});

test("a certificate form closes once issued, not while DNS records are missing", async () => {
  let waiting = true;
  const { model } = setup(async (request) => {
    if (request.command === "cert" && waiting)
      return { type: "cert-waiting", waiting: { name: "x.one.example", records: [] } };
    if (request.command === "exposed") return { type: "exposed-list", list };
    return { type: "certs", certs: [] };
  });
  model.section = 3;
  model.startNew("one").draft.name = "x.one.example";
  await model.certificate("one", "x.one.example");
  expect(model.editor("one")?.draft.name).toBe("x.one.example");
  waiting = false;
  await model.certificate("one", "x.one.example");
  expect(model.editor("one")).toBeUndefined();
});

test("pushes do not fetch piers or discard drafts", () => {
  let calls = 0;
  const { tray, model } = setup(async () => {
    calls++;
    return { type: "ok" };
  });
  model.draft("one").name = "unsaved";
  for (let i = 0; i < 20; i++) {
    tray.accept(status);
    model.sync();
  }
  tray.disconnect("unreachable");
  model.sync();
  expect(model.draft("one").name).toBe("unsaved");
  expect(calls).toBe(0);
});

test("concurrent refreshes coalesce and do not run the shared-zone GET twice", async () => {
  let calls = 0;
  const response = Promise.withResolvers<Response>();
  const { model } = setup(async (request) => {
    if (request.command === "certs") return { type: "certs", certs: [] };
    calls++;
    return response.promise;
  });
  const a = model.refresh("one");
  const b = model.refresh("one");
  expect(a).toBe(b);
  response.resolve({ type: "exposed-list", list });
  await a;
  expect(calls).toBe(1);
});

test("a slow pier refresh cannot overwrite a newer certificate snapshot from another wave", async () => {
  const slowPier = Promise.withResolvers<Response>();
  let certificateReads = 0;
  const certificate = {
    profileId: "two",
    controlUrl: "https://control.example",
    name: "new.example",
    notAfter: "2027-01-01",
    renewAt: "2026-12-01",
    keyPath: "/key",
    chainPath: "/cert",
  };
  const { model } = setup(async (request) => {
    if (request.command === "certs")
      return { type: "certs", certs: ++certificateReads === 1 ? [] : [certificate] };
    if (request.command === "exposed")
      return request.controlUrl === "one" ? slowPier.promise : { type: "exposed-list", list };
    return { type: "ok" };
  });
  const older = model.refresh("one");
  await Bun.sleep(0);
  await model.certificate("two", "new.example");
  expect(model.certificates).toEqual([certificate]);
  slowPier.resolve({ type: "exposed-list", list });
  await older;
  expect(model.certificates).toEqual([certificate]);
});

test("a mutation waits out an older same-wave refresh and then fetches the resulting state", async () => {
  const slowPier = Promise.withResolvers<Response>();
  let reads = 0;
  const { model } = setup(async (request) => {
    if (request.command === "certs") return { type: "certs", certs: [] };
    if (request.command === "exposed")
      return ++reads === 1 ? slowPier.promise : { type: "exposed-list", list };
    return { type: "ok" };
  });
  const older = model.refresh("one");
  const change = model.certificate("one", "new.example");
  await Bun.sleep(0);
  expect(reads).toBe(1);
  slowPier.resolve({ type: "exposed-list", list });
  await Promise.all([older, change]);
  expect(reads).toBe(2);
});

test("certificates from two waves at one server are never merged by URL", () => {
  const { model } = setup(async () => ({ type: "ok" }));
  const certificate = {
    controlUrl: "https://control.example",
    name: "app.example",
    notAfter: "2027-01-01",
    renewAt: "2026-12-01",
    keyPath: "/private/key",
    chainPath: "/private/cert",
  };
  model.certificates = [
    { ...certificate, profileId: "one" },
    { ...certificate, profileId: "two" },
    certificate,
  ];
  expect(model.certificatesFor("one")).toEqual([{ ...certificate, profileId: "one" }]);
});

test("invalid server and port cause no writes", async () => {
  let calls = 0;
  const { model } = setup(async () => {
    calls++;
    return { type: "ok" };
  });
  await model.join("https://name:password@example.com", true);
  await model.publish("one", { name: "app", localUrl: "http://localhost:3000", port: "0" });
  expect(calls).toBe(0);
  expect(model.results.get("join")).toContain("URL");
  expect(model.resultSections.get("join")).toBe(1);
  expect(model.results.get("one")).toContain("65535");
});

test("an update refusal is shown verbatim and a new daemon version clears the old result", async () => {
  const { tray, model } = setup(async () => ({
    type: "update",
    update: UpdateStatus.parse({ autoUpdate: false, state: "unavailable" }),
    message: "Package manager owns this installation",
    notice: null,
  }));
  tray.accept(Status.parse({ daemon: { version: "1.0.0", platform: "darwin-arm64" } }));
  model.sync();
  await model.command("device", { command: "update", install: true });
  expect(model.results.get("device")).toBe("Package manager owns this installation");
  tray.accept(Status.parse({ daemon: { version: "1.1.0", platform: "darwin-arm64" } }));
  model.sync();
  expect(model.results.has("device")).toBe(false);
});

test("a failed post-publication refresh stays with Public after navigation", async () => {
  const claim = Promise.withResolvers<Response>();
  const { model } = setup(async (request) => {
    if (request.command === "expose") return claim.promise;
    if (request.command === "exposed") return { type: "error", message: "Pier unavailable", notice: null };
    return { type: "certs", certs: [] };
  });
  model.section = 2;
  const work = model.publish("one", { name: "app", localUrl: "http://localhost:3000", port: "443" });
  model.section = 4;
  claim.resolve({ type: "exposed", exposed: { ...exposed, state: "listening" } });
  await work;
  expect(model.results.get("one")).toBe("Pier unavailable");
  expect(model.resultSections.get("one")).toBe(2);
});
