import { describe, expect, it } from 'vitest'
import type { MonitorProcessSample } from '@shared/contract'
import {
  buildSparklineGeometry,
  cpuVsAverage,
  toneOnClass,
  computeMemoryBreakdown,
  filterAndSortProcesses,
  formatCommandArgs,
  formatHistoryWindow,
  loadTone,
  resolveMemPct,
  usageTone
} from './monitorHelpers'

describe('usageTone', () => {
  it('maps thresholds to primary, warning, and error', () => {
    expect(usageTone(0)).toBe('primary')
    expect(usageTone(74.9)).toBe('primary')
    expect(usageTone(75)).toBe('warning')
    expect(usageTone(89.9)).toBe('warning')
    expect(usageTone(90)).toBe('error')
  })
})

describe('loadTone', () => {
  it('compares 1m load average against core count', () => {
    expect(loadTone(1.5, 4)).toBe('primary')
    expect(loadTone(4, 4)).toBe('warning')
    expect(loadTone(6, 4)).toBe('error')
    expect(loadTone(1.5, 0)).toBe('error')
  })
})

describe('buildSparklineGeometry', () => {
  it('returns empty geometry for fewer than 2 points', () => {
    expect(buildSparklineGeometry([], 100, 40)).toEqual({ linePoints: '', areaPoints: '', coords: [] })
    expect(buildSparklineGeometry([50], 100, 40)).toEqual({ linePoints: '', areaPoints: '', coords: [] })
  })

  it('builds clamped line and area points across the viewport', () => {
    const geom = buildSparklineGeometry([-10, 50, 120], 100, 40)
    expect(geom.coords).toEqual([
      { x: 0, y: 40, value: 0, index: 0 },
      { x: 50, y: 20, value: 50, index: 1 },
      { x: 100, y: 0, value: 100, index: 2 }
    ])
    expect(geom.linePoints).toBe('0,40 50,20 100,0')
    expect(geom.areaPoints).toBe('0,40 0,40 50,20 100,0 100,40')
  })
})

describe('computeMemoryBreakdown', () => {
  it('handles zero totalBytes safely', () => {
    expect(
      computeMemoryBreakdown({
        totalBytes: 0,
        usedBytes: 0,
        availableBytes: 0,
        buffersBytes: 0,
        cachedBytes: 0
      })
    ).toEqual({
      activeBytes: 0,
      buffersBytes: 0,
      cachedBytes: 0,
      availableBytes: 0,
      activePct: 0,
      buffersPct: 0,
      cachedPct: 0,
      availablePct: 0
    })
  })

  it('computes non-overlapping percentages summing to ~100%', () => {
    const res = computeMemoryBreakdown({
      totalBytes: 1000,
      usedBytes: 500,
      availableBytes: 500,
      buffersBytes: 100,
      cachedBytes: 200
    })
    expect(res.activePct).toBe(50)
    expect(res.buffersPct).toBe(10)
    expect(res.cachedPct).toBe(20)
    expect(res.availablePct).toBe(20)
  })
})

describe('filterAndSortProcesses', () => {
  const sample: MonitorProcessSample[] = [
    { pid: 101, name: 'nginx', cpuPct: 2.5, rssBytes: 4096 },
    { pid: 202, name: 'node', cpuPct: null, rssBytes: 8192 },
    { pid: 303, name: 'postgres', cpuPct: 12.0, rssBytes: 2048 }
  ]

  it('filters by process name or PID substring', () => {
    expect(filterAndSortProcesses(sample, 'NGI', 'cpuPct', 'desc').map((p) => p.pid)).toEqual([101])
    expect(filterAndSortProcesses(sample, '202', 'cpuPct', 'desc').map((p) => p.pid)).toEqual([202])
  })

  it('sorts by cpuPct with null treated as lowest', () => {
    expect(filterAndSortProcesses(sample, '', 'cpuPct', 'desc').map((p) => p.pid)).toEqual([303, 101, 202])
    expect(filterAndSortProcesses(sample, '', 'cpuPct', 'asc').map((p) => p.pid)).toEqual([202, 101, 303])
  })

  it('sorts by pid and name', () => {
    expect(filterAndSortProcesses(sample, '', 'pid', 'desc').map((p) => p.pid)).toEqual([303, 202, 101])
    expect(filterAndSortProcesses(sample, '', 'name', 'asc').map((p) => p.name)).toEqual([
      'nginx',
      'node',
      'postgres'
    ])
  })

  it('filters by user and cmdline and sorts by user and memPct', () => {
    const extended: MonitorProcessSample[] = [
      { pid: 10, name: 'nginx', user: 'www-data', cmdline: 'nginx: worker', cpuPct: 2, memPct: 5, rssBytes: 1000 },
      { pid: 20, name: 'node', user: 'deploy', cmdline: 'node /srv/api.js', cpuPct: 8, memPct: null, rssBytes: 4000 },
      { pid: 30, name: 'redis', user: 'redis', cmdline: 'redis-server *:6379', cpuPct: 1, memPct: 15, rssBytes: 3000 }
    ]
    expect(filterAndSortProcesses(extended, 'www', 'cpuPct', 'desc').map((p) => p.pid)).toEqual([10])
    expect(filterAndSortProcesses(extended, '/srv/api', 'cpuPct', 'desc').map((p) => p.pid)).toEqual([20])
    expect(filterAndSortProcesses(extended, '', 'user', 'asc').map((p) => p.user)).toEqual([
      'deploy',
      'redis',
      'www-data'
    ])
    expect(filterAndSortProcesses(extended, '', 'memPct', 'desc', 10000).map((p) => p.pid)).toEqual([20, 30, 10])
  })
})

describe('formatCommandArgs', () => {
  it('strips duplicated executable or colon prefix from cmdline', () => {
    expect(formatCommandArgs('nginx', 'nginx: worker process')).toBe('worker process')
    expect(formatCommandArgs('node', '/usr/bin/node /srv/api/server.js --port 3000')).toBe('/srv/api/server.js --port 3000')
    expect(formatCommandArgs('cron', 'cron')).toBe('')
    expect(formatCommandArgs('bash', '-bash -l')).toBe('-l')
    expect(formatCommandArgs('worker', 'python3 worker.py')).toBe('python3 worker.py')
  })
})

describe('resolveMemPct', () => {
  it('prefers explicit memPct and falls back to rssBytes / totalMemBytes', () => {
    expect(resolveMemPct({ pid: 1, name: 'a', cpuPct: 0, memPct: 12.5, rssBytes: 100 }, 1000)).toBe(12.5)
    expect(resolveMemPct({ pid: 2, name: 'b', cpuPct: 0, rssBytes: 250 }, 1000)).toBe(25)
    expect(resolveMemPct({ pid: 3, name: 'c', cpuPct: 0, rssBytes: 250 }, 0)).toBeNull()
  })
})

describe('cpuVsAverage', () => {
  it('returns null with fewer than 2 samples', () => {
    expect(cpuVsAverage([])).toBeNull()
    expect(cpuVsAverage([{ timestamp: 0, cpuPct: 50 }])).toBeNull()
  })
  it('compares the latest sample to the earlier average and skips null gaps', () => {
    const h = [
      { timestamp: 0, cpuPct: 20 },
      { timestamp: 2000, cpuPct: null },
      { timestamp: 4000, cpuPct: 40 },
      { timestamp: 6000, cpuPct: 60 }
    ]
    expect(cpuVsAverage(h)).toEqual({ deltaPts: 30, windowMs: 6000 })
  })
  it('returns null when the latest sample is null', () => {
    expect(
      cpuVsAverage([
        { timestamp: 0, cpuPct: 10 },
        { timestamp: 2000, cpuPct: 20 },
        { timestamp: 4000, cpuPct: null }
      ])
    ).toBeNull()
  })
})

describe('formatHistoryWindow', () => {
  it('uses seconds under a minute, minutes after', () => {
    expect(formatHistoryWindow(45_000)).toBe('45s')
    expect(formatHistoryWindow(178_000)).toBe('3m')
  })
})

describe('toneOnClass', () => {
  it('uses dark text on warning and error fills, light text on primary', () => {
    expect(toneOnClass('warning')).toBe('text-neutral-950')
    expect(toneOnClass('error')).toBe('text-neutral-950')
    expect(toneOnClass('primary')).toBe('text-inverted')
  })
})
