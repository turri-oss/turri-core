import { createServer, request, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { oauthErrorHtml, oauthSuccessHtml } from "@earendil-works/pi-ai/utils/oauth-page";
import { describe, expect, it } from "vitest";
import { showingTurriPage, turriSignInPage } from "../../src/models/sign-in.ts";

const PI_COLOURS = ["#F09082", "#4D9ABF", "#F1BE58"];

/** What a server in this process answers with a page, fetched over HTTP. */
async function served(body: string, during?: (fetch: () => Promise<string>) => Promise<string>): Promise<string> {
  const server = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const fetch = () =>
    new Promise<string>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path: "/auth/callback" }, (response) => {
        let text = "";
        response.on("data", (chunk) => (text += chunk));
        response.on("end", () => resolve(text));
      })
        .on("error", reject)
        .end();
    });
  try {
    return await (during ?? ((go) => go()))(fetch);
  } finally {
    server.close();
  }
}

describe("the page a sign-in ends on", () => {
  it("shows turri's mark in place of pi's logo, on pi's pages as the installed pi draws them", () => {
    for (const page of [oauthSuccessHtml("ChatGPT authentication completed."), oauthErrorHtml("ChatGPT was not connected.", "Error: denied")]) {
      const shown = turriSignInPage(page);
      for (const colour of PI_COLOURS) expect(shown).not.toContain(colour);
      expect(shown).toContain('fill="#5CE1E6"');
      expect(shown.replace(/<div class="logo">[\s\S]*?<\/div>/, "")).toBe(page.replace(/<div class="logo">[\s\S]*?<\/div>/, ""));
    }
  });

  it("leaves a page with no logo of pi's as it is", () => {
    expect(turriSignInPage("<!doctype html><p>hello</p>")).toBe("<!doctype html><p>hello</p>");
  });

  it("swaps the logo on what this process serves only while a sign-in runs", async () => {
    const page = oauthSuccessHtml("done");
    const own = ServerResponse.prototype.end;
    const during = await served(page, (fetch) => showingTurriPage(fetch));
    expect(during).toContain('fill="#5CE1E6"');
    expect(during).not.toContain(PI_COLOURS[0]);
    expect(ServerResponse.prototype.end).toBe(own);
    expect(await served(page)).toBe(page);
  });

  it("puts the server's own answer back when a sign-in fails", async () => {
    const own = ServerResponse.prototype.end;
    await expect(showingTurriPage(() => Promise.reject(new Error("left")))).rejects.toThrow("left");
    expect(ServerResponse.prototype.end).toBe(own);
  });
});
