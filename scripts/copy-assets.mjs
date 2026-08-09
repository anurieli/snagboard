// tsc does not copy CSS, and the CLI needs to be executable. Two lines of
// build, rather than a bundler we would have to keep configured.

import { copyFile, chmod } from "node:fs/promises";

await copyFile("src/react/styles.css", "dist/react/styles.css");

// The skill is authored at skills/snagboard/SKILL.md, which is the copy people
// read on GitHub. It rides into the package inside dist rather than as its own
// top-level directory, because `snag init` writes it into the host project and
// nobody consuming this from npm has a reason to see it as a package file.
// Copied rather than duplicated in source, so the two can never drift.
await copyFile("skills/snagboard/SKILL.md", "dist/cli/skill.md");

await chmod("dist/cli/index.js", 0o755);

console.log("assets copied");
