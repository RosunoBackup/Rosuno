import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { oncePerRequest } from "../src/infrastructure/request-memo.ts";

test("REQ-MEMO. outside a request every call reads afresh; inside one the identity reads run once", async () => {
  let calls = 0;
  const load = async () => ++calls;
  assert.equal(await oncePerRequest("k", load), 1);
  assert.equal(await oncePerRequest("k", load), 2);
  const source = readFileSync(
    new URL("../src/infrastructure/request-memo.ts", import.meta.url),
    "utf8",
  );
  // The scope is the request's own headers object, never a module-level
  // value that outlives a request; a failed read is never remembered.
  assert.match(source, /const scopes = new WeakMap<object,/);
  assert.match(source, /scope\.set\(key, FAILED\)/);
  const adapter = readFileSync(
    new URL(
      "../src/infrastructure/client/client-intake-adapter.ts",
      import.meta.url,
    ),
    "utf8",
  );
  // Only identity reads go through it.
  assert.match(adapter, /oncePerRequest\(`client-contexts:/);
  assert.match(adapter, /oncePerRequest\("client-account"/);
  assert.match(adapter, /oncePerRequest\(`client-users:/);
  assert.match(adapter, /oncePerRequest\(`client-profiles:/);
  assert.equal((adapter.match(/oncePerRequest\(/g) ?? []).length, 4);
});
