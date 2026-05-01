#!/usr/bin/env node
// Preflight: fail fast if the platform-specific Next SWC binary is missing or
// corrupted. Without this, `next dev` silently falls back to the wasm bindings
// which then crash inside Turbopack with `turbo.createProject is not supported
// by the wasm bindings` — confusing and slow to diagnose.

import { createRequire } from "node:module";
import { statSync } from "node:fs";
import process from "node:process";

const require = createRequire(import.meta.url);

const map = {
  "darwin-arm64": "@next/swc-darwin-arm64",
  "darwin-x64": "@next/swc-darwin-x64",
  "linux-x64": "@next/swc-linux-x64-gnu",
  "linux-arm64": "@next/swc-linux-arm64-gnu",
  "win32-x64": "@next/swc-win32-x64-msvc",
  "win32-arm64": "@next/swc-win32-arm64-msvc",
};
const key = `${process.platform}-${process.arch}`;
const pkg = map[key];

if (!pkg) {
  console.warn(`[check-swc] no SWC binary mapping for ${key}, skipping preflight`);
  process.exit(0);
}

let resolved;
try {
  resolved = require.resolve(pkg);
} catch {
  fail(
    `${pkg} is not installed.`,
    `Run: npm install --no-save ${pkg}@$(node -p "require('next/package.json').version")`
  );
}

const MIN_BYTES = 80 * 1024 * 1024;
try {
  const size = statSync(resolved).size;
  if (size < MIN_BYTES) {
    fail(
      `${pkg} looks truncated (${size} bytes, expected >= ${MIN_BYTES}).`,
      `Run: rm -rf node_modules/@next/swc-* && npm install --no-save ${pkg}@$(node -p "require('next/package.json').version")`
    );
  }
} catch (err) {
  fail(`could not stat ${resolved}: ${err.message}`, "Reinstall node_modules.");
}

try {
  require(pkg);
} catch (err) {
  fail(
    `${pkg} failed to load: ${err.message}`,
    `Run: rm -rf node_modules/@next/swc-* && npm install --no-save ${pkg}@$(node -p "require('next/package.json').version")`
  );
}

function fail(msg, hint) {
  console.error(`\n[check-swc] ${msg}`);
  console.error(`[check-swc] ${hint}\n`);
  process.exit(1);
}
