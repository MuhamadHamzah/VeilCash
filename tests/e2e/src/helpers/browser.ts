import type { CDPSession, ConsoleMessage, Page, Request, Response } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";

export interface ErrorSentinelHandle {
  getErrors: () => string[];
  assertNoErrors: () => void;
  clearErrors: () => void;
}

function isLocalOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return (
      u.hostname === "127.0.0.1" ||
      u.hostname === "localhost" ||
      u.hostname === "::1" ||
      u.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function attachErrorSentinels(page: Page): ErrorSentinelHandle {
  const errors: string[] = [];
  let appOrigin: string | null = null;

  const isSameAppOrigin = (targetUrl: string): boolean => {
    try {
      const parsed = new URL(targetUrl);
      if (isLocalOrigin(parsed.origin)) return true;
      if (appOrigin && parsed.origin === appOrigin) return true;
      const currentUrl = page.url();
      if (currentUrl && currentUrl !== "about:blank") {
        return parsed.origin === new URL(currentUrl).origin;
      }
      return false;
    } catch {
      return false;
    }
  };

  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      try {
        const u = new URL(frame.url());
        if (u.protocol === "http:" || u.protocol === "https:") {
          appOrigin = u.origin;
        }
      } catch {
        // ignore about:blank
      }
    }
  });

  page.on("pageerror", (err: Error) => {
    errors.push(`[pageerror] ${err.stack || err.message}`);
  });

  page.on("console", (msg: ConsoleMessage) => {
    if (msg.type() === "error") {
      const locUrl = msg.location()?.url ?? "";
      if (locUrl.endsWith("/favicon.ico") && msg.text().includes("404")) {
        return;
      }
      errors.push(`[console.error] ${msg.text()}${locUrl ? ` (${locUrl})` : ""}`);
    }
  });

  page.on("response", (res: Response) => {
    const status = res.status();
    const url = res.url();
    if (status >= 500) {
      errors.push(`[http ${status}] ${url}`);
      return;
    }
    if (status >= 400 && isSameAppOrigin(url)) {
      try {
        if (new URL(url).pathname === "/favicon.ico") {
          return;
        }
      } catch {
        // ignore
      }
      errors.push(`[http ${status}] ${url}`);
    }
  });

  page.on("requestfailed", (req: Request) => {
    const failureText = req.failure()?.errorText ?? "unknown";
    if (failureText === "net::ERR_ABORTED") {
      return;
    }
    const url = req.url();
    if (isSameAppOrigin(url)) {
      errors.push(`[requestfailed] ${url} (${failureText})`);
    }
  });

  return {
    getErrors: () => [...errors],
    clearErrors: () => {
      errors.length = 0;
    },
    assertNoErrors: () => {
      if (errors.length > 0) {
        throw new Error(`Browser runtime errors detected:\n${errors.join("\n")}`);
      }
    },
  };
}

export async function enableVirtualAuthenticator(page: Page): Promise<() => Promise<void>> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable", { enableUI: false });
  const result = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const authenticatorId = result.authenticatorId;
  let cleanedUp = false;

  return async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    } catch {
      // ignore if already closed
    }
    try {
      await cdp.send("WebAuthn.disable");
    } catch {
      // ignore if already closed
    }
    try {
      await cdp.detach();
    } catch {
      // ignore if already detached
    }
  };
}

export async function gotoRoute(page: Page, baseUrl: string, route: string): Promise<void> {
  let targetUrl: string;
  if (route.startsWith("http://") || route.startsWith("https://")) {
    targetUrl = route;
  } else {
    const normalizedRoute = route.startsWith("/") ? route : `/${route}`;
    const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    targetUrl = new URL(normalizedRoute.replace(/^\/+/, ""), normalizedBase).toString();
  }

  const response = await page.goto(targetUrl, { waitUntil: "load" });
  if (response && !response.ok()) {
    throw new Error(`Navigation to ${targetUrl} failed with HTTP ${response.status()}`);
  }
}

export async function decodeQrFromSelector(
  page: Page,
  selector: string,
): Promise<string | null> {
  const locator = page.locator(selector).first();
  await locator.waitFor({ state: "visible", timeout: 10_000 });
  const pngBuffer = await locator.screenshot({ type: "png" });
  const png = PNG.sync.read(pngBuffer);
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height, {
    inversionAttempts: "attemptBoth",
  });
  return decoded?.data ?? null;
}
