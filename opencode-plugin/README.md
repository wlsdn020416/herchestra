# orch-status — OpenCode status for herdr-core (`hc`)

`orch-status.js` is a dependency-free OpenCode plugin (plain JavaScript ESM) that reports OpenCode's state to herdr-core through OSC 7501, the Program Status Protocol. With it, a terminal running OpenCode reports `working`, `done`, `blocked`, `error` or `idle` to `hc ls`, `hc get` and `hc wait` instead of showing no status.

It only emits when `HC_TERMINAL_ID` is set in the environment (i.e. OpenCode was started inside an `hc` terminal). Otherwise the plugin does nothing.

## Protocol

The escape sequence is confirmed by `https://herdr.dev/core/` and `herdr-core`'s `status.rs`:

```text
ESC ] 7501 ; key=value : key=value ... ESC \
```

- `ESC` = `0x1b`, `ST` = `ESC \` (`0x1b 0x5c`); BEL (`0x07`) is also accepted by the parser, but this plugin uses `ESC \`.
- Fields are separated by `:` only. `state` is required.
- States: `idle`, `working`, `done`, `blocked`, `error`, plus `clear` (removes the root record).
- Optional keys used here: `app=opencode`, `kind=permission`, `title=<base64>`, `msg=<base64>`.
- `https://herdr.dev/api` turned out to be the Herdr landing page, not protocol documentation, so it was not a source for the byte format.

Example emitted sequence:

```text
\x1b]7501;state=working:app=opencode\x1b\
\x1b]7501;state=blocked:kind=permission:app=opencode:title=UnVuIGJhc2g=\x1b\
```

## What it does

The plugin exposes the OpenCode V1 plugin hooks (`event`, `permission.ask`, `dispose`) from `@opencode-ai/plugin` and maps events to the root OSC 7501 record:

| OpenCode event | Reported status |
| --- | --- |
| plugin load | `idle` (`app=opencode`) |
| `session.status` with `busy` | `working` |
| `session.status` with `retry` | `working` (retry message in `msg`) |
| `session.status` with `idle`, or `session.idle`, after work was seen | `done` |
| `session.idle` before any work | `idle` |
| `permission.asked`, `permission.updated`, `permission.ask` hook | `blocked`, `kind=permission`, title in `title` |
| `permission.replied` | `working` (permission removed) |
| `session.error`, or `message.updated` with an assistant error | `error`, message in `msg` |
| aborted turn (`MessageAbortedError`) | `done`/`idle` (not an error) |
| `server.instance.disposed`, `dispose` hook | `clear` |

Notes:

- Duplicate consecutive states are skipped.
- State is aggregated across sessions: any pending permission wins (`blocked`), then any `working` session, then `error`, then `done`, otherwise `idle`.
- Output uses `process.stdout` when it is a TTY; otherwise it falls back to `/dev/tty` (Unix) or `\\.\CONOUT$` (Windows).
- The plugin makes no network calls and has no dependencies beyond Node built-ins (`node:fs`).

## Install (not done by this task)

Nothing was installed into the user's OpenCode config. To install manually, copy `orch-status.js` as a single plugin file and restart OpenCode:

- Current docs layout: `~/.config/opencode/plugins/orch-status.js` (or a project's `.opencode/plugins/orch-status.js`).
- Older V1 layout referenced by the installed types: `~/.config/opencode/plugin/orch-status.js`.

Then verify inside an `hc` terminal running OpenCode:

```sh
hc get <terminal> --json
```

Expected status example: `{"status":{"app":"opencode","state":"working"},"reported":true}`.

## Verified

- Exact OSC 7501 wire format from `https://herdr.dev/core/` (`printf '\e]7501;state=blocked:app=my-agent\e\\'`) and `herdr-core` source/docs (fields joined by `:`, `ESC ] 7501 ; ... ESC \`, `title`/`msg` base64).
- `hc --skill` confirms the status words and that status comes only from OSC 7501 reports.
- Unit test under Node with mocked `fs.writeSync`: plugin emits the expected sequences for init, busy, idle, permission asked/replied, error, retry, dispose.
- Live end-to-end test in an isolated `hc` core (`HC_SESSION=ocstatus-verify`, scratch XDG paths), running `node` with a PTY as the terminal program and loading this plugin:
  - `session.status` busy -> `hc get` returned `reported:true`, `status:{"app":"opencode","state":"working"}`.
  - `permission.asked` -> `hc get` returned `status:{"app":"opencode","kind":"permission","state":"blocked","title":"Run bash"}` (title decoded correctly from base64).
- `hc get` on the authoring terminal before the plugin showed `reported:false`, `status:null`, as expected.

## Not verified

- The plugin was **not** loaded into a real OpenCode process or the user's config. Event names/shapes were taken from the installed `@opencode-ai/plugin` 1.19.6 type definitions, OpenCode docs, and SDK event typings, not observed from a live OpenCode session.
- Real event ordering (for example `session.status` idle vs `session.idle`, `permission.asked` vs legacy `permission.updated`, and child/subagent sessions) was not observed live.
- Whether OpenCode 1.19.6 auto-discovers `~/.config/opencode/plugins/` vs legacy `~/.config/opencode/plugin/` in this setup was not tested. Current docs say `plugins/`; the installed V1 types use `plugin`.
- The Windows `\\.\CONOUT$` fallback opened and accepted writes from a non-TTY child of the terminal here, but the report did not reach the ConPTY in that test. The working live test used `process.stdout` on a PTY (the path expected when OpenCode itself holds the terminal); the fallback path inside a real OpenCode server subprocess is unverified.
- `state=clear` and multi-session aggregation were unit-tested only, not verified against a live core.
