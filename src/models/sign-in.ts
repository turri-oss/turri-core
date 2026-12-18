import { ServerResponse } from "node:http";
import { makerLabel, VENDORS, type Vendor } from "./init-config.ts";

/**
 * How a provider is signed in to, and the other ways it can be - for login to say which credentials turri runs on and
 * let the person switch: their account (a subscription - ChatGPT's, say), an API key pasted and kept by pi, or the key
 * set in their shell. pi uses a sign-in it keeps before the shell's key, so a key in the shell is used again once that
 * sign-in is forgotten (logout).
 */

/** What of pi a sign-in's state is read from: its model runtime, or a chat's model registry. */
export interface SignInSource {
  getProvider(id: string): { name: string; auth: { oauth?: { name: string; loginLabel?: string }; apiKey?: { name: string; login?: unknown } } } | undefined;
  getProviderAuthStatus(id: string): { configured: boolean; source?: string; label?: string };
}

/** A way to sign in: the account, an API key pasted, or the key in the shell - which forgets the sign-in pi keeps. */
export interface SignInWay {
  type: "oauth" | "api_key" | "environment";
  label: string;
  detail?: string;
}

export interface SignInState {
  provider: string;
  /** The provider, as pi names it. */
  name: string;
  /** How it is signed in to now, as a sentence ends: "your account - OpenAI (ChatGPT subscription)", "OPENAI_API_KEY, set in your shell". None when it is not. */
  how?: string;
  /** The ways to sign in it is not signed in with now, the account first. */
  others: SignInWay[];
}

/** The key the shell sets for a provider, by the names pi reads it from - the first set. */
function shellKey(provider: string, env: NodeJS.ProcessEnv): string | undefined {
  const names = Object.hasOwn(VENDORS, provider) ? VENDORS[provider as Vendor].keys.map((key) => key.variable) : [];
  return names.find((name) => name !== "" && (env[name] ?? "") !== "");
}

/** How a provider is signed in to and the other ways it can be. `usingOAuth`: whether its sign-in is the account's. */
export function signInState(source: SignInSource, provider: string, usingOAuth: boolean, env: NodeJS.ProcessEnv = process.env): SignInState {
  const known = source.getProvider(provider);
  const name = known?.name ?? makerLabel(provider);
  let status: ReturnType<SignInSource["getProviderAuthStatus"]>;
  try {
    status = source.getProviderAuthStatus(provider);
  } catch {
    status = { configured: false };
  }
  const oauth = known?.auth.oauth;
  const apiKey = known?.auth.apiKey;
  const kept = status.configured && status.source === "stored";
  const how = !status.configured
    ? undefined
    : usingOAuth
      ? `your account - ${oauth?.name ?? name}`
      : kept
        ? "an API key you gave pi, which it keeps"
        : status.source === "environment"
          ? `${status.label ?? "a key"}, set in your shell`
          : (status.label ?? "credentials pi found here");
  const inShell = kept ? shellKey(provider, env) : undefined;
  const others: SignInWay[] = [
    ...(oauth !== undefined && !usingOAuth ? [{ type: "oauth" as const, label: oauth.loginLabel ?? "Sign in with your account", detail: oauth.name }] : []),
    ...(apiKey?.login !== undefined
      ? [{ type: "api_key" as const, label: kept && !usingOAuth ? "Paste another API key" : "Paste an API key", detail: apiKey.name }]
      : []),
    ...(inShell !== undefined
      ? [{ type: "environment" as const, label: `Use ${inShell}`, detail: "the key set in your shell - the sign-in pi keeps is forgotten" }]
      : []),
  ];
  return { provider, name, ...(how !== undefined ? { how } : {}), others };
}

/** The name turri introduces itself with as it signs in: what OpenAI's ChatGPT sign-in shows, "Use ChatGPT to sign in to turri". */
export const SIGN_IN_NAME = "turri";

/**
 * What pi's login is given for a provider: the device id it asks for, and turri's name where the sign-in shows it -
 * OpenAI's ChatGPT sign-in, which shows pi's own name otherwise. Codex's (`openai-codex`) is left as pi has it: its
 * originator is checked by OpenAI, not shown.
 */
export function signInOptions(provider: string, getDeviceId: () => string): { getDeviceId: () => string; agentName?: string } {
  return { getDeviceId, ...(provider === "openai" ? { agentName: SIGN_IN_NAME } : {}) };
}

/** turri's mark, the jellyfish turri.dev shows: the sign-in page's picture in place of pi's. */
const TURRI_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true"><rect width="10" height="10" fill="#0D1117"/><g transform="translate(1.5 1)"><path fill="#FF5C8D" d="M2 0h3v1H2zM1 1h5v1H1zM0 2h3v1H0zM4 2h3v1H4zM0 3h7v1H0z"/><path fill="#FF7A3D" d="M3 2h1v1H3z"/><path fill="#5CE1E6" d="M1 5h1v2H1zM3 5h1v3H3zM5 5h1v2H5zM0 7h1v1H0zM6 7h1v1H6z"/></g></svg>';

/** pi's logo on the page its sign-in's callback server sends: the svg in its `logo` box. */
const PI_LOGO = /(<div class="logo">)\s*<svg[\s\S]*?<\/svg>\s*(<\/div>)/;

/** The page a sign-in ends on, with turri's mark for pi's logo - a page that is not pi's, or no longer drawn so, as it is. */
export function turriSignInPage(html: string): string {
  return PI_LOGO.test(html) ? html.replace(PI_LOGO, `$1${TURRI_MARK}$2`) : html;
}

let pagesShown = 0;
let ownEnd: ServerResponse["end"] | undefined;

/**
 * Run a sign-in with turri's mark on the page the browser lands on. pi's callback server - OpenAI's, Anthropic's... -
 * ends its answer with a page drawn with pi's logo, and has no way to be given another: while the sign-in runs, an
 * HTML page this process sends is shown with turri's mark (`turriSignInPage`); nothing else it sends is touched.
 */
export async function showingTurriPage<T>(signIn: () => Promise<T>): Promise<T> {
  if (pagesShown++ === 0) {
    const end = (ownEnd = ServerResponse.prototype.end);
    ServerResponse.prototype.end = function (this: ServerResponse, chunk?: unknown, ...rest: unknown[]) {
      const page = typeof chunk === "string" && chunk.startsWith("<!doctype html>") ? turriSignInPage(chunk) : chunk;
      return (end as (...args: unknown[]) => ServerResponse).call(this, page, ...rest);
    } as ServerResponse["end"];
  }
  try {
    return await signIn();
  } finally {
    if (--pagesShown === 0 && ownEnd !== undefined) {
      ServerResponse.prototype.end = ownEnd;
      ownEnd = undefined;
    }
  }
}
