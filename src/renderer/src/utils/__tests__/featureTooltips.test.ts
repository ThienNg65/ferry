import { describe, expect, it } from 'vitest'
import { FEATURE_TOOLTIPS, type FeatureTooltipEntry } from '../featureTooltips'

const FORBIDDEN_PUNCTUATION = /[\u00B7\u2022\u2014\u2013]/

describe('FEATURE_TOOLTIPS catalog', () => {
  const entries = Object.entries(FEATURE_TOOLTIPS) as [string, FeatureTooltipEntry][]

  it('contains entries with non-empty title and description', () => {
    expect(entries.length).toBeGreaterThan(20)
    for (const [key, entry] of entries) {
      expect(entry.title.trim().length, `${key}.title`).toBeGreaterThan(0)
      expect(entry.description.trim().length, `${key}.description`).toBeGreaterThan(10)
      expect(entry.description.length, `${key}.description length`).toBeLessThanOrEqual(240)
    }
  })

  it('contains no forbidden AI punctuation (middots, bullets, em/en dashes)', () => {
    for (const [key, entry] of entries) {
      expect(entry.title, `${key}.title`).not.toMatch(FORBIDDEN_PUNCTUATION)
      expect(entry.description, `${key}.description`).not.toMatch(FORBIDDEN_PUNCTUATION)
      if (entry.note) {
        expect(entry.note, `${key}.note`).not.toMatch(FORBIDDEN_PUNCTUATION)
      }
      if (entry.shortcut) {
        expect(entry.shortcut, `${key}.shortcut`).not.toMatch(FORBIDDEN_PUNCTUATION)
      }
    }
  })
})
