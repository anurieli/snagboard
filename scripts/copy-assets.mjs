// tsc does not copy CSS, and the CLI needs to be executable. Two lines of
// build, rather than a bundler we would have to keep configured.

import { copyFile, chmod } from "node:fs/promises";

await copyFile("src/react/styles.css", "dist/react/styles.css");
await chmod("dist/cli/index.js", 0o755);

console.log("assets copied");
