import type { JumpHostConfig } from './contract'

export function jumpRoute(hops: Pick<JumpHostConfig, 'host' | 'port' | 'username'>[] = []): string {
  return hops.map((hop) => `${hop.username}@${hop.host}:${hop.port}`).join(',').toLowerCase()
}
