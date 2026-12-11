import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { readProjectConfig } from "../project/index.ts";
import { renderPrompt } from "../project/index.ts";
import { isProjectDir, slashed } from "../project/index.ts";
import { captureWorkDir } from "./capture.ts";
import { progressFinished } from "./progress.ts";

/**
 * A capture goes piece by piece (docs/capture.md): each /capture is a piece - what the person asked to capture, in their
 * words, with the guide they gave - captured into the same project, each building on the pieces before. With no words,
 * the piece is the whole codebase, or the rest of it after earlier pieces. turri keeps the pieces in the capture's
 * working folder: which one is being captured, so a capture stopped goes on with it, and each one's request in a file of
 * its own, for the agent to read again once its conversation has been summed up - and the codebase they are of, so a
 * /capture in the captured project goes on capturing it from there.
 */

export interface CapturePiece {
  /** Numbered from 1, in the order they were asked for. */
  number: number;
  /** What to capture, in the person's words: none for the whole codebase - or, after earlier pieces, the rest of it. */
  what?: string;
  /** The guide given with it: the file as the person named it, and its text as it was read. */
  guide?: { file: string; text: string };
  /** When it was first asked for, in milliseconds since the epoch. */
  started: number;
  /** When submit_capture found it done. */
  done?: number;
}

/** What the person asks for with one /capture: words of what to capture, a guide, both or neither. */
export interface PieceRequest {
  what?: string;
  guide?: { file: string; text: string };
}

/** The piece a /capture captures: a new one, or the one stopped before it was done, gone on with. */
export interface ChosenPiece {
  piece: CapturePiece;
  /** The pieces before it, in order. */
  earlier: CapturePiece[];
  /** Going on with a piece stopped before it was done. */
  goesOn: boolean;
}

const PIECES_FILE = "pieces.json";
const PIECES_DIR = "pieces";
const REQUEST_FILE = "request.md";
/** The map's data, written by every /capture: a working folder that has it and no pieces is an earlier turri's capture. */
const MAP_DATA = "map.json";

/** A piece's own folder in the capture's working folder: its request, and the working files the agent keeps for it. */
export function pieceFolder(plainDir: string, number: number): string {
  return join(captureWorkDir(plainDir), PIECES_DIR, String(number));
}

/** Where a piece's request is kept - written only for a piece asked for with words or a guide. */
export function pieceRequestFile(plainDir: string, number: number): string {
  return join(pieceFolder(plainDir, number), REQUEST_FILE);
}

/** What pieces.json holds: the codebase, from the project, and the pieces - an early record, the pieces alone. */
interface PiecesRecord {
  codebase?: string;
  pieces: unknown[];
}

function readRecord(plainDir: string): PiecesRecord | undefined {
  try {
    const kept = JSON.parse(readFileSync(join(captureWorkDir(plainDir), PIECES_FILE), "utf8")) as unknown;
    if (Array.isArray(kept)) return { pieces: kept };
    if (typeof kept !== "object" || kept === null) return undefined;
    const { codebase, pieces } = kept as { codebase?: unknown; pieces?: unknown };
    return { ...(typeof codebase === "string" && codebase !== "" ? { codebase } : {}), pieces: Array.isArray(pieces) ? pieces : [] };
  } catch {
    return undefined;
  }
}

/**
 * The codebase a capture into `plainDir` is of, when `plainDir` is a capture's project - a project, never a codebase whose
 * root holds a project's `.turri`: as its config names it
 * (`capture-from:`), else as its pieces record it, from the project - or, for a capture an earlier turri started, as its
 * map does.
 */
export function capturedCodebase(plainDir: string): string | undefined {
  // Only a project is a capture's: a codebase a project builds into holds that project's .turri at its root, the
  // capture's records with it, and is no captured project for that.
  if (!isProjectDir(plainDir)) return undefined;
  try {
    const named = readProjectConfig(plainDir).captureFrom;
    if (named !== undefined && named !== "") return resolve(plainDir, named);
  } catch {
    /* a config that does not read: the capture's own record says */
  }
  const kept = readRecord(plainDir)?.codebase;
  if (kept !== undefined) return resolve(plainDir, kept);
  try {
    const { root } = JSON.parse(readFileSync(join(captureWorkDir(plainDir), MAP_DATA), "utf8")) as { root?: unknown };
    return typeof root === "string" && root !== "" ? resolve(plainDir, root) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The pieces of the capture into `plainDir`, in order. A capture an earlier turri started, which kept no pieces, is one
 * piece of the whole codebase - done when the plan it gave capture_progress was. A record that does not read is none.
 */
export function capturePieces(plainDir: string): CapturePiece[] {
  const work = captureWorkDir(plainDir);
  if (!existsSync(join(work, PIECES_FILE))) {
    const map = join(work, MAP_DATA);
    if (!existsSync(map)) return [];
    const started = statSync(map).mtimeMs;
    return [{ number: 1, started, ...(progressFinished(plainDir) ? { done: started } : {}) }];
  }
  return (readRecord(plainDir)?.pieces ?? []).flatMap((kept, at): CapturePiece[] => {
    const each = kept as Partial<CapturePiece> | null;
    if (typeof each !== "object" || each === null || typeof each.started !== "number") return [];
    const guide = each.guide;
      return [
      {
        number: at + 1,
        ...(typeof each.what === "string" && each.what.trim() !== "" ? { what: each.what } : {}),
        ...(guide !== undefined && typeof guide.file === "string" && typeof guide.text === "string" ? { guide: { file: guide.file, text: guide.text } } : {}),
        started: each.started,
        ...(typeof each.done === "number" ? { done: each.done } : {}),
      },
    ];
  });
}

/**
 * The piece a /capture asking for `request` captures. The last piece, stopped before it was done, is gone on with when
 * the request names nothing else - no words, or its own - taking a guide given now in place of its own. Anything else is a
 * new piece, after every piece before it: one stopped before it was done stays as it was left.
 */
export function choosePiece(pieces: readonly CapturePiece[], request: PieceRequest, now = Date.now()): ChosenPiece {
  const last = pieces.at(-1);
  const open = last !== undefined && last.done === undefined ? last : undefined;
  if (open !== undefined && (request.what === undefined || sameWords(request.what, open.what))) {
    const piece = request.guide !== undefined ? { ...open, guide: request.guide } : open;
    return { piece, earlier: pieces.slice(0, -1), goesOn: true };
  }
  const piece: CapturePiece = {
    number: pieces.length + 1,
    ...(request.what !== undefined ? { what: request.what } : {}),
    ...(request.guide !== undefined ? { guide: request.guide } : {}),
    started: now,
  };
  return { piece, earlier: [...pieces], goesOn: false };
}

function sameWords(a: string, b: string | undefined): boolean {
  const words = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
  return b !== undefined && words(a) === words(b);
}

/**
 * Keeps `chosen`'s piece among the pieces of the capture of `root`, and its request in its folder when it was asked for
 * with words or a guide. The codebase is kept from the project, so the two moved together still find each other.
 */
export function keepPiece(plainDir: string, root: string, chosen: ChosenPiece): void {
  const { piece, earlier } = chosen;
  keepPieces(plainDir, [...earlier, piece], slashed(relative(plainDir, root)) || ".");
  if (piece.what === undefined && piece.guide === undefined) return;
  mkdirSync(pieceFolder(plainDir, piece.number), { recursive: true });
  writeFileSync(pieceRequestFile(plainDir, piece.number), `${pieceRequest(piece)}\n`);
}

function keepPieces(plainDir: string, pieces: readonly CapturePiece[], codebase: string | undefined): void {
  const work = captureWorkDir(plainDir);
  mkdirSync(work, { recursive: true });
  const record = { ...(codebase !== undefined ? { codebase } : {}), pieces: pieces.map(({ number: _number, ...kept }) => kept) };
  writeFileSync(join(work, PIECES_FILE), `${JSON.stringify(record, null, 2)}\n`);
}

/** A piece's request as the agent reads it again: the person's words and guide, as they gave them. */
function pieceRequest(piece: CapturePiece): string {
  return renderPrompt("capture/request", {
    number: String(piece.number),
    asked: piece.what !== undefined,
    what: piece.what ?? "",
    guided: piece.guide !== undefined,
    guide: piece.guide?.text.trim() ?? "",
    guideFile: piece.guide?.file ?? "",
  });
}

/** The piece `number` done, as submit_capture found it: the next /capture is a new piece. */
export function finishPiece(plainDir: string, number: number, now = Date.now()): void {
  const pieces = capturePieces(plainDir);
  if (pieces[number - 1] === undefined) return;
  keepPieces(plainDir, pieces.map((piece) => (piece.number === number ? { ...piece, done: now } : piece)), readRecord(plainDir)?.codebase);
}

/** What a piece is, in a few words: its words, or the whole codebase - the rest of it, after other pieces. */
export function pieceName(piece: CapturePiece, earlier: readonly CapturePiece[]): string {
  if (piece.what !== undefined) {
    const words = piece.what.replace(/\s+/g, " ").trim();
    return words.length > 80 ? `${words.slice(0, 77).trimEnd()}...` : words;
  }
  return earlier.length > 0 ? "the rest of the codebase" : "the whole codebase";
}
