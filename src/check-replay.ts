// Re-run every stage of a run from its saved input, and say whether it gives
// the output that was saved.
//
//   bun run check-replay [<run>]        # the newest run unless given
//
// Each stage runs in a scratch copy of data/, so nothing saved is overwritten,
// and it runs twice. A stage whose two runs differ is not repeatable, which is
// the failure this check exists for. A stage whose two runs agree but differ
// from what was saved was changed since that file was written — by the code,
// or by a table it reads — and the diff shows how.
//
// Reading the feed again needs the browser as a page to put the saved markup
// back into, and nothing from Slack; every other stage needs neither.

import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVITY, DATA, MESSAGES, MESSAGES_RAW, USERS } from "./paths.ts";

const given = process.argv[2];
const run =
  given ??
  [...new Bun.Glob("*-html-rows.json").scanSync(ACTIVITY)]
    .map((f) => f.replace(/-html-rows\.json$/, ""))
    .sort()
    .at(-1);
if (!run) throw new Error(`no runs in ${ACTIVITY}`);

/** Where the triage app's input goes. A stage run here writes into its scratch
 *  copy instead, so the file the app reads is never touched. */
const RUNS = Bun.env.TRIAGE_RUNS;
if (!RUNS) throw new Error("TRIAGE_RUNS is not set — see .env in the README");

/** One stage: the command, the file it reads, and the file it writes — where
 *  it was saved, and, when that is outside data/, where the scratch copy has
 *  it instead. */
type Stage = { name: string; command: string[]; input: string; output: string; scratch?: string };

const at = (suffix: string) => `${ACTIVITY}/${run}-${suffix}.json`;
const stages: Stage[] = [
  { name: "read the feed", command: ["src/fetch-activity.ts", "--from", at("html-rows")], input: at("html-rows"), output: at("rows") },
  { name: "resolve", command: ["src/resolve-notifications.ts", at("rows")], input: at("rows"), output: at("notifications") },
  { name: "build", command: ["src/build-action-triage-input.ts", at("notifications")], input: at("notifications"), output: `${RUNS}/${run}.json`, scratch: `runs/${run}.json` },
  { name: "join the user index", command: ["src/build-users.ts"], input: `${DATA}/avatars.json`, output: USERS },
  { name: "rebuild the messages", command: ["src/rebuild-messages.ts"], input: MESSAGES_RAW, output: MESSAGES },
];

/** Run a stage in a fresh copy of data/ and hand back what it wrote. */
async function once(stage: Stage): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), "check-replay-"));
  try {
    cpSync(DATA, join(dir, DATA), { recursive: true });
    for (const shared of ["src", "node_modules", ".env", "package.json"]) {
      symlinkSync(join(process.cwd(), shared), join(dir, shared));
    }
    // The Bun running this check, since a scratch directory pins no version.
    const env = { ...process.env, TRIAGE_RUNS: join(dir, "runs"), TRIAGE_CURRENT: join(dir, "current.json") };
    const ran = Bun.spawnSync([process.execPath, ...stage.command], { cwd: dir, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (ran.exitCode !== 0) {
      console.log(`  ${stage.name}: failed\n${ran.stderr.toString().trim().replace(/^/gm, "    ")}`);
      return null;
    }
    const written = Bun.file(join(dir, stage.scratch ?? stage.output));
    return (await written.exists()) ? await written.text() : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Where two JSON files part, as the first lines of a diff of them formatted. */
function partsOf(saved: string, now: string): string {
  const dir = mkdtempSync(join(tmpdir(), "check-replay-diff-"));
  try {
    const pretty = (text: string) => JSON.stringify(JSON.parse(text), null, 2) + "\n";
    writeFileSync(join(dir, "saved"), pretty(saved));
    writeFileSync(join(dir, "now"), pretty(now));
    const diff = Bun.spawnSync(["diff", "-U1", "saved", "now"], { cwd: dir, stdout: "pipe" }).stdout.toString();
    const lines = diff.split("\n").slice(2).filter(Boolean);
    const shown = lines.slice(0, 12).map((l) => `    ${l}`).join("\n");
    return lines.length > 12 ? `${shown}\n    … ${lines.length - 12} more lines` : shown;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`run ${run}`);
let failed = false;
for (const stage of stages) {
  if (!(await Bun.file(stage.input).exists())) {
    console.log(`  ${stage.name}: skipped — no ${stage.input}`);
    continue;
  }
  const first = await once(stage);
  const second = await once(stage);
  if (first === null || second === null) {
    failed = true;
    continue;
  }
  const saved = (await Bun.file(stage.output).exists()) ? await Bun.file(stage.output).text() : null;
  if (first !== second) {
    failed = true;
    console.log(`  ${stage.name}: NOT REPEATABLE — two runs from the same input differ\n${partsOf(first, second)}`);
  } else if (saved === null) {
    console.log(`  ${stage.name}: repeatable; nothing was saved to compare with`);
  } else if (first === saved) {
    console.log(`  ${stage.name}: same as saved`);
  } else {
    console.log(`  ${stage.name}: repeatable, but differs from what was saved\n${partsOf(saved, first)}`);
  }
}
process.exit(failed ? 1 : 0);
