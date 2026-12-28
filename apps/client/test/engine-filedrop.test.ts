import { describe, expect, test } from "bun:test";
import { FILEDROP_PORT } from "@wave/ipc";
import { filterOf } from "../src/engine.ts";
import { netmapWith, rules } from "./gate-harness.ts";

/** Filedrop (#230) needs no port in the policy: the node adds its own for whoever may already reach it. */

describe("the filter a node installs", () => {
  test("no policy is no filter", () => {
    expect(filterOf(netmapWith(undefined))).toBeNull();
  });

  test("a rule that reaches this node also lets the filedrop port through, for the same sources", () => {
    const [rule] = filterOf(netmapWith(rules(445))) ?? [];
    expect(rule?.src).toEqual(["10.64.0.2/32"]);
    expect(rule?.ports).toEqual([
      { proto: "tcp", from: 445, to: 445 },
      { proto: "tcp", from: FILEDROP_PORT, to: FILEDROP_PORT },
    ]);
  });

  test("an empty policy stays shut: a device the ACL does not let in cannot send files either", () => {
    expect(filterOf(netmapWith([]))).toEqual([]);
  });
});
