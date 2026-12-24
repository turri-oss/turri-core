#!/usr/bin/env node
// Example: ./plain/scripts/copy-module.mjs plain system
// Take one library and its unit tests from a regenerated codebase, including an inherited library.
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const moduleName = /^[\w-][\w.-]*$/;

function checkDirectory(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Expected a directory: ${path}`);
  }
}

/** Copy from a generated code tree into either a live or disposable core checkout. */
export function copyModule(code, root, library) {
  copyLibraries(code, root, [library]);
}

/** Stage the complete selection before touching a destination. Roll back the whole batch on an error. */
export function copyLibraries(code, root, libraries, baseline) {
  for (const name of libraries) if (!moduleName.test(name)) throw new Error(`Invalid library name: ${name}`);
  const folders = libraries.flatMap((library) =>
    ["src", "tests"].map((kind) => ({
      source: join(code, kind, library),
      target: join(root, kind, library),
    })),
  );
  // Validate both halves before replacing either. Never use the separate conformance suite.
  for (const { source, target } of folders) {
    checkDirectory(dirname(source));
    checkDirectory(source);
    if (!readdirSync(source).length) throw new Error(`Refusing to copy an empty directory: ${source}`);
    checkDirectory(dirname(target));
    if (existsSync(target)) checkDirectory(target);
  }

  if (baseline) folders.push({ source: baseline, target: join(root, "complexity-baseline.json") });
  const staging = mkdtempSync(join(root, ".copy-module-"));
  const undo = [];
  try {
    for (const [index, { source }] of folders.entries()) {
      cpSync(source, join(staging, String(index)), {
        recursive: true,
        filter(path) {
          if (lstatSync(path).isSymbolicLink()) throw new Error(`Unexpected link in candidate: ${path}`);
          return true;
        },
      });
    }
    // Replace whole directories so files dropped by regeneration cannot mask a missing implementation.
    for (const [index, { target }] of folders.entries()) {
      const previous = join(staging, `old-${index}`);
      const next = join(staging, String(index));
      if (existsSync(target)) {
        renameSync(target, previous);
        undo.push(() => renameSync(previous, target));
      }
      renameSync(next, target);
      undo.push(() => renameSync(target, next));
    }
  } catch (error) {
    try {
      for (const restore of undo.reverse()) restore();
    } catch (rollback) {
      throw new Error(`${error.message}\nRollback failed: ${rollback.message}\nRecovery files: ${staging}`);
    }
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  rmSync(staging, { recursive: true, force: true });
  for (const { source, target } of folders) console.log(`${source} -> ${target}`);
}

if (import.meta.main) {
  const plain = dirname(import.meta.dirname);
  const args = process.argv.slice(2);
  if (args.length !== 2 || !args.every((name) => moduleName.test(name))) {
    console.error("Usage: ./plain/scripts/copy-module.mjs <plain_module> <turri_module>");
    process.exit(1);
  }
  const [build, library] = args;
  try {
    copyModule(join(plain, "plain_modules", build, "code"), dirname(plain), library);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
