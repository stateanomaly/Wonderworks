"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

class StudioRuntime {
  constructor({ root, token, logger = console }) {
    this.root = root; this.token = token; this.logger = logger; this.children = [];
  }
  start() {
    if (process.platform === "win32") return;
    // Setup/download is explicit, never an unnoticed multi-gigabyte app-start task.
    for (const script of ["start.sh", "start-text.sh"]) {
      const file = path.join(this.root, "voice", script);
      if (!fs.existsSync(file)) continue;
      const child = spawn("/bin/bash", [file], {
        cwd: path.join(this.root, "voice"),
        env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`, MSMD_VOICE_TOKEN: this.token },
        stdio: ["ignore", "pipe", "pipe"],
      });
      // Service startup diagnostics never include recorded speech or auth tokens.
      const log = (chunk) => this.logger.log(`[local ${script}] ${String(chunk).slice(0, 1400)}`);
      child.stdout.on("data", log); child.stderr.on("data", log);
      child.on("error", (error) => this.logger.warn(`Local service could not start: ${error.message}`));
      this.children.push(child);
    }
  }
  stop() {
    for (const child of this.children) if (child.exitCode === null) child.kill("SIGTERM");
    this.children = [];
  }
}
module.exports = { StudioRuntime };
