/* Key Vault: who can read a secret, and what a rotation does to an app that caches it. */

export type VaultModel = 'access policies' | 'Azure RBAC';
export type Role = 'Contributor' | 'Key Vault Contributor' | 'Key Vault Secrets User' | 'Reader';
export const ROLES: Role[] = ['Contributor', 'Key Vault Contributor', 'Key Vault Secrets User', 'Reader'];

/** Whether someone with this role on the vault can read its secrets, and why. A vault on access policies lets
 *  anyone who can change the vault change its policies, including granting themselves access; RBAC needs a separate
 *  permission to assign roles, which these roles do not have. */
export function canRead(model: VaultModel, role: Role): { read: boolean; why: string } {
  if (model === 'access policies') {
    if (role === 'Contributor' || role === 'Key Vault Contributor')
      return {
        read: true,
        why: 'Not at first, but the role can change the vault, so it adds an access policy for itself and reads every secret.',
      };
    if (role === 'Key Vault Secrets User')
      return { read: false, why: 'This vault checks access policies only; a data role assigned in RBAC is ignored.' };
    return { read: false, why: 'Reader sees the vault, not its secrets, and cannot change its policies.' };
  }
  if (role === 'Key Vault Secrets User') return { read: true, why: 'This data role reads secrets, and nothing else.' };
  if (role === 'Reader') return { read: false, why: 'Reader sees the vault, not its secrets.' };
  return {
    read: false,
    why: 'It manages the vault, but granting itself a data role, or switching the vault back to access policies, needs permission to assign roles, which it does not have.',
  };
}

export type Strategy = 'cache for an hour' | 'refresh when rejected' | 'two keys';
export const STRATEGIES: Strategy[] = ['cache for an hour', 'refresh when rejected', 'two keys'];
export interface Minute {
  minute: number;
  /** The key the app sent, A or B. */
  sent: 'A' | 'B';
  /** The model endpoint accepted it. */
  ok: boolean;
  /** The app read the vault before this request. */
  read: boolean;
}

/** One request a minute for an hour. At `rotateAt` a new key B is made and stored as the secret's new version. With one
 *  key, the endpoint stops accepting A at once; with two keys, A stays valid until every app has moved to B. */
export function rotation(strategy: Strategy, rotateAt: number, cacheMinutes = 60, minutes = 60): Minute[] {
  const out: Minute[] = [];
  let cached: 'A' | 'B' = 'A';
  let readAt = 0;
  for (let m = 0; m < minutes; m++) {
    const current = m >= rotateAt ? 'B' : 'A';
    const accepted = (k: 'A' | 'B') => k === current || (strategy === 'two keys' && k === 'A');
    let read = false;
    if (m - readAt >= cacheMinutes) {
      cached = current;
      readAt = m;
      read = true;
    }
    let ok = accepted(cached);
    if (!ok && strategy === 'refresh when rejected') {
      cached = current; // read the newest version and send the request again
      readAt = m;
      read = true;
      ok = accepted(cached);
    }
    out.push({ minute: m, sent: cached, ok, read });
  }
  return out;
}

export const KEY_VAULT_CODE = `from azure.identity import DefaultAzureCredential
from azure.keyvault.secrets import SecretClient

# No secret to read the secret: the app's managed identity in Azure, your az login on a laptop
secrets = SecretClient("https://<vault>.vault.azure.net", DefaultAzureCredential())
cached = None

def model_key(refresh: bool = False) -> str:
    """The newest version of the key, cached, and read again when the endpoint rejects it."""
    global cached
    if refresh or cached is None:
        cached = secrets.get_secret("ModelKey").value  # no version: always the newest
    return cached

try:
    reply = call_model(model_key())
except Unauthorized:
    reply = call_model(model_key(refresh=True))  # rotated since we cached it: read once more, then retry`;
