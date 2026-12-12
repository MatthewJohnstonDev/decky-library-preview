import { createRequire } from "node:module";
import deckyPlugin from "@decky/rollup";

const require = createRequire(import.meta.url);
const config = deckyPlugin({});
// The full minified UMD distribution embeds the transmuxer worker. Decky
// loads a single JS file, so a separate worker asset would be unavailable.
config.plugins.unshift({
  name: "bundled-hls-worker",
  resolveId(source) {
    return source === "hls.js" ? require.resolve("hls.js/dist/hls.min.js") : null;
  },
});

export default config;
