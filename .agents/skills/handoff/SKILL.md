---
name: handoff
description: "Prepare a conversation handoff file, or explicitly launch a Claude background continuation."
argument-hint: "Next-session focus; optionally request a Claude background continuation"
disable-model-invocation: true
---

Prepare a compact summary so a fresh agent can continue the work. Tailor it to the user's stated next-session focus. Include current objective, decisions, completed work, outstanding work, verification and blockers. Reference existing specs, plans, issues, commits and diffs instead of duplicating them. Include suggested skills available to the recipient. Redact credentials and unnecessary personal data.

## File handoff (default)

Save the summary to a unique file in the OS temporary directory, outside the workspace. Return its path. A generic handoff or context-summary request ends here.

## Claude background continuation

Use this mode only when the user explicitly requests starting a Claude background continuation. The former claude-handoff capability is now this mode.

Check that the Claude CLI supports the requested background mode. Launch in the current working directory with `claude --bg --name <descriptive-name> <summary>`, passing the summary as a single argument through structured process arguments or correct shell quoting. Prose containing quotes, backticks or shell substitutions must remain literal data. Always supply a descriptive name.

Report the launch result; the user can manage the job with `claude agents`. A successful launch does not mean its work is finished. If the CLI is unavailable or launch fails, retain the file handoff and report the limitation without retrying indefinitely.
