import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Decky supplies both modules at runtime, so each Steam generation is a different pair of globals.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const mocks = {
      "react-dom": "export default new Proxy({}, { get: (_, key) => globalThis.reactDom[key] });",
      "@decky/ui": "export const findModule = filter => globalThis.steamModules.find(filter);",
    };
    return mocks[specifier]
      ? { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks[specifier]) }
      : next(specifier, context);
  },
});
const { mountRoot } = await import("../src/utils/mountRoot.ts");
hooks.deregister();

function client(log) {
  return { createRoot: container => ({
    render: node => log.push(["render", node, container]),
    unmount: () => log.push(["unmount", container]),
  }) };
}

test("older Steam clients keep using the legacy React root", () => {
  const log = [];
  globalThis.steamModules = [];
  globalThis.reactDom = {
    ...client(["unused"]),
    render: (node, container) => log.push(["render", node, container]),
    unmountComponentAtNode: container => log.push(["unmount", container]),
  };
  mountRoot("node", "root")();
  assert.deepEqual(log, [["render", "node", "root"], ["unmount", "root"]]);
});

test("React 19 clients find createRoot in Steam's modules", () => {
  const log = [];
  globalThis.reactDom = { createPortal() {} };
  globalThis.steamModules = [undefined, { createRoot: "not a function" }, client(log)];
  mountRoot("node", "root")();
  assert.deepEqual(log, [["render", "node", "root"], ["unmount", "root"]]);
  globalThis.steamModules = [];
  assert.throws(() => mountRoot("node", "root"), /No supported React root API/);
});
