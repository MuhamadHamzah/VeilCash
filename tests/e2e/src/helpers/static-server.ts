import http from "node:http";
import fs from "node:fs";
import path from "node:path";

export interface StaticServerHandle {
  url: string;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".zkey": "application/octet-stream",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isInsideRoot(resolvedRoot: string, candidate: string): boolean {
  const rel = path.relative(resolvedRoot, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function sendText(
  res: http.ServerResponse,
  statusCode: number,
  body: string,
  method: string,
  extraHeaders?: Record<string, string>,
): void {
  const buf = Buffer.from(body, "utf8");
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(buf.length),
    "Cache-Control": "no-store",
    ...(extraHeaders ?? {}),
  });
  if (method === "HEAD") {
    res.end();
  } else {
    res.end(buf);
  }
}

function sendFile(
  res: http.ServerResponse,
  statusCode: number,
  filePath: string,
  method: string,
): void {
  const stat = fs.statSync(filePath);
  res.writeHead(statusCode, {
    "Content-Type": getMimeType(filePath),
    "Content-Length": String(stat.size),
    "Cache-Control": "no-store",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) {
      sendText(res, 500, "Internal Server Error", method);
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

export async function startStaticServer(
  outDir: string,
  port: number = 0,
): Promise<StaticServerHandle> {
  if (!fs.existsSync(outDir) || !fs.statSync(outDir).isDirectory()) {
    throw new Error(`Static server outDir does not exist or is not a directory: ${outDir}`);
  }

  const resolvedRoot = path.resolve(outDir);
  const realRoot = fs.realpathSync(resolvedRoot);

  const server = http.createServer((req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 405, "Method Not Allowed", method, { Allow: "GET, HEAD" });
      return;
    }

    const rawReqUrl = req.url ?? "/";
    const queryIdx = rawReqUrl.indexOf("?");
    const hashIdx = rawReqUrl.indexOf("#");
    let endIdx = rawReqUrl.length;
    if (queryIdx >= 0 && queryIdx < endIdx) endIdx = queryIdx;
    if (hashIdx >= 0 && hashIdx < endIdx) endIdx = hashIdx;
    const rawPathOnly = rawReqUrl.slice(0, endIdx);

    if (rawPathOnly.includes("\0")) {
      sendText(res, 400, "Bad Request", method);
      return;
    }

    if (
      rawPathOnly
        .split(/[\\/]/)
        .some((seg) => {
          const lower = seg.toLowerCase();
          return lower === ".." || lower === "%2e%2e" || lower === ".%2e" || lower === "%2e.";
        })
    ) {
      sendText(res, 403, "Forbidden", method);
      return;
    }

    let rawPathname: string;
    try {
      rawPathname = new URL(rawReqUrl, "http://127.0.0.1").pathname;
    } catch {
      sendText(res, 400, "Bad Request", method);
      return;
    }

    if (rawPathname.split(/[\\/]/).some((seg) => seg === "..")) {
      sendText(res, 403, "Forbidden", method);
      return;
    }

    let decodedPathname: string;
    try {
      decodedPathname = decodeURIComponent(rawPathOnly);
    } catch {
      sendText(res, 400, "Bad Request", method);
      return;
    }

    if (decodedPathname.includes("\0")) {
      sendText(res, 400, "Bad Request", method);
      return;
    }

    if (decodedPathname.split(/[\\/]/).some((seg) => seg === "..")) {
      sendText(res, 403, "Forbidden", method);
      return;
    }

    const trimmed = decodedPathname.replace(/^\/+|\/+$/g, "");
    const candidateBase = trimmed === "" ? path.join(resolvedRoot, "index.html") : path.join(resolvedRoot, trimmed);

    if (!isInsideRoot(resolvedRoot, candidateBase)) {
      sendText(res, 403, "Forbidden", method);
      return;
    }

    const candidates: string[] = [];
    if (trimmed === "") {
      candidates.push(path.join(resolvedRoot, "index.html"));
    } else {
      candidates.push(path.join(resolvedRoot, trimmed));
      if (!path.extname(trimmed)) {
        candidates.push(path.join(resolvedRoot, `${trimmed}.html`));
        candidates.push(path.join(resolvedRoot, trimmed, "index.html"));
      }
    }

    let resolvedFile: string | null = null;
    for (const candidate of candidates) {
      if (!isInsideRoot(resolvedRoot, candidate)) {
        sendText(res, 403, "Forbidden", method);
        return;
      }
      if (isFile(candidate)) {
        const realCandidate = fs.realpathSync(candidate);
        if (!isInsideRoot(realRoot, realCandidate)) {
          sendText(res, 403, "Forbidden", method);
          return;
        }
        resolvedFile = realCandidate;
        break;
      }
    }

    if (resolvedFile) {
      sendFile(res, 200, resolvedFile, method);
      return;
    }

    if (!path.extname(trimmed)) {
      const notFoundHtml = path.join(resolvedRoot, "404.html");
      if (isFile(notFoundHtml)) {
        const realNotFound = fs.realpathSync(notFoundHtml);
        if (isInsideRoot(realRoot, realNotFound)) {
          sendFile(res, 404, realNotFound, method);
          return;
        }
      }
    }

    sendText(res, 404, "Not Found", method);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve static server listening port");
  }

  let closed = false;
  return {
    url: `http://localhost:${address.port}`,
    close: async () => {
      if (closed) return;
      closed = true;
      const serverWithCloseAll = server as http.Server & {
        closeAllConnections?: () => void;
      };
      serverWithCloseAll.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    },
  };
}
