# Import sites from MobaXterm (.mxtsessions) and Termius (CSV)

## Context

Sysadmins moving from MobaXterm or Termius have dozens of servers in nested folders and no way to bring them into Ferry. Ferry already imports from WinSCP, PuTTY, `~/.ssh/config` and FileZilla. This adds two file-based sources that keep folders, skip non-SSH entries with a visible summary, and never import passwords.

The FileZilla flow is the template: pick a file, the sidecar parses it, the dialog previews candidates and creates sites through `sites:create`.

**Decisions made with the user**
- MobaXterm SSH gateways become Ferry jump hosts. The dialog's existing Pro gate handles them on Free.
- The folder path becomes the site's Ferry group (`Clients/Acme`) and the site keeps its short name. Entries with no folder go to `Imported from MobaXterm` / `Imported from Termius`. WinSCP and FileZilla grouping stays as it is.

**Corrections to the issue**
- It says Node v22; the repo requires Node >= 24.15. No impact on the design.
- Termius reportedly has no CSV export of its own. The known format is its CSV *import template*, which third-party exporters also write. UI copy says "Termius (CSV)", never "export from Termius". Source: a third-party PR; Termius's own help site refused the fetch.

## File formats

Neither vendor documents its format. The MobaXterm layout comes from a community gist and the sessionator source; a real public export confirmed the type codes and host/port/user positions. That export had no key path or gateway, so those positions rest on the gist and sessionator only.

**MobaXterm**: sections `[Bookmarks]` and `[Bookmarks_N]`, folder in `SubRep=` (`\` between levels), one session per line: `Name=<marker>#icon#settings#terminal#...`. `settings` splits on `%`:

| Field | SSH (type 0) | SFTP (type 7) |
|---|---|---|
| host / port / user | 1 / 2 / 3 | 1 / 2 / 3 |
| private key path | 14 | 9 |
| remote folder | none | 6 |
| gateway hosts / ports / users / keys | 8 / 9 / 10 / 15, joined by `__PIPE__` | none |

SFTP field 14 is a plaintext proxy password. Never read it.

**Termius**: `Groups,Label,Tags,Hostname/IP,Protocol,Port,Username,Password`, sometimes followed by `SSH_KEY`.

## Changes

### 1. `src/shared/contract.ts`
- `ImportedSessionCandidate`: add `'mobaxterm' | 'termius'` to `source`, and `group?: string`.
- Add `SessionFileSource = 'mobaxterm' | 'termius'` and `SessionFileImportResult { candidates: ImportedSessionCandidate[]; skipped: Record<string, number> }`. Keys are fixed labels such as `RDP`, `malformed`, `duplicate`.
- Add one channel, `sitesImportSessionFile: 'sites:import-session-file'`, taking `(source, filePath)`.

### 2. New `src/main/sites/sessionFileImport.ts`
Exports `parseMobaXtermSessions(text, defaultUser?)`, `parseTermiusCsv(text, defaultUser?)` and `scanSessionFile(source, filePath)`.

Reuse:
- `safeDefaultUsername` from `SessionImporter.ts` (export it)
- `isValidHostToken` from `ssh/PortForwardingManager.ts` (export it; accepts bare IPv6 and underscores, rejects spaces, quotes and control characters)
- `SshError('VALIDATION', ...)` from `ssh/errors.ts`

`scanSessionFile`: reject files over 5 MB (same cap as the JSON import), decode as strict UTF-8 and fall back to `windows-1252`, then call the parser.

Rules for both parsers:
- Empty port becomes 22. A non-empty invalid port, an invalid host, or a control character in the username counts as `malformed`.
- Empty username becomes the default user.
- A repeated host:port:username within the file counts as `duplicate`. MobaXterm users often have an SSH and an SFTP entry for one server.
- Error messages and skip labels never contain file content. A shifted CSV row could put a password in the Protocol column, so unknown protocols are labelled `other`.

MobaXterm rules:
- Read only the Bookmarks sections, so choosing `MobaXterm.ini` works and its password sections are ignored. No Bookmarks section is a validation error.
- Find the name/value split with `indexOf('#')` and `lastIndexOf('=')`, not a regex, to stay linear on hostile input.
- Split first, then unescape: `__PTVIRG__` `;`, `__DBLQUO__` `"`, `__PIPE__` `|`, `__PERCENT__` `%`, `__DIEZE__` `#`.
- `<default>` and `[saved credential]` usernames become the default user.
- Key path: `_CurrentDrive_:` becomes `C:`. Drop `<none>`, control characters, and any path still starting with an unresolved `_Token_`.
- Types 0 and 7 are imported. Other type numbers only choose the skip label (Telnet, RDP, VNC, FTP, Serial, Mosh, ...).
- Gateways become `jumpHosts` only when field 8 is non-empty. Real files carry port 22 in field 9 with no gateway. An invalid hop makes the row `malformed`.

Termius rules:
- Small quoted-CSV reader (escaped quotes, newlines inside quotes). No new dependency.
- Match headers by name, case-insensitively, so column order doesn't matter. A missing `Hostname/IP` column is a validation error.
- An unclosed quote is a validation error naming the line, because it would otherwise swallow every row after it.
- A row with more cells than the header is `malformed`.
- `Groups` passes through trimmed. Empty protocol means SSH.
- `Password` and `SSH_KEY` are never read. `SSH_KEY` may hold key text rather than a path.

### 3. `src/main/ipc/sites.ipc.ts`
Register the channel beside `sitesImportFileZilla`, using `requireEnum` for the source and `requireNonEmptyString` for the path.

### 4. `src/renderer/src/stores/sites.store.ts`
Add `importSessionFile(source, filePath)` beside `importFileZilla`.

### 5. `src/renderer/src/components/sessions/ImportSessionsDialog.vue`
Before editing: read `DESIGN.md` and invoke `design-taste-frontend` (global rule for UI work).
- Two buttons beside FileZilla: `MobaXterm (.mxtsessions)…` and `Termius (CSV)…`.
- Share the "replace this source's rows, reselect, show notice" step between FileZilla and the new sources, and rename `fileZillaNotice` to `importNotice`.
- Notice text: `MobaXterm: 24 SSH/SFTP sites ready. Skipped 3 RDP, 1 VNC, 2 malformed.`
- Show the folder in each preview row.
- `group: candidate.group ?? GROUP_LABELS[candidate.source]`, plus two new labels.
- Update the description, the password alert and the empty state to name the new sources.

### 6. Copy and docs
- `SitesListPanel.vue`: rename the menu item to `Import from other apps…`; update both empty states (lines 538 and 736).
- `featureTooltips.ts`: the `sitesImportExport` text.
- `README.md` and `docs/public-release-template/README.md`: the 1-Click Migration line.
- `.claude/PROJECT_MAP.md`: the password convention (line 174) and the "Change ... session import" row (line 302).

No code comments in new code (project rule).

## Tests (written first)

- New `src/main/sites/sessionFileImport.test.ts`, with invented hosts only:
  - MobaXterm: nested `SubRep`, SSH and SFTP key positions, gateway to jump hosts (one, several, none with port 22), escapes, `<default>`, protocol skip counts, malformed rows, duplicates, non-Bookmarks sections ignored, SFTP proxy password absent from the result, a long `====` line parsed quickly.
  - Termius: column mapping in template and shuffled order, quoted commas and newlines, protocol filtering, missing host column, extra cells, unclosed quote, and a check that the serialized result contains neither the password nor the `SSH_KEY` value.
  - `scanSessionFile`: windows-1252 accents, UTF-8 BOM, the 5 MB cap.
- `sites.ipc.test.ts`: the new channel forwards its arguments and rejects an unknown source.
- New `ImportSessionsDialog.test.ts`, modelled on `ExportSshConfigDialog.test.ts`: skip summary is shown, `sites:create` receives the folder as `group`, and the fallback label applies when there is none.

## Verification

1. Create branch `feat/import-mobaxterm-termius` (`main` is protected). Commit only when asked.
2. Run the three test files above and `npm run typecheck` in parallel.
3. Run the full `npm test`, then `npm run build` and `npm run smoke:sidecar`.
4. `npm run dev`: import one sample of each type. Check the preview, skip summary, groups in the Sites list, and that a gateway site shows its jump host.

**Remaining risk:** MobaXterm isn't installed on this machine, so key-path and gateway positions can't be checked against a real file here. One real export with a private key and a gateway, with hosts redacted, would settle it before release.

## Not included

- MobaXterm credentials and proxies, Telnet/RDP/VNC sites, Termius tags, keys and semicolon-delimited CSV.
- Auto-detecting `MobaXterm.ini`, a nested folder tree in the Sites list, and marketing pages.

## Format sources

- [.mxtsessions gist](https://gist.github.com/Ruzgfpegk/ab597838e4abbe8de30d7224afd062ea) and [sessionator](https://github.com/Ruzgfpegk/sessionator): field positions, escapes
- [Public MobaXterm export](https://github.com/Subhankar2000/bash-script-to-automate-youtubedl-command-line/blob/master/MobaXterm%20Sessions.mxtsessions): confirms types 0/6/7/10 and host/port/user. Do not copy its hosts into fixtures.
- [enodix PR 247](https://github.com/ssosa-dev-net/enodix/pull/247): other type numbers (1 Telnet, 2 Rsh, 3 XDMCP, 4 RDP, 5 VNC, 6 FTP, 8 Serial, 9 File, 10 Shell, 11 Browser, 12 Cygwin, 13 Mosh, 14 S3, 15 WSL)
- [termius-cli issue 218](https://github.com/termius/termius-cli/issues/218), [termius-data-exporter](https://github.com/LXiuu/termius-data-exporter), [Submarine PR 457](https://github.com/SinaXhpm/Submarine/pull/457): Termius CSV header and the missing native export
