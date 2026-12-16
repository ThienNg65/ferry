import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Skip launching MAS-provisioned builds outside the App Store/TestFlight. */
export function shouldSkipLaunch(args, app, fileExists = existsSync) {
  return args.includes('--skip-launch') || fileExists(join(app, 'Contents', 'embedded.provisionprofile'))
}
