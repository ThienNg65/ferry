import { describe, expect, it } from 'vitest'
import {
  formatCopiedPaths,
  formatSftpUri,
  getContainingDirectory,
  getFileName,
  mapRemotePathToWebUrl,
  normalizePathForCopy
} from './copyPath'

describe('copyPath utilities', () => {
  it('normalizes POSIX and Windows paths cleanly', () => {
    expect(normalizePathForCopy('/var/www//html/index.html/')).toBe('/var/www/html/index.html')
    expect(normalizePathForCopy('/')).toBe('/')
    expect(normalizePathForCopy('C:/Users/dev//app/')).toBe('C:\\Users\\dev\\app')
    expect(normalizePathForCopy('C:\\')).toBe('C:\\')
    expect(normalizePathForCopy('\\\\server\\share\\folder\\')).toBe('\\\\server\\share\\folder')
  })

  it('extracts containing directories for POSIX and Windows paths', () => {
    expect(getContainingDirectory('/var/www/html/index.html')).toBe('/var/www/html')
    expect(getContainingDirectory('/index.html')).toBe('/')
    expect(getContainingDirectory('/')).toBe('/')
    expect(getContainingDirectory('C:\\Users\\dev\\notes.txt')).toBe('C:\\Users\\dev')
    expect(getContainingDirectory('C:\\notes.txt')).toBe('C:\\')
    expect(getContainingDirectory('notes.txt')).toBe('.')
  })

  it('extracts file names cleanly', () => {
    expect(getFileName('/var/www/html/index.html')).toBe('index.html')
    expect(getFileName('/var/www/html/')).toBe('html')
    expect(getFileName('C:\\Users\\dev\\notes.txt')).toBe('notes.txt')
  })

  it('formats sftp:// URIs with optional user, non-default port, IPv6, and encoding', () => {
    expect(
      formatSftpUri(
        { host: 'example.com', port: 22, username: 'deploy' },
        '/var/www/my file.txt'
      )
    ).toBe('sftp://deploy@example.com/var/www/my%20file.txt')

    expect(
      formatSftpUri(
        { host: '2001:db8::1', port: 2222, username: 'ops' },
        '/etc/nginx/nginx.conf'
      )
    ).toBe('sftp://ops@[2001:db8::1]:2222/etc/nginx/nginx.conf')
  })

  it('maps remote paths under webRootPath to webBaseUrl', () => {
    expect(
      mapRemotePathToWebUrl(
        '/var/www/html/assets/hero banner.png',
        'https://example.com/',
        '/var/www/html/'
      )
    ).toBe('https://example.com/assets/hero%20banner.png')

    expect(
      mapRemotePathToWebUrl('/var/www/html', 'https://example.com', '/var/www/html')
    ).toBe('https://example.com')

    expect(
      mapRemotePathToWebUrl('/etc/nginx/nginx.conf', 'https://example.com', '/var/www/html')
    ).toBeNull()

    expect(
      mapRemotePathToWebUrl('/var/www/html-extra/file.txt', 'https://example.com', '/var/www/html')
    ).toBeNull()

    expect(
      mapRemotePathToWebUrl('/index.html', 'https://example.com', '/')
    ).toBe('https://example.com/index.html')
  })

  it('formats multi-select entries as newline-separated output', () => {
    const entries = [
      { name: 'index.html', path: '/var/www/html/index.html' },
      { name: 'app.js', path: '/var/www/html/js/app.js' },
      { name: 'nginx.conf', path: '/etc/nginx/nginx.conf' }
    ]

    expect(formatCopiedPaths(entries, 'full')).toBe(
      '/var/www/html/index.html\n/var/www/html/js/app.js\n/etc/nginx/nginx.conf'
    )
    expect(formatCopiedPaths(entries, 'directory')).toBe(
      '/var/www/html\n/var/www/html/js\n/etc/nginx'
    )
    expect(formatCopiedPaths(entries, 'name')).toBe('index.html\napp.js\nnginx.conf')
    expect(
      formatCopiedPaths(entries, 'sftp', {
        sftp: { host: 'example.com', port: 22, username: 'deploy' }
      })
    ).toBe(
      'sftp://deploy@example.com/var/www/html/index.html\nsftp://deploy@example.com/var/www/html/js/app.js\nsftp://deploy@example.com/etc/nginx/nginx.conf'
    )
    expect(
      formatCopiedPaths(entries, 'web', {
        web: { webBaseUrl: 'https://example.com', webRootPath: '/var/www/html' }
      })
    ).toBe('https://example.com/index.html\nhttps://example.com/js/app.js')
    expect(
      formatCopiedPaths([entries[2]], 'web', {
        web: { webBaseUrl: 'https://example.com', webRootPath: '/var/www/html' }
      })
    ).toBeNull()
  })
})
