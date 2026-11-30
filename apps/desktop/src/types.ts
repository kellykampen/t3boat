// Mirrors docs/ui-contract.md exactly.

export type Setup = "starting" | "ready" | "installBoat" | "signInBoat" | "installT3";

export type MachineState =
  | "working"
  | "idle"
  | "sleeping"
  | "asleep"
  | "waking"
  | "creating"
  | "error"
  | "missing"
  | "unknown";

export interface MachineView {
  id: string;
  name: string;
  size: string;
  state: MachineState;
  detail: string;
  countdown: Countdown | null; // set while `detail` counts down
  paired: boolean;
  signedOut: string[];
  projects: MachineProject[]; // its T3 projects as last seen (never wakes it), then those being added
  keepAwakeUntil: number | null; // when a "keep awake" runs out (unix ms); null when off or until stopped
  keepAwakeForever: boolean; // kept awake until someone stops it: no auto sleep
  tailscale: boolean; // on the user's tailnet as t3boat-<name> (joined when created, or with a browser sign-in)
  tailscaleJoin: TailscaleJoin | null; // a browser sign-in to the tailnet in progress, or how the last one failed
  tailnetUrl: string | null; // its T3 over Tailscale Serve HTTPS (https://t3boat-<name>.<tailnet>.ts.net), once published
  tailnetRoute: boolean; // t3boat's proxy reaches it over the tailnet right now (else over Boat's URL)
  tailnetHttpsOff: boolean; // HTTPS certificates are off on the tailnet: it can't be published there
  waiting: boolean; // an agent there waits on the user: a resize waits for the next sleep
}

/** `tailscale_connect`'s progress. `url`: the sign-in page; null while a tailnet admin must approve the device. */
export type TailscaleJoin =
  | { state: "starting" }
  | { state: "waitingForSignIn"; url: string | null }
  | { state: "error"; message: string };

/** How machines join the tailnet: not at all, by signing in with the browser, or with a saved auth key. */
export type TailscaleMode = "off" | "browser" | "key";

export interface MachineProject {
  id: string; // T3's project id on the machine; while t3boat adds it, the local project's id
  title: string;
  repoKey: string | null; // T3's repository key: the same repo has it on every machine
  status: string | null; // set while t3boat adds it: clone progress as T3 Code words it
}

/** A T3 Code project on this computer that can go to a machine (it has a git remote). */
export interface LocalProject {
  id: string;
  title: string;
  path: string;
  repoKey: string;
  icon: string | null; // data: URL of the project's favicon in T3 Code
}

/** A saved Boat snapshot a new machine can start from (status is always "ready"). */
export interface SavedSnapshot {
  name: string;
  createdAt: string; // ISO 8601
  sourceSandboxId: string | null; // the machine (sandbox) it was taken of, when Boat says
  status: string;
}

/** `detail` as `template` with `{left}` filled in: the time left until `endsAt` (unix ms). */
export interface Countdown {
  template: string;
  endsAt: number;
}

export interface Settings {
  startAtLogin: boolean;
  tailscale: TailscaleMode;
}

export interface Size {
  id: string;
  spec: string;
  hourly: number;
}

export type McpClient = "claudeCode" | "codex";

export interface UiState {
  setup: Setup;
  setupBusy: boolean;
  /** while a Boat sign-in waits: the code its page may ask for */
  signInCode: string | null;
  account: { identifier: string | null; plan: string | null } | null;
  machines: MachineView[];
  costs: { today: number; month: number; startsToday: number; startsLimit: number };
  settings: Settings;
  sizes: Size[];
  /** null = that CLI isn't installed */
  mcp: Record<McpClient, boolean | null>;
  /** a Tailscale auth key is saved (in the keychain; used in "key" mode); the key itself never reaches the UI */
  tailscale: { configured: boolean };
}

export interface MachineDetails {
  id: string;
  costToday: number;
  costMonth: number;
  awakeSecsToday: number;
  agents: { name: string; signedIn: boolean }[];
  t3Version: string;
  createdAt: number; // unix secs
  /** T3 Connect is on: the user's other devices reach it with their T3 account */
  connect: boolean;
}

export type SetupAction = "installBoat" | "signInBoat" | "installT3" | "recheck";

export interface Commands {
  get_state: [undefined, UiState];
  create_machine: [{ name: string; size: string; projects?: string[]; snapshot?: string }, void]; // projects: LocalProject ids to add once up; snapshot: saved snapshot name or share code to start from
  local_projects: [undefined, LocalProject[]]; // pinned first, then most recent
  list_snapshots: [undefined, SavedSnapshot[]]; // ready ones, newest first
  add_project: [{ id: string; projectId: string }, void]; // resolves once cloned
  wake_machine: [{ id: string }, void];
  sleep_machine: [{ id: string }, void];
  open_machine: [{ id: string; thread?: string }, void];
  pair_machine: [{ id: string }, void];
  delete_machine: [{ id: string; discard?: boolean }, void];
  resize_machine: [{ id: string; size: string }, void];
  keep_awake: [{ id: string; minutes: number | null }, void]; // null: until stopped; 0: stop
  sign_in_agent: [{ id: string; agent: string }, void];
  turn_on_connect: [{ id: string }, void]; // resolves once reachable, after the browser sign-in
  latest_thread: [{ id: string }, string | null]; // thread id
  get_machine_details: [{ id: string }, MachineDetails];
  add_mcp: [{ client: McpClient }, void];
  update_settings: [{ settings: Settings }, void];
  set_tailscale_key: [{ key: string }, void]; // saved to the keychain; new machines join the tailnet
  remove_tailscale_key: [undefined, void]; // machines already on the tailnet stay there
  tailscale_connect: [{ id: string }, boolean]; // browser sign-in; true once on the tailnet, false if cancelled
  tailscale_open_sign_in: [{ id: string }, void]; // opens the waiting join's sign-in page again
  tailscale_cancel: [{ id: string }, void];
  tailscale_pairing_link: [{ id: string }, void]; // copies a one-time pairing link over the tailnet URL (wakes it)
  tailscale_open_https_settings: [undefined, void]; // opens https://login.tailscale.com/admin/dns
  setup_action: [{ action: SetupAction }, void];
  quit_app: [undefined, void];
}

export type CommandName = keyof Commands;
export type CommandArgs<C extends CommandName> = Commands[C][0];
export type CommandResult<C extends CommandName> = Commands[C][1];
