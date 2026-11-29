/**
 * Failing closed, with real packets: nothing from the tunnel reaches a service
 * address or its backend until the daemon has applied a netmap's policy -- at a
 * fresh start, after a refused policy, after the daemon stops or dies -- and
 * afterwards exactly what the policy allows.
 *
 *   bun test/e2e/iptables/gate.ts iptables   (../iptables.sh, iptables-legacy only)
 *   bun test/e2e/iptables/gate.ts nft        (../fail-closed-nft.sh, real nft)
 *
 * Run as root in a throwaway network namespace. Three namespaces:
 *
 *   peer (10.77.0.2) --- wave0 [ here: daemon + connector ] back0 --- backend (10.43.0.80, fd00::80)
 *                                                                   and a foreign target (10.43.0.81)
 *
 * The veth named wave0 stands in for the tunnel. The daemon is the real engine
 * (holdUntilShut, Tunnel.apply, Tunnel.stop) on the real LinuxLink; only
 * WireGuard, the magic socket and the address and route calls are stand-ins.
 * The connector is the real one and forwards from the first step on. What
 * counts is the backend's own packet counter.
 */
import type { FilterRule, Netmap } from "@wave/proto";
import { holdUntilShut, Tunnel } from "../../../apps/client/src/engine.ts";
import { spawnWithInputFile } from "../../../apps/client/src/link.ts";
import { LinuxLink } from "../../../apps/client/src/link-linux.ts";
import {
  detectNetfilter,
  type IptablesNetfilter,
  type IptablesTool,
  netfilterSelector,
} from "../../../apps/client/src/netfilter.ts";
import type { Profile } from "../../../apps/client/src/state.ts";
import { forwarderFor } from "../../../apps/connector/src/forward.ts";
import type { ConnectorRules } from "../../../apps/connector/src/rules.ts";

const backendKind = process.argv[2] === "nft" ? "nft" : "iptables";
const repo = new URL("../../..", import.meta.url).pathname;

let passed = 0;
const step = (title: string) => console.log(`\n== ${title}`);
function check(what: string, condition: boolean, detail = ""): void {
  if (!condition) {
    console.log(`FAIL: ${what}${detail ? `\n${detail}` : ""}`);
    console.log(save());
    process.exit(1);
  }
  passed++;
  console.log(`  ok ${what}`);
}

function sh(command: string, allowFailure = false): string {
  const result = Bun.spawnSync(["sh", "-c", command], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0 && !allowFailure) {
    console.log(`FAIL: ${command}\n${result.stderr.toString()}`);
    process.exit(1);
  }
  return result.stdout.toString();
}

/** Every rule of the namespace under test. */
const save = (): string =>
  backendKind === "nft"
    ? sh("nft list ruleset", true)
    : sh("iptables-legacy-save; ip6tables-legacy-save", true);

function flushRules(): void {
  if (backendKind === "nft") return void sh("nft flush ruleset");
  for (const binary of ["iptables-legacy", "ip6tables-legacy"]) {
    for (const table of ["filter", "nat", "mangle"])
      sh(`${binary} -t ${table} -F && ${binary} -t ${table} -X`);
  }
}

const SERVER = `
const [hosts, ports] = [process.argv[1].split(","), process.argv[2].split(",")];
for (const hostname of hosts) for (const port of ports) {
  Bun.listen({ hostname, port: Number(port), socket: {
    data() {}, open(socket) { socket.write(port + " " + socket.remoteAddress); socket.end(); } } });
}
const udp = (process.argv[3] ?? "").split(",").filter(Boolean);
for (const hostname of hosts) for (const port of udp) {
  await Bun.udpSocket({ hostname, port: Number(port), socket: {
    data(socket, _data, from, address) { socket.send(port + " " + address, from, address); } } });
}
console.log("listening");
`;
const CLIENT = `
const [host, port, proto] = [process.argv[1], Number(process.argv[2]), process.argv[3]];
const done = (word) => { console.log(word); process.exit(0); };
setTimeout(() => done("timeout"), 700);
if (proto === "udp") {
  const socket = await Bun.udpSocket({ connect: { hostname: host, port },
    socket: { data(_s, data) { done("reply " + data.toString()); }, error() { done("refused"); } } });
  socket.send("ping");
} else {
  try {
    await Bun.connect({ hostname: host, port, socket: {
      data(_s, data) { done("reply " + data.toString()); }, close() { done("closed"); },
      connectError() { done("refused"); }, open() {} } });
  } catch { done("refused"); }
}
`;

/** "reply ...", "timeout" (dropped) or "refused" (rejected, or nobody there). */
async function connect(host: string, port: number, proto = "tcp"): Promise<string> {
  const child = Bun.spawn(["ip", "netns", "exec", "peer", "bun", "-e", CLIENT, host, String(port), proto], {
    stdout: "pipe",
  });
  return (await new Response(child.stdout).text()).trim();
}
async function listen(netns: string, hosts: string, ports: string, udpPorts = "") {
  const prefix = netns ? ["ip", "netns", "exec", netns] : [];
  const child = Bun.spawn([...prefix, "bun", "-e", SERVER, hosts, ports, udpPorts], {
    stdout: "pipe",
    stderr: "inherit",
  });
  const first = await child.stdout.getReader().read();
  if (!new TextDecoder().decode(first.value).includes("listening")) process.exit(1);
  return child;
}

/** TCP and UDP packets the backend's own kernel has received, both families. */
function arrived(): number {
  if (backendKind === "nft") {
    const listing = sh("ip netns exec backend nft list chain inet count input");
    return [...listing.matchAll(/counter packets (\d+)/g)].reduce((sum, match) => sum + Number(match[1]), 0);
  }
  return ["iptables-legacy", "ip6tables-legacy"]
    .flatMap((binary) => sh(`ip netns exec backend ${binary} -nvxL INPUT`).split("\n").slice(2))
    .filter(Boolean)
    .reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[0]), 0);
}

const SERVICE = "10.77.0.12";
const SERVICE_V6 = "fd7a:1:2::c";
/** A service address whose backend is this machine itself: the INPUT path. */
const LOCAL_SERVICE = "10.77.0.13";
const BACKEND = "10.43.0.80";
const FOREIGN = "10.43.0.81";

const EVERY_WAY: [string, number, string?][] = [
  [SERVICE, 80],
  [SERVICE, 443],
  [SERVICE_V6, 80],
  [SERVICE_V6, 443],
  [BACKEND, 80],
  [FOREIGN, 80],
  [BACKEND, 5353, "udp"],
  [LOCAL_SERVICE, 80],
];

/** Not one packet gets through: no answer, no ping, and the backend counts nothing. */
async function nothingPasses(when: string) {
  await Bun.sleep(300);
  const before = arrived();
  const answers = await Promise.all(EVERY_WAY.map(([host, port, proto]) => connect(host, port, proto)));
  const pinged = Bun.spawnSync(["ip", "netns", "exec", "peer", "ping", "-c2", "-i0.2", "-W1", BACKEND]);
  check(
    `${when}: ${EVERY_WAY.length} ways in, all dropped`,
    answers.every((answer) => answer === "timeout") && pinged.exitCode !== 0,
    EVERY_WAY.map(([host, port], i) => `${host}:${port} ${answers[i]}`).join("\n"),
  );
  check(`${when}: the backend received 0 packets`, arrived() === before, `${before} -> ${arrived()}`);
}

async function passes(when: string, host: string, port: number) {
  const before = arrived();
  const answer = await connect(host, port);
  check(`${when}: ${host}:${port} passes (${answer})`, answer.startsWith("reply"));
  check(`${when}: and the backend counted it`, arrived() > before);
}

async function dropped(when: string, host: string, port: number) {
  await Bun.sleep(200);
  const before = arrived();
  const answer = await connect(host, port);
  check(`${when}: ${host}:${port} is dropped (${answer})`, answer === "timeout");
  check(`${when}: the backend received 0 packets`, arrived() === before, `${before} -> ${arrived()}`);
}

const connectorRules: ConnectorRules = {
  interfaceName: "wave0",
  ownAddresses: ["10.77.0.9", "fd7a:1:2::9"],
  backend: { ipv4: BACKEND, ipv6: "fd00::80" },
  ports: [80, 443],
  mtu: 1280,
};

/** The real connector, plus one DNAT of our own to a backend on this machine. */
async function connectorUp() {
  const netfilter = await detectNetfilter(backendKind);
  const forwarder = forwarderFor(netfilter, { log: () => {} });
  await forwarder.guard();
  await forwarder.apply(forwarder.render(connectorRules), connectorRules);
  if (backendKind === "nft") {
    sh(
      `nft 'table ip e2e-local { chain pre { type nat hook prerouting priority dstnat - 1; iifname "wave0" ip daddr ${LOCAL_SERVICE} tcp dport 80 dnat to 10.43.0.1:8000; }; }'`,
    );
  } else {
    sh(
      `iptables-legacy -t nat -I PREROUTING 1 -i wave0 -d ${LOCAL_SERVICE} -p tcp --dport 80 -j DNAT --to-destination 10.43.0.1:8000`,
    );
  }
  return forwarder;
}

/** The veth that plays the tunnel: made by "wireguard-go", gone with it. */
async function tunnelInterface() {
  sh("ip link add wave0 type veth peer name eth0 netns peer");
  for (const address of ["10.77.0.9/24", `${SERVICE}/32`, `${LOCAL_SERVICE}/32`]) {
    sh(`ip addr add ${address} dev wave0`);
  }
  sh(`ip -6 addr add fd7a:1:2::9/64 dev wave0 nodad && ip -6 addr add ${SERVICE_V6}/128 dev wave0 nodad`);
  sh("ip link set wave0 up");
  sh("ip -n peer link set eth0 up && ip -n peer addr add 10.77.0.2/24 dev eth0");
  sh("ip -n peer -6 addr add fd7a:1:2::2/64 dev eth0 nodad");
  sh("ip -n peer route add 10.43.0.0/24 via 10.77.0.9");
  sh("ip -n peer -6 route add fd00::/64 via fd7a:1:2::9");
  // The first packets wait for the neighbours; the checks do not.
  sh("ip netns exec peer ping -c2 -i0.2 -W2 10.77.0.9");
  sh("ip netns exec peer ping -c3 -i0.5 -W2 fd7a:1:2::9");
}
function dropTunnelInterface() {
  sh("ip link del wave0", true);
}

step(`two namespaces behind the connector, filtering with ${backendKind}`);
if (backendKind === "iptables") check("no nft binary", sh("command -v nft || true").trim() === "");
sh("ip netns add peer && ip netns add backend");
sh("ip link set lo up && ip -n peer link set lo up");
sh("sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.disable_ipv6=0 net.ipv6.conf.default.disable_ipv6=0");
sh("sysctl -qw net.ipv6.conf.all.forwarding=1 net.ipv6.conf.default.forwarding=1");
sh("ip link add back0 type veth peer name eth0 netns backend");
sh("ip addr add 10.43.0.1/24 dev back0 && ip -6 addr add fd00::1/64 dev back0 nodad && ip link set back0 up");
sh("ip -n backend link set lo up && ip -n backend link set eth0 up");
sh(`ip -n backend addr add ${BACKEND}/24 dev eth0 && ip -n backend addr add ${FOREIGN}/32 dev eth0`);
sh("ip -n backend -6 addr add fd00::80/64 dev eth0 nodad");
// Only for the control run without any rules.
sh("ip -n backend route add 10.77.0.0/24 via 10.43.0.1");
if (backendKind === "nft") {
  sh("ip netns exec backend nft add table inet count");
  sh("ip netns exec backend nft 'add chain inet count input { type filter hook input priority 0; }'");
  sh("ip netns exec backend nft add rule inet count input iifname eth0 meta l4proto '{ tcp, udp }' counter");
} else {
  for (const binary of ["iptables-legacy", "ip6tables-legacy"]) {
    for (const proto of ["tcp", "udp"]) sh(`ip netns exec backend ${binary} -I INPUT -i eth0 -p ${proto}`);
  }
}
// UDP too, so that no answer on 5353 means "dropped" and not "nobody there".
await listen("backend", BACKEND, "80,443", "5353");
await listen("backend", "fd00::80", "80,443");
await listen("backend", FOREIGN, "80");
await listen("", "10.43.0.1", "8000");
sh("ip addr add 10.77.0.9/32 dev lo");
await listen("", "10.77.0.9", "8000");
sh("ip addr del 10.77.0.9/32 dev lo");

step("control: the connector forwards and no daemon gate exists -- packets do arrive");
await tunnelInterface();
// Before the connector, whose own drop lets no UDP through.
const udpAnswer = await connect(BACKEND, 5353, "udp");
check(`control: ${BACKEND}:5353/udp answers (${udpAnswer})`, udpAnswer.startsWith("reply 5353"));
await connectorUp();
for (const [host, port] of [
  [SERVICE, 80],
  [SERVICE, 443],
  [SERVICE_V6, 80],
] as const) {
  await passes("control", host, port);
}
check("control: the local backend answers", (await connect(LOCAL_SERVICE, 80)).startsWith("reply 8000"));
dropTunnelInterface();
flushRules();

const peerRule = (port: number): FilterRule[] => [
  {
    src: ["10.77.0.2/32", "fd7a:1:2::2/128"],
    dst: [`${SERVICE}/32`, `${SERVICE_V6}/128`, `${LOCAL_SERVICE}/32`],
    ports: [{ proto: "tcp", from: port, to: port }],
  },
];

let version = 0;
const netmapWith = (packetFilter: FilterRule[] | undefined): Netmap =>
  ({
    version: ++version,
    self: {
      ipv4: "10.77.0.9",
      ipv6: "fd7a:1:2::9",
      dnsName: "nas.w.internal",
      addresses: [],
      candidates: [],
    },
    peers: [],
    relays: [],
    dns: { suffix: "w.internal", routes: [] },
    packetFilter,
  }) as unknown as Netmap;

type Variant = "default" | "filter table";

async function daemonRounds(variant: Variant) {
  /** Set to make the kernel refuse the next policy documents -- for real, with a broken line. */
  let sabotage = false;
  const newLink = async (): Promise<LinuxLink> => {
    const select = netfilterSelector({ WAVE_NETFILTER: backendKind });
    const nft = spawnWithInputFile("nft");
    const spoil = (tool: IptablesTool): IptablesTool => ({
      ...tool,
      run: async (args) =>
        variant === "filter table" && args.join(" ") === "-t mangle -S PREROUTING"
          ? { code: 3, stdout: "", stderr: "Table does not exist" }
          : tool.run(args),
      restore: (args, input) =>
        tool.restore(
          args,
          sabotage && input.includes("-A WAVE-ACL")
            ? input.replace("COMMIT\n", "-A WAVE-ACL-wave0 -j NOSUCHTARGET\nCOMMIT\n")
            : input,
        ),
    });
    return new LinuxLink(
      undefined,
      undefined,
      (args, input) =>
        nft(
          args,
          sabotage && input.includes("chain rules")
            ? `${input}add rule inet no-such-table no-such-chain accept\n`
            : input,
        ),
      undefined,
      backendKind === "nft"
        ? select
        : async () => {
            const real = (await select()) as IptablesNetfilter;
            return { ...real, v4: spoil(real.v4), v6: real.v6 && spoil(real.v6) };
          },
    );
  };

  /** One run of the daemon: the engine on the real filter, everything else a stand-in. */
  const startDaemon = async () => {
    const logged: string[] = [];
    const real = await newLink();
    await holdUntilShut(real, "wave0", (line) => logged.push(line));
    const link = {
      syncFilter: real.syncFilter.bind(real),
      holdForwarding: real.holdForwarding.bind(real),
      setUp: async () => {},
      syncAddresses: async () => ({ added: [], removed: [] }),
      syncRoutes: async () => ({ added: [], removed: [] }),
    } as unknown as LinuxLink;
    const tunnel = new Tunnel(
      { interfaceName: "wave0", nodeKey: { privateKey: "key" }, localServices: [] } as unknown as Profile,
      {
        getDevice: async () => ({ privateKey: "key", listenPort: 1, peers: [] }),
        setDevice: async () => {},
      } as never,
      {
        setPeers: async () => {},
        setStunServers: () => {},
        setRelay: () => {},
        enableProbing: () => {},
        close: async () => {},
      } as never,
      1,
      1280,
      (line) => logged.push(line),
      [],
      undefined,
      "wave0",
      link,
      false,
      300,
    );
    return { tunnel, logged, real };
  };

  step(`[${variant}] fresh start: the daemon holds before the interface exists, the connector forwards`);
  flushRules();
  let daemon = await startDaemon();
  await tunnelInterface();
  const connector = await connectorUp();
  check("the connector's DNAT is in", /DNAT|dnat/.test(save()), save());
  await nothingPasses("before the first policy");
  check(
    "the device's own port is not the gate's business",
    (await connect("10.77.0.9", 8000)).startsWith("reply"),
  );

  step(`[${variant}] the daemon's gate alone drops UDP, without the connector's drop`);
  await connector.clear();
  flushRules();
  const open = await connect(BACKEND, 5353, "udp");
  check(`control: UDP passes without any rules (${open})`, open.startsWith("reply 5353"));
  check("the daemon holds", (await daemon.real.holdForwarding("wave0")) === null);
  const before = arrived();
  const shut = await connect(BACKEND, 5353, "udp");
  check(`the gate alone: ${BACKEND}:5353/udp is dropped (${shut})`, shut === "timeout");
  check("the gate alone: the backend received 0 packets", arrived() === before, `${before} -> ${arrived()}`);
  await connectorUp();

  step(`[${variant}] the first policy opens exactly what it allows`);
  await daemon.tunnel.apply(netmapWith(peerRule(80)));
  check(
    "enforced",
    daemon.logged.some((line) => line.startsWith("policy enforced")),
    daemon.logged.join("\n"),
  );
  check("the gate is gone", !/WAVE-GATE|wave-gate/.test(save()), save());
  if (backendKind === "iptables") {
    check(
      `the policy chain is in the ${variant === "default" ? "mangle" : "filter"} table`,
      /-A FORWARD -i wave0 -j WAVE-ACL/.test(save()) === (variant === "filter table"),
      save(),
    );
  }
  await passes("policy 80", SERVICE, 80);
  await passes("policy 80", SERVICE_V6, 80);
  check("policy 80: the local backend answers", (await connect(LOCAL_SERVICE, 80)).startsWith("reply 8000"));
  await dropped("policy 80", SERVICE, 443);
  await dropped("policy 80", SERVICE_V6, 443);
  await dropped("policy 80", BACKEND, 80);
  await dropped("policy 80", FOREIGN, 80);

  step(`[${variant}] a policy the kernel refuses closes again`);
  sabotage = true;
  await daemon.tunnel.apply(netmapWith(peerRule(443)));
  check(
    "said so",
    daemon.logged.some((line) => line.includes("policy NOT enforced here") && line.includes("not forwarded")),
    daemon.logged.join("\n"),
  );
  await nothingPasses("after the policy error");
  await Bun.sleep(800);
  await nothingPasses("while the retries fail too");

  step(`[${variant}] the retry opens it, without another netmap`);
  sabotage = false;
  await Bun.sleep(3000);
  await passes("policy 443 after the retry", SERVICE, 443);
  await dropped("policy 443 after the retry", SERVICE, 80);

  step(`[${variant}] the daemon stops`);
  await daemon.tunnel.stop();
  await nothingPasses("daemon stopped");

  step(`[${variant}] and starts again: shut until its first policy`);
  daemon = await startDaemon();
  await nothingPasses("restarted, no netmap yet");
  await daemon.tunnel.apply(netmapWith(peerRule(80)));
  await passes("restarted, policy 80", SERVICE, 80);
  await dropped("restarted, policy 80", SERVICE, 443);

  step(`[${variant}] the daemon dies with the way open; the next one shuts it, old rules kept`);
  daemon = await startDaemon();
  check("the old policy is still there", /WAVE-ACL|wave-acl/.test(save()), save());
  await nothingPasses("after a crash, no netmap yet");

  step(`[${variant}] its first policy is refused: it stays shut`);
  sabotage = true;
  await daemon.tunnel.apply(netmapWith(peerRule(443)));
  await nothingPasses("first policy refused");
  sabotage = false;
  await daemon.tunnel.apply(netmapWith(peerRule(80)));
  await passes("then policy 80", SERVICE, 80);
  await dropped("then policy 80", SERVICE, 443);

  step(`[${variant}] an empty policy, then none at all`);
  await daemon.tunnel.apply(netmapWith([]));
  await nothingPasses("empty policy");
  await daemon.tunnel.apply(netmapWith(undefined));
  await passes("no policy", SERVICE, 80);
  await passes("no policy", SERVICE, 443);
  await passes("no policy", SERVICE_V6, 443);
  check("no daemon chain left", !/WAVE-(GATE|ACL)|wave-(gate|acl)/.test(save()), save());

  step(`[${variant}] removing the tunnel leaves nothing of the daemon's`);
  await daemon.tunnel.stop();
  check("stopped: shut", /WAVE-GATE|wave-gate/.test(save()), save());
  await daemon.real.remove("wave0");
  check("the interface is gone", sh("ip link show wave0 2>/dev/null || true").trim() === "");
  check("no daemon chain left", !/WAVE-(GATE|ACL)|wave-(gate|acl)/.test(save()), save());
  check("the connector's rules stay", /WAVE-CONN|wave-connector/.test(save()), save());
  await connector.clear();
}

await daemonRounds("default");
if (backendKind === "iptables") await daemonRounds("filter table");

if (backendKind === "iptables") {
  step("a lock held longer than one call waits: the daemon does not go on");
  flushRules();
  const holder = Bun.spawn(
    ["flock", process.env.XTABLES_LOCKFILE as string, "sh", "-c", "echo held; exec sleep 24"],
    { stdout: "pipe" },
  );
  await holder.stdout.getReader().read();
  const logged: string[] = [];
  const started = Date.now();
  const link = new LinuxLink(
    undefined,
    undefined,
    undefined,
    undefined,
    netfilterSelector({ WAVE_NETFILTER: "iptables" }),
  );
  await holdUntilShut(link, "wave0", (line) => logged.push(line), { minBackoffMs: 200 });
  const waited = Date.now() - started;
  check(`went on only once the lock was free (${waited} ms)`, waited >= 22_000);
  check(
    "said why it waited",
    logged.some((line) => line.includes("cannot be shut yet")),
    logged.join("\n"),
  );
  check("and the gate is in", save().includes("-A WAVE-GATE-wave0 -j DROP"), save());
  await holder.exited;
}

step("a fresh network namespace: `wave-connector guard` before there is any tunnel");
flushRules();
const guard = () => {
  const run = Bun.spawnSync(["bun", `${repo}apps/connector/src/main.ts`, "guard"], {
    env: { ...process.env, WAVE_NETFILTER: backendKind },
    stdout: "pipe",
    stderr: "pipe",
  });
  check(
    `wave-connector guard exits 0 (${run.stdout.toString().trim().split("\n").at(-1)})`,
    run.exitCode === 0,
    run.stderr.toString(),
  );
};
guard();
await tunnelInterface();
const freshLink = new LinuxLink(
  undefined,
  undefined,
  undefined,
  undefined,
  netfilterSelector({ WAVE_NETFILTER: backendKind }),
);
check(
  "a wave without a policy opens the daemon's gate",
  (await freshLink.syncFilter("wave0", null)).enforced,
);
await dropped("no connector yet", FOREIGN, 80);
await dropped("no connector yet", BACKEND, 80);
flushRules();
await passes("control: without that drop the foreign target is reached", FOREIGN, 80);

step("and beside a running connector it changes nothing");
flushRules();
const running = await connectorUp();
const withPaths = save()
  .replace(/counter packets \d+ bytes \d+/g, "")
  .replace(/\[\d+:\d+\]|^#.*$/gm, "");
guard();
check(
  "the connector's rules are as they were",
  save()
    .replace(/counter packets \d+ bytes \d+/g, "")
    .replace(/\[\d+:\d+\]|^#.*$/gm, "") === withPaths,
  save(),
);
await passes("still forwarding", SERVICE, 80);
await running.clear();

console.log(`\nPASS: ${passed} checks, fail-closed with ${backendKind}`);
process.exit(0);
