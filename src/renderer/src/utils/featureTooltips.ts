export interface FeatureTooltipEntry {
  title: string
  description: string
  shortcut?: string
  note?: string
}

export const FEATURE_TOOLTIPS = {
  // Files, Transfers, Sync, Compare, Permissions & Edits
  fileMoreActions: {
    title: 'More file actions',
    description:
      'Create a blank file, sync or compare folders, toggle hidden files, or switch permissions formatting.'
  },
  fileBookmarks: {
    title: 'Folder bookmarks',
    description:
      'Save frequent paths for quick one-click navigation. Remote bookmarks are stored per saved site.'
  },
  showLocalPane: {
    title: 'Show Local pane',
    description:
      'Open the local filesystem side-by-side with the remote server for dual-pane browsing and drag-and-drop transfers.'
  },
  fileVisibilityFilter: {
    title: 'File visibility filters',
    description:
      'Filter visible rows using basename glob patterns. Only hides items in the view and never deletes or modifies files.'
  },
  fileFilterPatternHelper: {
    title: 'Pattern helper',
    description:
      'Paste any filename to generate ready-to-use include or exclude glob patterns without writing wildcards by hand.'
  },
  fileFilterInclude: {
    title: 'Include patterns',
    description:
      'Show only files matching at least one glob pattern (one per line). Folders always stay visible so you can navigate.'
  },
  fileFilterExclude: {
    title: 'Exclude patterns',
    description:
      'Hide files matching any pattern (one per line), such as rotated logs or build artifacts.',
    note: 'Exclude rules always take precedence over include rules.'
  },
  syncDirection: {
    title: 'Sync direction',
    description:
      'Push copies newer or changed files from Local to Remote. Pull copies newer or changed files from Remote to Local.'
  },
  syncMirrorExtras: {
    title: 'Mirror top-level extras',
    description:
      'Deletes files and folders at the destination root that do not exist at the source root.',
    note: 'Extra files inside shared subfolders are kept. Always review the Preview list first.'
  },
  syncPreview: {
    title: 'Preview sync plan',
    description:
      'Scans both folders and lists every transfer, overwrite, and deletion as a read-only dry run before anything changes.'
  },
  compareFolders: {
    title: 'Compare folders',
    description:
      'Compares local and remote trees by file size and modified time so you can inspect text diffs or copy individual files without running a full sync.'
  },
  syncBrowsing: {
    title: 'Synchronized browsing',
    description:
      'Keep local and remote panes moving in lockstep when entering subfolders or stepping up. Pauses automatically if the matching folder does not exist on the other side.'
  },
  chmodMatrix: {
    title: 'POSIX permissions',
    description:
      'Controls Read, Write, and Execute access for Owner, Group, and Other. Common modes: 644 for files, 755 for folders or scripts.'
  },
  chmodOwnerGroup: {
    title: 'Owner and group',
    description:
      'Optionally reassign file ownership (chown) by username or group name. Requires sufficient privileges on the server.'
  },
  chmodRecursive: {
    title: 'Apply recursively',
    description:
      'Applies this exact permission mode to every nested file and subfolder inside the selected directory.',
    note: 'Applying 644 recursively removes execute bits from subfolders, which prevents opening them.'
  },
  openEditsSync: {
    title: 'Open file edits',
    description:
      'Ferry watches temporary copies of edited remote files and uploads changes automatically on save. Green means synced, yellow means unsaved, red means the SSH session closed.'
  },

  // Connections, Site Config, Jump Hosts, Tunnels & Settings
  siteEnvironment: {
    title: 'Environment tag',
    description:
      'Color-codes this site tab so you can tell environments apart at a glance. Production also enables extra confirmation guardrails in Sync and Companion.'
  },
  siteAuthMethod: {
    title: 'Authentication method',
    description:
      'Password authenticates with a secret, Private key uses an OpenSSH key file, and SSH agent delegates signing to your OS key agent without storing keys in Ferry.'
  },
  siteJumpHost: {
    title: 'Jump host (bastion)',
    description:
      'Chains SSH connections through one or more intermediate bastion servers in order (Hop 1, then Hop 2, then the target) to reach private networks.'
  },
  siteProxy: {
    title: 'Connection proxy',
    description:
      'Use app default inherits the global proxy in Settings, None connects directly, and Custom routes this site through its own SOCKS5 or HTTP proxy.'
  },
  siteHighlightProfile: {
    title: 'Per-site terminal highlighting',
    description:
      'Override the default terminal syntax highlighting profile whenever connecting to this site.'
  },
  siteTunnels: {
    title: 'SSH port forwarding',
    description:
      'Local (-L) forwards a port on your computer to a service reachable from the server. Remote (-R) exposes a port from your computer to the remote server.'
  },
  tunnelBindHost: {
    title: 'Bind host',
    description:
      'Network interface where the forwarded port listens. Keep 127.0.0.1 for local-only access.',
    note: 'Using 0.0.0.0 or a LAN IP exposes the forwarded port to other machines on the network.'
  },
  tunnelTargetHost: {
    title: 'Target host',
    description:
      'Destination address to forward traffic to, resolved from the remote server for Local (-L) tunnels or from your machine for Remote (-R) tunnels.'
  },
  tunnelAutoStart: {
    title: 'Auto-start tunnel',
    description:
      'Automatically starts this port-forwarding rule as soon as the SSH session connects.'
  },
  quickConnect: {
    title: 'Quick Connect',
    description:
      'Open a one-off SFTP and SSH session without saving a site first. You can still save the connection as a site before or after connecting.'
  },
  sitesImportExport: {
    title: 'Import and export sites',
    description:
      'Import existing connections from WinSCP, PuTTY, FileZilla, MobaXterm, Termius (CSV), or ~/.ssh/config, or export saved Ferry sites as an OpenSSH config block.'
  },
  importSessionsInfo: {
    title: 'Duplicate detection',
    description:
      'Matches existing sites by host, port, and username so already-saved connections are skipped. Passwords are never imported from external configs.'
  },
  exportSshConfigInfo: {
    title: 'OpenSSH config export',
    description:
      'Generates Host entries for ~/.ssh/config including ports, usernames, keys, jump hosts, and tunnels. Passwords are omitted for security.'
  },
  settingsLayout: {
    title: 'Workspace layout',
    description:
      'Workbench uses the left Activity Rail, bottom status bar, and focused tool drawer. Classic uses the top bar and 7-tab dock strip.'
  },
  settingsVault: {
    title: 'Encrypted Vault (.ferryvault)',
    description:
      'Creates a portable passphrase-encrypted backup that includes saved passwords, passphrases, and custom snippets, unlike the plain JSON data export.'
  },
  settingsAiProvider: {
    title: 'AI Companion privacy',
    description:
      'Sensitive values such as passwords, tokens, and private keys are redacted locally before any prompt is sent to your configured AI provider.'
  },
  settingsScrollback: {
    title: 'Terminal scrollback',
    description:
      'Maximum number of output lines kept in memory per terminal tab. Higher limits keep more history at the cost of extra RAM.'
  },
  settingsPredictiveEcho: {
    title: 'Predictive local echo',
    description:
      'Displays typed characters immediately (dimmed until confirmed by the server) to reduce lag on slow links. Pauses automatically for password prompts and full-screen TUI apps.'
  },
  terminalHighlighter: {
    title: 'Terminal syntax highlighting',
    description:
      'Colorizes errors, warnings, system states, IP addresses, and custom regex rules live without modifying copied plain text.'
  },
  editorToolsMenu: {
    title: 'Text transforms and macros',
    description:
      'Run built-in formatting transforms (case, sort, JSON, base64) or execute custom JavaScript macros from macros.js.'
  },
  editorAskAi: {
    title: 'Ask Ferry Companion',
    description:
      'Ask Companion to explain the open file, review configuration changes for risks before saving, or help fix syntax errors.'
  },
  editorLintOnType: {
    title: 'Live lint checks',
    description:
      'Highlights syntax and structural issues as you type for supported formats such as JSON and YAML.'
  },
  editorVimKeymap: {
    title: 'Vim keymap',
    description:
      'Enables modal Vim navigation and editing bindings inside the built-in code editor.'
  },
  editorUserMacros: {
    title: 'Allow User JS Macros',
    description:
      'Enables running custom JavaScript functions defined in your local macros.js file from the Tools menu or Quick Open.',
    note: 'Only enable if you trust every script saved in macros.js.'
  },
  editorCustomizeCode: {
    title: 'Customize in code',
    description:
      'Opens Ferry virtual config files directly in the editor to edit settings, custom CSS, snippets, or JS macros with live reload.'
  },
  editorDiagnostics: {
    title: 'Diagnostics',
    description:
      'Shows error and warning counts for the active file. Click to jump to the next diagnostic line.'
  },
  editorGoToLine: {
    title: 'Cursor position',
    description:
      'Current line, column, and selected character count. Click to jump directly to any line number.',
    shortcut: 'Ctrl+G'
  },
  editorIndentMode: {
    title: 'Indentation mode',
    description:
      'Shows whether Tab inserts spaces or tab characters. Click to toggle between Spaces and Tabs.'
  },
  editorLineEnding: {
    title: 'Line endings',
    description:
      'LF is standard on Linux and macOS servers; CRLF is standard on Windows. Click to convert line endings in the active buffer.'
  },

  // Bottom Dock Tools (Log Tail, Monitor, Tunnels)
  logMatchCase: {
    title: 'Match case',
    description:
      'Distinguishes uppercase from lowercase letters when searching or filtering log lines.',
    shortcut: 'Alt+C'
  },
  logRegex: {
    title: 'Regular expression',
    description:
      'Interprets the search query as a JavaScript regular expression (for example, ERROR|WARN or status=[45]\\d{2}).',
    shortcut: 'Alt+R'
  },
  logFilterMode: {
    title: 'Filter-only mode',
    description:
      'Hides non-matching lines instead of just highlighting matches, so you can focus on relevant log entries.',
    shortcut: 'Alt+F'
  },
  logHighlightKeywords: {
    title: 'Highlight keywords',
    description:
      'Assign persistent color highlights to specific words (such as trace IDs or error codes) across the live stream.'
  },
  logPinnedOnly: {
    title: 'Pinned lines only',
    description:
      'Shows only the log lines you pinned with the bookmark icon so you can compare key events side by side.'
  },
  monitorLoadAvg: {
    title: 'System load average',
    description:
      'Average runnable and waiting tasks over 1, 5, and 15 minutes compared against CPU core count. Values persistently above core count indicate CPU or I/O saturation.'
  },
  monitorMemory: {
    title: 'Linux memory breakdown',
    description:
      'Used is active process memory. Cache and Buffers hold disk cache that Linux automatically reclaims when apps need RAM, so Available is the true free headroom.'
  },
  monitorCorrelate: {
    title: 'Correlate Spike + Logs',
    description:
      'Sends current CPU/RAM/disk metrics together with recent errors from your open Log Tail tab to Ferry Companion for root-cause triage.'
  },
  monitorDiagnose: {
    title: 'Diagnose Spike',
    description:
      'Asks Ferry Companion to analyze current CPU, memory, swap, disk, and top processes.'
  },
  tunnelStatus: {
    title: 'Tunnel status',
    description:
      'Green means the port forward is listening and accepting connections. Gray is stopped; red indicates a bind or SSH forwarding error.'
  },
  tunnelExposedWarning: {
    title: 'Externally reachable binding',
    description:
      'This tunnel is bound to a non-loopback address and may accept traffic from other hosts on your network.',
    note: 'Switch bind host to 127.0.0.1 in Site settings if only this machine needs access.'
  },

  // Shell & Navigation
  railSites: {
    title: 'Saved sites',
    description:
      'Browse saved SSH/SFTP servers, jump hosts, and Quick Connect.',
    shortcut: 'Ctrl+B'
  },
  railFiles: {
    title: 'File browser',
    description:
      'Return focus to the dual-pane Local and Remote SFTP file browser.'
  },
  railTerminal: {
    title: 'SSH Terminal',
    description:
      'Toggle the interactive remote shell starting in your current remote folder.',
    shortcut: 'Ctrl+`'
  },
  railLogTail: {
    title: 'Live Log Tail',
    description:
      'Follow rotated remote log files in real time (tail -F) with regex filtering, keyword highlights, and line pinning.'
  },
  railMonitor: {
    title: 'Resource Monitor',
    description:
      'View live CPU, load average, memory, swap, disk, and interactive remote processes (Linux /proc and POSIX ps).'
  },
  railTunnels: {
    title: 'SSH Tunnels',
    description:
      'Start, stop, and copy addresses for Local (-L) and Remote (-R) port-forwarding rules.'
  },
  railHistory: {
    title: 'Transfer History',
    description:
      'Review completed, failed, and cancelled file transfers and remote operations.'
  },
  railSettings: {
    title: 'Settings',
    description:
      'Configure appearance, layout, terminal theme, bandwidth cap, default proxy, trusted hosts, and backups.'
  },
  dockTransfers: {
    title: 'Transfers',
    description:
      'Track active, queued, paused, and failed uploads or downloads with per-file progress and speed.'
  },
  dockActivity: {
    title: 'Activity',
    description:
      'Monitor or cancel background operations such as folder sync, archive extraction, and recursive copy or delete.'
  },
  dockEdits: {
    title: 'Open Edits',
    description:
      'Manage remote files open in the built-in or external editor and check whether changes have synced back.'
  },
  statusQuickLayout: {
    title: 'Quick layout switcher',
    description:
      'Switch between Workbench and Classic presets or adjust the Activity Rail, Sites sidebar, dual-pane view, and tool dock placement.'
  },
  layoutSitesSidebarMode: {
    title: 'Sites sidebar mode',
    description:
      'Page uses the full window when disconnected. Auto shows a collapsible sidebar. Pinned keeps the sidebar visible while connected.'
  },
  layoutToolPlacement: {
    title: 'Tool dock placement',
    description:
      'Choose whether Terminal, Log Tail, Monitor, and Tunnels dock at the Bottom, on the Right, or open in Full View.'
  },
  commandPalette: {
    title: 'Command palette',
    description:
      'Quickly jump to saved sites, toggle panels, switch themes, or run commands from the keyboard.',
    shortcut: 'Ctrl+K'
  }
} as const satisfies Record<string, FeatureTooltipEntry>

export type FeatureTooltipId = keyof typeof FEATURE_TOOLTIPS
