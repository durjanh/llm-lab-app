/* App Configuration: one key with a value per label, selectors that decide which value wins, a Key Vault reference
   that holds only an address, and a running app that refreshes when a watched key (the sentinel) changes. */

export interface Entry {
  key: string;
  /** null is "no label", the default every environment shares. */
  label: string | null;
  value: string;
  /** A Key Vault reference: the value is the secret's address, not the secret. */
  reference?: boolean;
}
export interface Selector {
  keys: string; // a prefix and *, such as App:*
  label: string | null;
}

export const STORE: Entry[] = [
  { key: 'App:Model', label: null, value: 'large' },
  { key: 'App:Model', label: 'dev', value: 'small' },
  { key: 'App:TopK', label: null, value: '5' },
  { key: 'App:ModelKey', label: null, value: 'https://<vault>.vault.azure.net/secrets/ModelKey', reference: true },
  { key: 'App:Sentinel', label: null, value: '1' },
];

/** What the app loads: each selector in turn, a later one overwriting a key an earlier one loaded, with the prefix
 *  trimmed. A Key Vault reference is resolved with the app's own access to the vault; without it, load() fails as the
 *  provider does, and nothing is loaded. */
export function load(store: Entry[], selectors: Selector[], trim = 'App:', vaultAccess = true): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of selectors) {
    const prefix = s.keys.replace(/\*$/, '');
    for (const e of store) {
      if (!e.key.startsWith(prefix) || e.label !== s.label) continue;
      const name = e.key.startsWith(trim) ? e.key.slice(trim.length) : e.key;
      if (e.reference && !vaultAccess)
        throw new Error(`load() fails: Key Vault refused the reference ${e.value} (403), so nothing is loaded`);
      out[name] = e.reference ? '•••••• (read from Key Vault)' : e.value;
    }
  }
  return out;
}

/** A running app: it loaded the store once, and on each request it may check the sentinel (at most once per
 *  interval), reloading everything only when the sentinel changed. Feature flags refresh on their own interval. */
export class ConfigApp {
  values: Record<string, string>;
  flags: Record<string, boolean>;
  private checked: number;
  private flagsChecked: number;
  private sentinel: string;

  constructor(
    private readonly read: () => { store: Entry[]; flags: Record<string, boolean> },
    private readonly selectors: Selector[],
    readonly interval = 30,
    readonly flagInterval = 30,
    now = 0,
  ) {
    const { store, flags } = read();
    this.values = load(store, selectors);
    this.flags = { ...flags };
    this.sentinel = this.values.Sentinel;
    this.checked = this.flagsChecked = now;
  }

  /** One request at time `now` (seconds). Returns what happened, for the log. */
  request(now: number): string {
    const notes: string[] = [];
    if (now - this.checked >= this.interval) {
      this.checked = now;
      const fresh = load(this.read().store, this.selectors);
      if (fresh.Sentinel !== this.sentinel) {
        this.values = fresh;
        this.sentinel = fresh.Sentinel;
        notes.push('sentinel changed: reloaded every setting');
      } else notes.push('checked the sentinel: unchanged, nothing reloaded');
    }
    if (now - this.flagsChecked >= this.flagInterval) {
      this.flagsChecked = now;
      const flags = this.read().flags;
      if (JSON.stringify(flags) !== JSON.stringify(this.flags)) notes.push('feature flags reloaded');
      this.flags = { ...flags };
    }
    return notes.join('; ') || 'served from what it has (no check due yet)';
  }
}

export const APP_CONFIG_CODE = `from azure.appconfiguration.provider import SettingSelector, WatchKey, load
from azure.identity import DefaultAzureCredential

credential = DefaultAzureCredential()  # App Configuration Data Reader on the store, Secrets User on the vault
config = load(
    endpoint="https://<store>.azconfig.io",
    credential=credential,
    selects=[SettingSelector(key_filter="App:*", label_filter="\\0"),  # no label first: the defaults
             SettingSelector(key_filter="App:*", label_filter="dev")],  # the most specific last: it wins
    trim_prefixes=["App:"],
    keyvault_credential=credential,  # references are read with the app's own access to the vault
    refresh_on=[WatchKey("App:Sentinel")],
    refresh_interval=30,
    feature_flag_enabled=True,
    feature_flag_refresh_enabled=True,
)

def answer(question):
    config.refresh()  # cheap: checks the sentinel at most once every 30 seconds
    return call_model(config["Model"], question, top_k=int(config["TopK"]))`;
