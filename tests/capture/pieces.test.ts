import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtInto, captureRefusal, captureTarget, type CaptureTarget } from "../../src/capture/capture.ts";
import {
  capturedCodebase,
  capturePieces,
  choosePiece,
  finishPiece,
  keepPiece,
  pieceName,
  pieceRequestFile,
  type CapturePiece,
} from "../../src/capture/pieces.ts";
import { captureProgressFile } from "../../src/capture/progress.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "turri-capture-pieces-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A place on this machine's disk, whatever the OS: `/work/...` resolved. */
const at = (...parts: string[]) => join(resolve("/work"), ...parts);

describe("/capture's words", () => {
  it("captures the chat's folder, whole, into its plain folder when given none", () => {
    expect(captureTarget("", at("app"))).toEqual({ root: at("app"), plainDir: at("app", "plain") });
  });

  it("takes what is not an option or a path for what to capture, as the person wrote it", () => {
    expect(captureTarget("the billing functionality, invoices and refunds", at("app"))).toEqual({
      root: at("app"),
      plainDir: at("app", "plain"),
      what: "the billing functionality, invoices and refunds",
    });
    // A word that names a folder is still a word: a path is written as one.
    expect(captureTarget("billing", at("app"))).toMatchObject({ root: at("app"), what: "billing" });
  });

  it("takes the first word for the codebase when it is written as a path, and the options wherever they are", () => {
    expect(captureTarget("../other --guide notes/guide.md the authoring of mementos --into ../other-plain", at("app"))).toEqual({
      root: at("other"),
      plainDir: at("other-plain"),
      what: "the authoring of mementos",
      guide: { file: "notes/guide.md", path: at("app", "notes", "guide.md") },
    });
    expect(captureTarget("./app --into=out", at())).toEqual({ root: at("app"), plainDir: at("out") });
    expect(captureTarget(".", at("app"))).toEqual({ root: at("app"), plainDir: at("app", "plain") });
    // A path later on is part of the words.
    expect(captureTarget("the code in src/billing", at("app"))).toMatchObject({ root: at("app"), what: "the code in src/billing" });
  });

  it("keeps the lines of what to capture, and only the spaces an option leaves", () => {
    expect(captureTarget("billing:\n- invoices\n- refunds --guide g.md", at("app"))).toMatchObject({ what: "billing:\n- invoices\n- refunds" });
  });

  it("goes on capturing the codebase a captured project is of when run in that project with no path or a path inside that codebase", () => {
    expect(captureTarget("the authoring functionality", at("app", "plain"), at("app"))).toEqual({
      root: at("app"),
      plainDir: at("app", "plain"),
      what: "the authoring functionality",
    });
    expect(captureTarget("", at("app", "plain"), at("app"))).toEqual({ root: at("app"), plainDir: at("app", "plain") });
    // A path inside the project's own codebase is a piece of that codebase captured into the project, never a new <subfolder>/plain.
    expect(captureTarget("../src/sp_ui/sandworm", at("app", "plain"), at("app"))).toEqual({
      root: at("app"),
      plainDir: at("app", "plain"),
      what: "src/sp_ui/sandworm",
    });
    expect(captureTarget("../src/sp_ui/sandworm and its hooks", at("app", "plain"), at("app"))).toEqual({
      root: at("app"),
      plainDir: at("app", "plain"),
      what: "src/sp_ui/sandworm and its hooks",
    });
    expect(captureTarget("src/sp_ui/sandworm", at("app", "plain"), at("app"))).toEqual({
      root: at("app"),
      plainDir: at("app", "plain"),
      what: "src/sp_ui/sandworm",
    });
    // A path outside the project's codebase is another codebase, as anywhere.
    expect(captureTarget("../../other", at("app", "plain"), at("app"))).toEqual({ root: at("other"), plainDir: at("other", "plain") });
  });

  it("says what is wrong with an option given without its value, or twice", () => {
    expect(captureTarget("billing --guide", at("app"))).toEqual({ problem: expect.stringContaining("--guide names a file of guidance for the capture") });
    expect(captureTarget("--into", at("app"))).toEqual({ problem: expect.stringContaining("--into names the folder the ***plain goes into") });
    expect(captureTarget("--into a --into b", at("app"))).toEqual({ problem: expect.stringContaining("--into is given twice") });
  });
});

describe("a capture into a project that builds into a codebase", () => {
  /** A codebase with a project in plain/ that builds into it, as turri sets one up in a codebase it is started in (openProject). */
  const existingCodebase = () => {
    const root = join(dir, "app");
    mkdirSync(join(root, "plain"), { recursive: true });
    writeFileSync(join(root, "main.py"), "print('hi')\n");
    writeFileSync(join(root, "plain", "config.turri.yaml"), "build-into: ..\n");
    return root;
  };

  it("captures the codebase into the project from the project itself, and from the codebase", () => {
    const root = existingCodebase();
    const plainDir = join(root, "plain");
    expect(builtInto(plainDir)).toBe(root);
    for (const target of [captureTarget("billing", plainDir, builtInto(plainDir)), captureTarget("", root), captureTarget("..", plainDir)]) {
      expect(target).toMatchObject({ root, plainDir });
      expect(captureRefusal(target as CaptureTarget, plainDir)).toBeUndefined();
    }
  });

  it("refuses the project as a codebase, and a capture of another codebase into it", () => {
    const root = existingCodebase();
    const plainDir = join(root, "plain");
    mkdirSync(join(dir, "other"));
    expect(captureRefusal(captureTarget(".", plainDir) as CaptureTarget, plainDir)).toBe(
      `${plainDir} is a project that builds into ${root} (build-into:), not a codebase: /capture there, with no path, captures ${root} into it. Nothing was started.`,
    );
    expect(captureRefusal(captureTarget("../../other --into .", plainDir) as CaptureTarget, plainDir)).toBe(
      `${plainDir} builds into ${root} (build-into:), so a capture into it is of that codebase: /capture there with no path - or name another folder with --into. Nothing was started.`,
    );
  });

  it("captures a subfolder of a codebase with an existing plain/ project into that project even when called from the codebase root", () => {
    const root = existingCodebase();
    const plainDir = join(root, "plain");
    const sub = join(root, "src", "sp_ui", "sandworm");
    mkdirSync(sub, { recursive: true });
    expect(captureTarget("./src/sp_ui/sandworm", root)).toEqual({
      root,
      plainDir,
      what: "src/sp_ui/sandworm",
    });
    expect(captureTarget("../src/sp_ui/sandworm", plainDir, root)).toEqual({
      root,
      plainDir,
      what: "src/sp_ui/sandworm",
    });
  });

  it("takes a folder that builds into none for no project of a codebase", () => {
    mkdirSync(join(dir, "plain"));
    writeFileSync(join(dir, "plain", "config.turri.yaml"), "conformance-tests: true\n");
    expect(builtInto(join(dir, "plain"))).toBeUndefined();
    expect(builtInto(join(dir, "nowhere"))).toBeUndefined();
  });
});

describe("a capture's pieces", () => {
  const plainDir = () => join(dir, "plain");
  const kept = () => capturePieces(plainDir());
  // A capture's project, as a capture writes it first: its config.
  beforeEach(() => {
    mkdirSync(plainDir(), { recursive: true });
    writeFileSync(join(plainDir(), "config.turri.yaml"), "conformance-tests: true\n");
  });

  it("starts the whole codebase as its first piece when nothing is asked for", () => {
    const chosen = choosePiece([], {}, 1000);
    expect(chosen).toEqual({ piece: { number: 1, started: 1000 }, earlier: [], goesOn: false });
    expect(pieceName(chosen.piece, chosen.earlier)).toBe("the whole codebase");
  });

  it("keeps each piece, and the request of one asked for with words or a guide for its agent to read again", () => {
    const guide = { file: "guide.md", text: "Name the modules after what the person does.\n" };
    keepPiece(plainDir(), dir, choosePiece([], { what: "the billing functionality", guide }, 1000));
    expect(kept()).toEqual([{ number: 1, what: "the billing functionality", guide, started: 1000 }]);
    // The codebase is kept from the project: the two moved together still find each other.
    expect(JSON.parse(readFileSync(join(plainDir(), ".turri", "capture", "pieces.json"), "utf8"))).toMatchObject({ codebase: ".." });
    expect(capturedCodebase(plainDir())).toBe(dir);
    const request = readFileSync(pieceRequestFile(plainDir(), 1), "utf8");
    expect(request).toContain("# Piece 1 of the capture, as the person asked for it");
    expect(request).toContain("What to capture, in their words:\n\nthe billing functionality");
    expect(request).toContain("Their guide, from guide.md:\n\nName the modules after what the person does.");
  });

  it("goes on with a piece stopped before it was done when nothing else is asked for - its own words, or none", () => {
    keepPiece(plainDir(), dir, choosePiece([], { what: "the billing functionality" }, 1000));
    expect(choosePiece(kept(), {}, 2000)).toMatchObject({ piece: { number: 1, what: "the billing functionality", started: 1000 }, earlier: [], goesOn: true });
    expect(choosePiece(kept(), { what: "  The billing\nfunctionality " }, 2000)).toMatchObject({ goesOn: true, piece: { number: 1 } });
    // A guide given now takes the place of its own.
    const guide = { file: "better.md", text: "Smaller modules." };
    expect(choosePiece(kept(), { guide }, 2000)).toMatchObject({ goesOn: true, piece: { number: 1, guide } });
  });

  it("starts a new piece after the pieces before it - one stopped before it was done left as it was", () => {
    keepPiece(plainDir(), dir, choosePiece([], { what: "the billing functionality" }, 1000));
    finishPiece(plainDir(), 1, 1500);
    const authoring = choosePiece(kept(), { what: "the authoring functionality" }, 2000);
    expect(authoring).toEqual({
      piece: { number: 2, what: "the authoring functionality", started: 2000 },
      earlier: [{ number: 1, what: "the billing functionality", started: 1000, done: 1500 }],
      goesOn: false,
    });
    keepPiece(plainDir(), dir, authoring);
    const exports = choosePiece(kept(), { what: "exports" }, 3000);
    expect(exports).toMatchObject({ piece: { number: 3, what: "exports" }, goesOn: false });
    expect(exports.earlier.map((piece) => piece.done)).toEqual([1500, undefined]);
    keepPiece(plainDir(), dir, exports);
    finishPiece(plainDir(), 3, 3500);
    // Nothing asked for after the pieces: the rest of the codebase.
    const rest = choosePiece(kept(), {}, 4000);
    expect(rest).toMatchObject({ piece: { number: 4, started: 4000 }, goesOn: false });
    expect(pieceName(rest.piece, rest.earlier)).toBe("the rest of the codebase");
    expect(kept().map((piece: CapturePiece) => [piece.number, piece.done])).toEqual([
      [1, 1500],
      [2, undefined],
      [3, 3500],
    ]);
    expect(capturedCodebase(plainDir())).toBe(dir);
  });

  it("takes a capture an earlier turri started, which kept no pieces, for one piece of the whole codebase - done when its plan was", () => {
    expect(kept()).toEqual([]);
    mkdirSync(join(plainDir(), ".turri", "capture"), { recursive: true });
    writeFileSync(join(plainDir(), ".turri", "capture", "map.json"), "{}\n");
    expect(kept()).toEqual([{ number: 1, started: expect.any(Number) }]);
    writeFileSync(captureProgressFile(plainDir()), JSON.stringify({ phases: [{ title: "All of it", share: 1 }], current: 1 }));
    expect(kept()).toEqual([{ number: 1, started: expect.any(Number), done: expect.any(Number) }]);
    expect(existsSync(join(plainDir(), ".turri", "capture", "pieces.json"))).toBe(false);
    // Its codebase is its map's.
    expect(capturedCodebase(plainDir())).toBeUndefined();
    writeFileSync(join(plainDir(), ".turri", "capture", "map.json"), JSON.stringify({ root: at("app") }));
    expect(capturedCodebase(plainDir())).toBe(at("app"));
  });

  it("is no capture's project in a codebase whose root holds the .turri of a project that builds into it", () => {
    // The capture's records, at the codebase's root - as turri keeps them for a project in plain/ that builds into it.
    const codebase = join(dir, "app");
    mkdirSync(join(codebase, ".turri", "capture"), { recursive: true });
    writeFileSync(join(codebase, ".turri", "capture", "pieces.json"), JSON.stringify({ codebase: "..", pieces: [{ started: 1 }] }));
    expect(capturedCodebase(codebase)).toBeUndefined();
  });

  it("names a piece in a few words", () => {
    expect(pieceName({ number: 1, what: "billing,\n  invoices", started: 0 }, [])).toBe("billing, invoices");
    expect(pieceName({ number: 1, what: "x".repeat(200), started: 0 }, [])).toHaveLength(80);
  });
});
