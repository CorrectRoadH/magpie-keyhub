// Host entry. Importing it does nothing: Magpie calls server() to start the
// page's local service (docs/page-plugin.md).
let service;

export default {
  id: "magpie-keyhub",
  server: async (_input, options) => {
    if (!service) {
      const { DEFAULT_PORT, startService } = await import("./lib/service.mjs");
      const port = Number(options?.port);
      service ??= startService({ port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT });
      // Usually immediate. A busy port must not hold up the other plugins.
      await Promise.race([service.ready, new Promise((resolve) => setTimeout(resolve, 500))]);
    }
    return {};
  },
};
