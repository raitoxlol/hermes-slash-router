# Hermes Slash Router

A standalone Hermes Desktop plugin: TypeSafe Jev routes misspelled, shortened, and meaning-based slash commands against Desktop's live command catalog.

[Install in Hermes](hermes://plugin/install?repo=raitoxlol/hermes-slash-router&enable=1), or run `hermes plugins install raitoxlol/hermes-slash-router`.

## Requirements

- Hermes Desktop with Hermes Agent >= 0.21.2.
- `TYPESAFE_API_KEY` in the backend environment. Every non-exact lookup incurs paid TypeSafe API usage. Without a usable key no request is made to TypeSafe; the original draft stays in the composer and the prompt offers close commands to pick instead.

## Install

```bash
hermes plugins install raitoxlol/hermes-slash-router
hermes plugins enable hermes-slash-router
```

Then rescan Desktop plugins and enable **Slash Router · Jev** in **Capabilities → Plugins**. Restart the backend after configuring the key.

One package contains `desktop/plugin.js` and a small HTTP backend under `dashboard/`. Hermes installs the Desktop half automatically. The backend keeps the TypeSafe key out of the renderer; it registers no agent commands, tools, hooks, or middleware. On a remote connection, install and enable the backend package on that host too.

The hosted install flow prompts for the required secret. For a local checkout, `python3 install.py` copies the package into `$HERMES_HOME/plugins/hermes-slash-router`. It refuses to overwrite an existing installation and never manages credentials. Supply the key through your normal Hermes secret setup; never put it in `plugin.js` or plugin storage.

## Behavior

1. Exact live commands, native aliases, plugin commands, and installed skills pass through unchanged and cost nothing. Every other supported slash token goes to Jev with the current Desktop command catalog. Rows the backend cannot accept (a missing description, an odd name, more than 1,000 commands) are cleaned or dropped first, so one bad row cannot fail a lookup.
2. Jev may choose only an offered command at confidence >= 0.85. If it is uncertain or unavailable, the draft stays put and a bottom **What did you mean?** prompt appears. It names the cause (missing key, rate limit, Jev slow or down, backend not running) and offers up to three close commands, ranked offline by spelling, abbreviation, and description. One click rewrites the command in the draft (arguments are kept); you review it and press Send. Nothing runs automatically from these choices, and a pick is not saved as a reminder. A slow lookup shows "Asking Jev…" after 0.4 seconds, and pressing Enter again while a lookup is in flight joins it instead of paying twice. The free-text field remains for explanations.
3. **Remember what I meant** saves an explicit correction as advisory context. Up to eight examples from the same profile and command catalog may help with related spellings. Every later non-exact use gets a fresh Jev decision; saved reminders never automatically execute a route.

Arguments and attachments are preserved. Jev receives the token, command catalog, optional prior decision, and correction examples. Arguments and conversation history are not sent. Correction explanations are at most 500 characters and are excluded from the routing-history export.

Reminders live in Desktop plugin storage, keyed by profile and catalog fingerprint. The last 500 reminders and 200 history entries are retained. Use the command palette to **copy routing history** or **forget the last route reminder**.

The backend uses `jev-1.13.0`, a three-second timeout, and at most one request per second with no automatic retries. The Desktop side waits at most five seconds for it. The key-status indicator reports loaded, saved in the active profile but requiring restart, or missing. It never returns the key value.

## Version 0.3.0 scope

This release routes only Hermes Desktop composer submissions. Earlier CLI/gateway hooks, `/route`, portable CLI, bundled catalogs, shared Python history, and Claude/OMP adapters have been removed. Their previous implementation remains in Git history. Existing installations must update and restart their backend to unload the earlier CLI hook.

## Verification

```bash
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
hermes plugins validate .
```

Python tests need FastAPI and Pydantic from the Hermes backend environment. Tests exercise the actual Desktop handler and backend with simulated TypeSafe responses, including profile/catalog scoping, argument preservation, safe abstention, the no-key, rate-limited, and outage fallbacks, offline close-command ranking, correction privacy, and installation. They use fakes only: no TypeSafe key is needed, and no paid live call is made. A live Jev call and a fresh Desktop UI smoke test are separate checks.

The Desktop half is written against the Hermes Desktop plugin SDK (checked against Hermes Agent v0.23.3): the `composer.middleware`, `composer.bottom`, `statusBar.right`, and palette areas, `ctx.rest`, `ctx.storage`, and `host.request('commands.catalog')`. Picking a close command uses `host.composer.getDraft` and `setDraft` when the host provides them and the draft is unchanged, and otherwise asks you to type the command.

Possible future Desktop features are in [ROADMAP.md](ROADMAP.md).

MIT — see [LICENSE](LICENSE).
