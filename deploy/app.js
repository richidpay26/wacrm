/**
 * Plesk / Phusion Passenger startup file for wacrm.
 *
 * Set this file as the "Application Startup File" in Plesk > Node.js.
 *
 * Next.js standalone builds do NOT read .env at runtime, so this wrapper loads
 * the .env sitting next to it first, then hands over to the Next server.
 * Variables already set in Plesk > Node.js win over anything in the file.
 */
const fs = require("fs");
const path = require("path");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return 0;

  // Read inside a try. A .env that exists but cannot be read (wrong owner or
  // mode after an edit through Plesk's file manager, most often) would
  // otherwise throw here and take the whole site down with a 503.
  let contents;
  try {
    contents = fs.readFileSync(file, "utf8");
  } catch (err) {
    console.error(
      `[startup] .env exists at ${file} but could not be read: ${err.message}\n` +
        "[startup] Continuing without it. Check the file's owner and permissions (600, owned by the subscription user).",
    );
    return 0;
  }

  let loaded = 0;
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || key in process.env) continue; // real env vars win
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
    loaded += 1;
  }
  return loaded;
}

const loadedCount = loadEnvFile(path.join(__dirname, ".env"));
console.log(`[startup] loaded ${loadedCount} variable(s) from .env`);

// The runtime secrets. NEXT_PUBLIC_* are baked in at build time and are not
// checked here: if one of those is wrong you rebuild, you do not restart.
for (const key of ["SUPABASE_SERVICE_ROLE_KEY", "ENCRYPTION_KEY", "META_APP_SECRET"]) {
  if (!process.env[key]) {
    console.error(
      `[startup] ${key} is not set. The app will start, but the features that need it will fail.`,
    );
  }
}

process.env.NODE_ENV = "production";
// Passenger supplies its own socket/port; fall back to 3000 for a manual run.
process.env.PORT = process.env.PORT || "3000";
process.env.HOSTNAME = process.env.HOSTNAME || "127.0.0.1";

require("./server.js");
