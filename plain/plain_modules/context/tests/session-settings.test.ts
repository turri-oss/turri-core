// conformance tests of project:session-settings
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario drop-from-child of project:session-settings
void test("drop-from-child: drops individual override from child folder and clears all on empty replace", async () => {
  const { configOverrides, dropConfigOverride, setConfigOverrides } = await loadProject();
  await withTempDir("project-session-drop-child-", (dir) => {
    const child = path.join(dir, "sub");
    mkdirSync(child, { recursive: true });

    try {
      setConfigOverrides(dir, { review: true, debug: false });
      assert.deepStrictEqual(configOverrides(child), { review: true, debug: false });

      dropConfigOverride(child, "review");
      assert.deepStrictEqual(configOverrides(dir), { debug: false });
      assert.deepStrictEqual(configOverrides(child), { debug: false });

      setConfigOverrides(dir, {});
      assert.deepStrictEqual(configOverrides(child), {});
    } finally {
      setConfigOverrides(dir, {});
    }
  });
});

// conformance scenario session-search of project:session-settings
void test("session-search: exposes and drops memento-search override from child without touching files", async () => {
  const { configOverrides, dropConfigOverride, setConfigOverrides } = await loadProject();
  await withTempDir("project-session-search-", (dir) => {
    const cfgFile = writeFixture(dir, "config.turri.yaml", "");
    const child = path.join(dir, "nested");
    mkdirSync(child, { recursive: true });

    try {
      setConfigOverrides(dir, { experimental: { mementoSearch: true } });
      assert.deepStrictEqual(configOverrides(child), { experimental: { mementoSearch: true } });

      dropConfigOverride(child, "experimental", "mementoSearch");
      assert.deepStrictEqual(configOverrides(dir), {});
      assert.deepStrictEqual(configOverrides(child), {});
      assert.strictEqual(readFileSync(cfgFile, "utf8"), "");
      assert.strictEqual(existsSync(path.join(dir, "config.turri.nested.yaml")), false);
    } finally {
      setConfigOverrides(dir, {});
    }
  });
});

// conformance scenario release-search-only of project:session-settings
void test("release-search-only: releases only the targeted experimental flag while keeping siblings and review", async () => {
  const { configOverrides, dropConfigOverride, setConfigOverrides } = await loadProject();
  await withTempDir("project-session-release-search-", (dir) => {
    try {
      setConfigOverrides(dir, {
        experimental: { minimal: false, agentTesting: true, mementoSearch: true },
        review: false,
      });
      dropConfigOverride(dir, "experimental", "mementoSearch");
      assert.deepStrictEqual(configOverrides(dir), {
        experimental: { minimal: false, agentTesting: true },
        review: false,
      });

      setConfigOverrides(dir, {
        experimental: { minimal: false, agentTesting: true, mementoSearch: true },
        review: false,
      });
      dropConfigOverride(dir, "experimental", "agentTesting");
      assert.deepStrictEqual(configOverrides(dir), {
        experimental: { minimal: false, mementoSearch: true },
        review: false,
      });
    } finally {
      setConfigOverrides(dir, {});
    }
  });
});

// conformance scenario release-one-experiment of project:session-settings
void test("release-one-experiment: drops minimal and agentTesting individually and removes empty experimental group", async () => {
  const { configOverrides, dropConfigOverride, setConfigOverrides } = await loadProject();
  await withTempDir("project-session-release-one-", (dir) => {
    const child = path.join(dir, "child");
    mkdirSync(child, { recursive: true });

    try {
      setConfigOverrides(dir, {
        experimental: { minimal: true, agentTesting: false },
        review: false,
      });
      dropConfigOverride(child, "experimental", "minimal");
      assert.deepStrictEqual(configOverrides(dir), {
        experimental: { agentTesting: false },
        review: false,
      });

      dropConfigOverride(child, "experimental", "agentTesting");
      assert.deepStrictEqual(configOverrides(dir), { review: false });
      assert.strictEqual("experimental" in configOverrides(dir), false);

      setConfigOverrides(dir, {
        experimental: { minimal: true, agentTesting: false },
        review: false,
      });
      dropConfigOverride(child, "experimental", "agentTesting");
      assert.deepStrictEqual(configOverrides(dir), {
        experimental: { minimal: true },
        review: false,
      });
    } finally {
      setConfigOverrides(dir, {});
    }
  });
});
