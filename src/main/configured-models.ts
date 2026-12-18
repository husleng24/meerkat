import type { Store } from '../core/ports/store'
import { availableProviders } from './keystore'
import { composeTarget, readModelOverrides, type ComposeTarget, type ProviderKeys } from './providers'

/** Read credentials and model overrides together, without caching either across runs. */
export function configuredProviders(store: Store | null) {
  const keys: ProviderKeys = {}
  for (const { id, key } of availableProviders()) keys[id] = key
  return { keys, overrides: store ? readModelOverrides(store) : {} }
}

export function configuredComposeTarget(store: Store | null): ComposeTarget | null {
  const { keys, overrides } = configuredProviders(store)
  return composeTarget(keys, overrides)
}
