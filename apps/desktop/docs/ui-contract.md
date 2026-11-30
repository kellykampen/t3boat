# UI ↔ backend contract

The UI is one frameless popover window (label `panel`, 380×560, fixed size) opened from the tray icon. It hides when it loses focus. Backend: `src-tauri/src/tray.rs`.

## State

`invoke("get_state")` returns `UiState`; the backend also emits event `"state"` with the same payload on every change (machines poll every few seconds, so expect frequent events).

```ts
type Setup = "starting" | "ready" | "installBoat" | "signInBoat" | "installT3";

type MachineState =
  | "working"   // agent running on it (boat sailing)
  | "idle"      // up, nobody working; detail says when it sleeps
  | "sleeping"  // going to sleep right now
  | "asleep"    // stopped, free; T3 still shows it
  | "waking"    // resuming (a few seconds)
  | "creating"  // being created (~1 min); detail = current step; id is ""
  | "error"     // detail = message
  | "missing"   // deleted on Boat outside the app
  | "unknown";  // checking

interface MachineView {
  id: string;          // never changes (the Boat sandbox it was created on), "" while creating
  name: string;
  size: string;        // "small" | "default" | "large"
  state: MachineState;
  detail: string;      // human line, e.g. "Idle · sleeps in 2m"
  countdown: { template: string; endsAt: number } | null;
                       // set while detail counts down: template ("Idle · sleeps in {left}") with
                       // {left} = time until endsAt (unix ms); the UI ticks it between state events
  paired: boolean;     // false: T3 Code has not accepted it yet → show "Add to T3 Code"
  signedOut: string[]; // agents needing a sign-in on this machine, e.g. ["Claude", "Codex"].
                       // Each gets a button → sign_in_agent: the vendor's own login runs on the
                       // machine, the browser opens, the user authorizes, done.
  projects: { title: string; repoKey: string | null; status: string | null }[];
                       // its T3 projects as last seen (never wakes it), then those t3boat is adding:
                       // status = clone progress in T3's words ("Receiving objects · 42%"), null once
                       // there. repoKey = T3's repository key. Paired with none → "No projects yet · Add one"
  keepAwakeUntil: number | null; // when a "keep awake" runs out (unix ms); null when off or until stopped
  keepAwakeForever: boolean; // kept awake until stopped: no auto sleep
  tailscale: boolean;  // it is on the user's tailnet as `t3boat-<name>` (Tailscale SSH): joined when
                       // created (key mode) or with a browser sign-in. List: a "tailnet" chip.
                       // Details → other devices: the hostname + "Copy ssh" (`ssh user@t3boat-<name>`);
                       // false → Connect (`tailscale_connect`) unless settings.tailscale is "off",
                       // else "Tailscale: off" linking to Settings
  tailscaleJoin:       // a browser sign-in to the tailnet (`tailscale_connect`), else null
    | { state: "starting" }                         // waking it, installing Tailscale, starting `tailscale up`
    | { state: "waitingForSignIn"; url: string | null } // the sign-in page is open in the browser: "Waiting for
                       // sign-in" + Open link (`tailscale_open_sign_in`) + Cancel (`tailscale_cancel`);
                       // url null: a tailnet admin must approve the device instead
    | { state: "error"; message: string }           // the last join failed: message + "Try again"
    | null;            // List: a dots chip while starting/waiting
  tailnetUrl: string | null; // its T3 over Tailscale Serve HTTPS, `https://t3boat-<name>.<tailnet>.ts.net`, once
                       // published (only while `tailscale`). Details → other devices: the address on its
                       // own line under the hostname, then "Pairing link" (`tailscale_pairing_link`)
  tailnetRoute: boolean; // t3boat's proxy reaches it over the tailnet right now (it runs and answered there
                       // lately); false: over Boat's public URL. Details: a "via tailnet" chip by the address
  tailnetHttpsOff: boolean; // HTTPS certificates are off on the tailnet, so it can't be published there (it
                       // keeps working over Boat). Details: a note + "Turn on" (`tailscale_open_https_settings`)
  waiting: boolean; // an agent there waits on the user: resize applies after it next sleeps
}

interface UiState {
  setup: Setup;
  setupBusy: boolean;              // an install / sign-in started from the UI is running
  signInCode: string | null;       // while a Boat sign-in waits: the code its page may ask for
  account: { identifier: string | null; plan: string | null } | null;
  machines: MachineView[];
  costs: { today: number; month: number; startsToday: number; startsLimit: number }; // dollars; today/month
                                   // include machines deleted and sandboxes replaced by a restore in that period
  settings: { startAtLogin: boolean; tailscale: "off" | "browser" | "key" };
                                   // tailscale: how machines join the tailnet. Settings → Tailscale is a
                                   // three-way choice: Off (default) · Browser (recommended: each new machine
                                   // opens a sign-in page once created) · Auth key (advanced: the key UI).
                                   // A state file from before the choice existed, with a key saved, reads "key"
  sizes: { id: string; spec: string; hourly: number }[]; // e.g. {id:"small", spec:"2 vCPU · 4 GB", hourly:0.018}
  mcp: { claudeCode: boolean | null; codex: boolean | null };
                                   // t3boat registered as an MCP server in that CLI; null = CLI not installed
                                   // (Settings → "Coding agents" disables its button with a hint)
  tailscale: { configured: boolean }; // a Tailscale auth key is saved in the OS keychain (used only in
                                   // "key" mode); the key itself never reaches the UI. In key mode Settings
                                   // shows a password field + Save when false; "Key saved · new machines
                                   // join with it" + Replace (the field again) + Remove when true
}
```

### Machine details

Clicking a machine row or its boat opens a details view. On open, and again on every `"state"` event while it's open, the UI calls `get_machine_details({ id })`; everything else on that view comes from `MachineView` + `UiState.sizes`.

```ts
interface MachineDetails {
  id: string;
  costToday: number;          // dollars, this machine only
  costMonth: number;
  awakeSecsToday: number;
  agents: { name: string; signedIn: boolean }[];    // names match MachineView.signedOut / sign_in_agent
  t3Version: string;          // T3 server version on the machine, e.g. "0.0.21"
  createdAt: number;          // unix secs
  connect: boolean;           // T3 Connect is on: the user's phone or a browser reach it with their T3 account
}
```

## Commands (`invoke(name, args)`), all reject with a string message on failure

| command | args | notes |
|---|---|---|
| `get_state` | – | |
| `create_machine` | `{ name, size, projects?, snapshot? }` | resolves when done (~1 min); a `creating` row shows progress meanwhile; at the end T3 Code shows its own "Add backend?" dialog. In browser mode it then starts `tailscale_connect` for the new machine by itself (never part of the create: that would wait on a person); a failure there notifies and shows in `tailscaleJoin`. `projects`: `local_projects` ids, added one after another once it is up (progress in `projects`; a failure notifies). `snapshot`: a saved Boat snapshot name (lowercase letters, digits, dashes; not starting with a dash) or share code (`bsh_` + letters and digits) to start the disk from; absent or empty starts from Boat's base image. Anything else rejects before Boat is called. Its files, repos and tools stay, but T3's data (`~/.t3/userdata`: identity, auth secrets, chats) and t3boat's watchdog state are wiped, so the machine has its own identity even when the snapshot is another machine's |
| `local_projects` | – | → `{ id, title, path, repoKey, icon: string \| null }[]`: this computer's T3 Code projects that have a git remote (what T3's own "Add to another machine" accepts), pinned first then most recent, read from T3 Code's server with t3boat's own session. `icon`: favicon as a `data:` URL, null if none (UI shows a letter tile). A project counts as on a machine when one of its `projects` has the same `repoKey` |
| `list_snapshots` | – | → `{ name, createdAt, sourceSandboxId: string \| null, status }[]`: the user's saved (named) Boat snapshots a new machine can start from, from `boat snapshots --all` (every page). Ready ones only (`status` is always `"ready"`), newest first, each name once. `createdAt`: ISO 8601. `sourceSandboxId`: the sandbox it was taken of, a machine's `id` when it was one of t3boat's; null when Boat doesn't say. Names `t3boat-<machine>-<id>` are t3boat's own sleep snapshots (UI groups them as "your machines"). The UI offers these in `create_machine`'s snapshot field but still takes a typed name or share code; a rejection only shows a note there and never blocks creating a machine |
| `add_project` | `{ id, projectId }` | adds that project the way T3 Code's "Add to another machine" does: `projectClone.start` on the machine (clone over HTTPS from its remote, registered as a T3 project, progress in T3 Code too), then its `.env` files via `projects.writeFile`. Resolves once cloned; not a tracked action, the machine's `projects` show progress. A clone the git host refuses rejects with a pointer to T3 Code's Settings → Source control for that machine |
| `wake_machine` | `{ id }` | |
| `sleep_machine` | `{ id }` | rejects with "an agent is working" mid-turn; a run waiting only on the user does sleep, an approval it waits on expires if the resume is cold |
| `open_machine` | `{ id, thread? }` | brings T3 Code forward, into `thread` (an id from `latest_thread`) if given; re-sends the "add to T3 Code" dialog if not paired |
| `pair_machine` | `{ id }` | re-sends T3 Code's "add backend" dialog (secondary "Add to T3 Code again") |
| `sign_in_agent` | `{ id, agent }` | agent = a `signedOut` name ("Claude", "Codex"); resolves once signed in (user finishes in the browser, up to 10 min) |
| `turn_on_connect` | `{ id }` | turns on T3 Connect with T3's own `t3 up --connect` on the machine: T3's sign-in page opens in the browser, the user approves it, T3 restarts there; resolves once other devices can reach it (up to ~15 min). Rejects while an agent works or waits on the user there (the restart would stop it, or expire the approval it waits on). Details shows "other devices · T3 Connect" with Turn on, or "on" |
| `keep_awake` | `{ id, minutes }` | keeps the machine up that long even unused (`null`: until stopped, i.e. no auto sleep; 0 ends it; "Sleep now" ends it too); wakes it if asleep; enforced on the machine, so it holds with the laptop closed. Details has an **Auto sleep** switch (on = `!keepAwakeForever`; off → `null`, on → `0`) and, while auto sleep is on, a one-time "Stay awake for…" (15m · 30m · 1h · 2h) that runs out by itself, with Stop (`0`) while `keepAwakeUntil` is set |
| `resize_machine` | `{ id, size }` | asleep: applies on next wake; idle: sleeps and wakes onto it now, keeping a "keep awake"; working (an agent or a build), or an agent there waits on the user: applies after it next sleeps, never mid-turn |
| `delete_machine` | `{ id, discard? }` | permanent; UI must confirm first. Rejects while an agent or build works on it, or while its state can't be told yet (e.g. mid-wake); then offer "Delete anyway" = `discard: true`. An agent there waiting on the user doesn't stop it. T3 Code cannot be told to forget a backend, so deleting a paired machine brings T3 Code to the front with a notification naming the entry to remove under Settings → Environments. Its local port is never given to another machine, so that entry can't reach one. Resolves once the machine is gone here; its sandbox and snapshot are deleted on Boat in the background until Boat confirms (retried, also across launches) |
| `latest_thread` | `{ id }` | → thread id or null: the machine's most recent non-subagent thread; never wakes it. The details footer reads “Open last thread in T3 Code” (“Open T3 Code” if none) and calls `open_machine` with that id |
| `get_machine_details` | `{ id }` | → `MachineDetails`; should work while asleep (from cache / Boat API, without waking it). Rejection = toast, last data stays |
| `add_mcp` | `{ client }` | `"claudeCode" \| "codex"`: registers t3boat as an MCP server in that CLI's config so its agents can control t3boat; resolves when done, then `UiState.mcp[client]` is `true` |
| `update_settings` | `{ settings }` | full settings object |
| `set_tailscale_key` | `{ key }` | saves a Tailscale auth key to the OS keychain (never a file, the state JSON, logs or messages) and sets `settings.tailscale` to "key"; rejects a value not shaped like `tskey-…`. Machines created from then on (in key mode) install Tailscale and join the tailnet as `t3boat-<name>` with Tailscale SSH; a failure there fails the create. Wakes and upgrades never use the key |
| `tailscale_connect` | `{ id }` | → `boolean`. Joins the machine to the tailnet by signing in with the browser, on any machine (old ones too, in any mode): wakes it and keeps it awake meanwhile; on the machine installs Tailscale if missing, wipes a copied disk's foreign node (owner marker) and, unless already on a tailnet, starts `tailscale up --hostname=t3boat-<name> --ssh` (no key); opens its sign-in page here; waits up to 10 min for the node to run, then writes the owner marker and sets `tailscale`. Progress is `tailscaleJoin`. Resolves `true` once on the tailnet, `false` if cancelled; rejects when it fails (also in `tailscaleJoin`) or while a join is already running. Not a tracked action: the row stays usable |
| `tailscale_open_sign_in` | `{ id }` | opens the sign-in page of a `waitingForSignIn` join again |
| `tailscale_cancel` | `{ id }` | ends a join; its `tailscale up` on the machine stops; `tailscaleJoin` back to null |
| `tailscale_pairing_link` | `{ id }` | wakes the machine, has its T3 server mint a one-time pairing token and copies `<tailnetUrl>/pair#token=…` to the clipboard: opened on another device of the tailnet, it pairs T3 Code there with the machine directly. Rejects when the machine isn't on the tailnet or not published there (`tailnetUrl` null; the message says why, with the admin/dns link when HTTPS certificates are off) |
| `tailscale_open_https_settings` | – | opens https://login.tailscale.com/admin/dns, where HTTPS certificates are turned on |
| `remove_tailscale_key` | – | deletes it from the keychain; machines already on the tailnet stay there. Deleting a machine that joined logs it out first when it is awake (asleep: its offline node stays until removed in Tailscale's admin console) |
| `setup_action` | `{ action }` | `"installBoat" \| "signInBoat" \| "installT3" \| "recheck"` |
| `quit_app` | – | |

Machines sleep a fixed 3 minutes after their last agent turn (`provision::SLEEP_AFTER_SECS`); there is no setting. New machines default to Boat's `default` size.
