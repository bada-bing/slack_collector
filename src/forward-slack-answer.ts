// Forward the answer to a Slack read, the moment it arrives, to the command that
// stores it — so that no session ever has to copy it.
//
// Claude Code runs this after every Slack read a session makes, as the hook in
// .claude/settings.json: it hands over the read's parameters and Slack's answer
// on stdin, exactly as Slack sent it, and shows the session whatever this
// prints in place of the answer. This works out which command stores the answer
// and with what label, and feeds the answer to it unchanged — the same command
// an answer piped in by hand goes to. So the answer is stored byte for byte, and
// never enters the session's context, which is where copying it cost the time,
// the tokens, and the fidelity.
//
// What the read was for is worked out from its parameters, which is why
// resolve-notifications asks for each read in a shape that carries it:
//
//   slack_read_thread(channel_id, message_ts)       add-messages <channel> --for <channel>:<message_ts>
//   slack_read_channel(channel_id, limit=1)         add-messages <channel> --for <channel>
//   slack_read_channel(channel_id, oldest, latest)  add-messages <channel> --for <channel>:<the ts between>
//   slack_get_reactions(channel_id, message_ts)     add-reactions <channel> <message_ts>
//
// A read of any other shape is not one the collector asked for: nothing is
// stored, and the session is told so, still without the answer.

import { z } from "zod";

/** What Claude Code hands a PostToolUse hook, as far as this reads it. An MCP
 *  result is a list of content blocks, and Slack's answer is the first. */
const Hook = z.object({
  tool_name: z.string(),
  tool_input: z.record(z.string(), z.unknown()),
  tool_response: z.array(z.object({ type: z.literal("text"), text: z.string() })).min(1),
});

/** The Slack MCP's answer: a read's messages, or a reactions read's result. */
const Answer = z.looseObject({ messages: z.string().optional(), result: z.string().optional() });

/** Show the session this line instead of Slack's answer, and stop. */
function report(line: string): never {
  const text = `Slack's answer went to the collector rather than here. ${line}`;
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: [{ type: "text", text }] },
  }));
  process.exit(0);
}

/** JSON, or undefined where the text is not JSON at all. */
const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const hook = Hook.safeParse(json(await Bun.stdin.text()));
if (!hook.success) report("It could not read what Claude Code handed it, so nothing was stored — src/forward-slack-answer.ts says what it expects.");
const { tool_name, tool_input: input, tool_response } = hook.data;

const answer = Answer.safeParse(json(tool_response[0]!.text));
const text = answer.success ? (answer.data.messages ?? answer.data.result) : undefined;
if (text === undefined) report("Slack's answer was not in a shape it knows, so nothing was stored.");

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
const channel = str(input.channel_id);
const tool = tool_name.replace(/^mcp__claude_ai_Slack__/, "");

/** A timestamp one microsecond on from another, both as Slack writes them. */
const next = (ts: string) => {
  const [s, us] = ts.split(".");
  const micro = BigInt(s!) * 1000000n + BigInt(us!.padEnd(6, "0")) + 1n;
  return `${micro / 1000000n}.${String(micro % 1000000n).padStart(6, "0")}`;
};

let command: string[] | undefined;
if (channel && tool === "slack_read_thread" && str(input.message_ts)) {
  command = ["src/add-messages.ts", channel, "--for", `${channel}:${str(input.message_ts)}`];
} else if (channel && tool === "slack_read_channel" && str(input.oldest) && str(input.latest)) {
  const ts = next(str(input.oldest)!);
  if (next(ts) === str(input.latest)) command = ["src/add-messages.ts", channel, "--for", `${channel}:${ts}`];
} else if (channel && tool === "slack_read_channel" && str(input.limit) === "1") {
  command = ["src/add-messages.ts", channel, "--for", channel];
} else if (channel && tool === "slack_get_reactions" && str(input.message_ts)) {
  command = ["src/add-reactions.ts", channel, str(input.message_ts)!];
}
if (!command) report(`${tool} with these parameters is not a read resolve-notifications asks for, so nothing was stored.`);

const stored = Bun.spawnSync([process.execPath, ...command], {
  cwd: Bun.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
  stdin: new TextEncoder().encode(text),
  stdout: "pipe",
  stderr: "pipe",
});
const said = (stored.exitCode === 0 ? stored.stdout : stored.stderr).toString().trim().split("\n")[0];
report(stored.exitCode === 0 ? `Stored: ${said}.` : `Storing it failed: ${said}`);
