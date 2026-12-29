# CC Helper

A Chrome extension that clicks the approval prompts in Claude Code on the web (`claude.ai/code`) for you.

Developed by [Aymen Adhami](https://github.com/aymenadhami). Version 1.7.7.

> [!WARNING]
> **Use at your own risk.** While running, CC Helper approves every tool request it recognizes in the session, including shell commands, file deletions and database writes. It does not check whether a request is safe or correct, and it scrolls through the "review what Claude sent" step for you. Nobody is reviewing those actions, including ones caused by prompt injection from web pages, files or repositories.
>
> You are responsible for what gets approved, for any data loss or cost, and for checking that your use complies with the terms and policies that apply to your account or organization. The software is provided as is, without warranty of any kind, and the developer is not liable for damages arising from its use.

CC Helper is unofficial. It is not affiliated with, endorsed by or supported by Anthropic. Claude is a trademark of Anthropic.

## Before you use it

The built-in options may be enough, and are safer:

- Choose **Accept edits** or, where available, **Auto** in the mode dropdown beside the prompt box.
- Allow specific commands with `permissions.allow` in the repository's `.claude/settings.json`.

If you do use CC Helper:

- Use it only in sessions without production credentials or data you cannot restore.
- Keep work committed and backed up.
- Set a short time limit and a low click limit.
- Leave **Always allow** off. Grants made with it stay in Claude after you pause or remove the extension.

## Install

1. Download this repository and keep the folder somewhere permanent.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder.
4. Reload your Claude Code tab.

Requires Chrome 120 or later. After updating the files, reload both the extension and the Claude tab.

## Use

1. Open the Claude Code session, then click the CC Helper icon.
2. Set the time limit (default 120 minutes, maximum 480) and click limit (default 250, maximum 2,000).
3. Click **Start in this session**. Click **Pause** to stop.

| Option | Default | What it does |
| --- | --- | --- |
| Use Chrome input | Off | Sends real mouse input through Chrome's debugger. Shows a debugging banner; close DevTools for the tab first. |
| Ctrl+Enter on third attempt | On | Uses the shortcut only if the Allow once button advertises it. Chrome input mode only. |
| Scroll the conversation | On | Loads off-screen approval buttons and scrolls the review pane. |
| Keep computer awake | On | Prevents system sleep while running. The screen can still lock. |
| Use Always allow | Off | Used only if Allow once is not offered. |

It runs in one session at a time per tab, tries each request up to three times, and stops on a session change, a reached limit, or a prompt layout it does not recognize.

## Permissions and privacy

| Permission | Why |
| --- | --- |
| `debugger` | Chrome input mode. This is a broad permission; it is attached only to the tab you start. |
| `activeTab`, `storage`, `alarms` | Find the current tab, remember the running session and check it every 30 seconds. |
| `power`, `idle` | Keep the computer awake and record whether it was locked. |

The extension's own code makes no network requests and has no telemetry. **Save diagnostic log** writes a local file; review it before sharing.

## Known limitations

- Approval in hidden or background tabs is not reliable.
- It depends on Claude's page layout and can break when that changes.
- "UI clearance" means the prompt disappeared, not that Claude confirmed the approval.

Development history is in [`docs`](docs). Those notes use the extension's earlier name, "Claude Code Approval Helper", and mention tests that are not included in this repository.
