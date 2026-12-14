#!/usr/bin/env node
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const argValue = (flag, fallback = '') => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)

const version = argValue('--version')
const shaArm = argValue('--sha-arm64')
const shaIntel = argValue('--sha-x86_64')
const outPath = argValue('--out')

if (!version || !shaArm || !shaIntel) {
  throw new Error('Usage: generate-homebrew-cask.mjs --version <semver> --sha-arm64 <hex> --sha-x86_64 <hex> [--out <file>]')
}

const cask = `cask "ferry" do
  arch arm: "arm64", intel: "x86_64"

  version "${version}"
  sha256 arm:   "${shaArm}",
         intel: "${shaIntel}"

  url "https://github.com/ThienNg65/ferry-release/releases/download/ferry-v#{version}/Ferry-#{version}-#{arch}.dmg",
      verified: "github.com/ThienNg65/ferry-release/"
  name "Ferry"
  desc "Lightweight SSH/SFTP client with live remote log tailing and integrated terminal"
  homepage "https://ferryssh.com"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :ventura"

  app "Ferry.app"

  zap trash: [
    "~/Library/Application Support/Ferry",
    "~/Library/Caches/js.ferry.app",
    "~/Library/Preferences/js.ferry.app.plist",
    "~/Library/Saved Application State/js.ferry.app.savedState",
  ]
end
`

if (outPath) writeFileSync(outPath, cask)
else process.stdout.write(cask)
