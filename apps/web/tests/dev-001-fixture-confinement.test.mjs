// DEV-001 fixture confinement: rows planted with foreign keys and triggers
// bypassed (session_replication_role = replica) exist only in the disposable
// local PostgreSQL proofs. No migration may execute that setting, and no proof
// file may name a hosted Supabase project (only synthetic references).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const migrations = join(here, "..", "..", "..", "supabase", "migrations");

function stripSqlComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

test("FXC-1. no migration executes session_replication_role or disables a trigger (comments excluded)", () => {
  for (const name of readdirSync(migrations).filter((f) =>
    f.endsWith(".sql"),
  )) {
    const code = stripSqlComments(readFileSync(join(migrations, name), "utf8"));
    assert.doesNotMatch(code, /session_replication_role/i, name);
    assert.doesNotMatch(code, /disable\s+trigger/i, name);
  }
});

test("FXC-2. every proof that bypasses keys starts its own local cluster and names no hosted project", () => {
  const proofs = readdirSync(here).filter((f) => f.endsWith("-db-proof.mjs"));
  assert.ok(proofs.length > 0);
  for (const name of proofs) {
    const code = readFileSync(join(here, name), "utf8");
    if (/session_replication_role\s*=\s*replica/i.test(code)) {
      // Disposable cluster: the harness initializes its own data directory,
      // or it imports the harness that does.
      assert.match(
        code,
        /initdb|ROSUNO_STAGING_FIXES_HARNESS|staging-fixes-db-proof|mvp-001-s1-db-proof/,
        name,
      );
    }
    for (const match of code.matchAll(
      /https:\/\/([^./\s"'`]+)\.supabase\.co/g,
    )) {
      // Only a template placeholder or an obviously synthetic reference.
      assert.match(match[1], /^(\$\{ref\}|synthetic[a-z]*)$/, name);
    }
  }
});
