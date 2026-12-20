import type { StaticServerHandle } from "./helpers/static-server";

declare global {
  // eslint-disable-next-line no-var
  var __veilcashStaticServer: StaticServerHandle | undefined;
}

export default async function globalTeardown(): Promise<void> {
  if (globalThis.__veilcashStaticServer) {
    await globalThis.__veilcashStaticServer.close();
    globalThis.__veilcashStaticServer = undefined;
  }
}
