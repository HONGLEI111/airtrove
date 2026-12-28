import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { titleCard } from '@server/modules/library'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { Deps } from '@server/modules/views/usecases/deps'
import { memoryItemCards } from '@server/test-support/item-cards'
import { metadataPreferences } from '@server/test-support/site-settings'
import type { MetadataLanguage } from '@shared/types/metadata'
import { describe, expect, it, vi } from 'vitest'
import { videoSearchPlan } from './video-release-search'

const titles: Record<string, { title: string; originalTitle: string; releaseYear: string }> = {
  'en-US': { title: 'The Zone of Interest', originalTitle: 'The Zone of Interest', releaseYear: '2023' },
  'zh-CN': { title: '利益区域', originalTitle: 'The Zone of Interest', releaseYear: '2023' },
}

function fixture(language: MetadataLanguage, known = titles, aliases: string[] | (() => Promise<string[]>) = []) {
  const summary = vi.fn(async (source: { language: string }, kind: 'movie' | 'tv', id: number) => ({
    id,
    kind,
    ...(known[source.language] as (typeof titles)['en-US']),
    posterUrl: null,
  }))
  const aliasTitles = vi.fn(async () => (typeof aliases === 'function' ? aliases() : aliases))
  const deps = {
    itemCards: memoryItemCards(
      [
        { kind: 'movie' as const, id: 467244 },
        { kind: 'tv' as const, id: 1 },
      ].map((title) => ({ ...title, ...known[language] })),
    ),
    mediaSourcesRepo: { findEnabled: async () => null },
    siteSettings: createMemorySiteSettings({ metadata_preferences: metadataPreferences({ language }) }),
    userSettings: createMemoryUserSettings(),
    metadataCloud: { baseUrl: () => 'https://tmdb.app.test', providers: async () => ['tmdb'] },
    mediaProvider: {
      summary,
      aliasTitles,
      imdbId: vi.fn(async () => 'tt7160372'),
      season: vi.fn(async () => ({ episodeCount: 8, episodes: [] })),
    },
  } as unknown as Deps
  return { deps, summary, aliasTitles }
}

describe('the search for a film or an episode', () => {
  it('searches the English title first and the instance language next, and accepts either name [spec: indexing/search/search-english-first]', async () => {
    const { deps } = fixture('zh-CN')
    const plan = await videoSearchPlan(deps, titleCard, { kind: 'movie', tmdbId: 467244 })
    expect(plan.inputs.map((input) => input.query)).toEqual(['The Zone of Interest 2023', '利益区域 2023'])
    expect(plan.target).toEqual({
      kind: 'movie',
      subject: {
        titles: ['The Zone of Interest', '利益区域'],
        year: '2023',
        imdbId: 'tt7160372',
        tmdbId: 467244,
      },
    })
    expect(plan.inputs.map((input) => input.intent)).toEqual([
      { kind: 'movie', title: 'The Zone of Interest' },
      { kind: 'movie', title: '利益区域' },
    ])
    expect(plan.summary.title).toBe('利益区域')
  })

  it('searches an English instance from its item alone', async () => {
    const { deps, summary } = fixture('en-US')
    const plan = await videoSearchPlan(deps, titleCard, { kind: 'movie', tmdbId: 467244, imdbId: 'tt7160372' })
    expect(plan.inputs.map((input) => input.query)).toEqual(['The Zone of Interest 2023'])
    expect(summary).not.toHaveBeenCalled()
  })

  it('searches an episode, then its season pack, judging the pack per episode [spec: indexing/search/search-english-first]', async () => {
    const { deps } = fixture('en-US')
    const plan = await videoSearchPlan(
      deps,
      titleCard,
      { kind: 'tv', tmdbId: 1 },
      { seasonNumber: 2, episodeNumber: 3 },
    )
    expect(plan.inputs.map((input) => input.query)).toEqual(['The Zone of Interest S02E03', 'The Zone of Interest S02'])
    expect(plan.inputs.map((input) => input.intent)).toEqual([
      { kind: 'tv', title: 'The Zone of Interest', season: 2, episode: 3 },
      { kind: 'tv', title: 'The Zone of Interest', season: 2 },
    ])
    expect(plan.target).toMatchObject({ kind: 'tv', seasonNumber: 2, episodeNumber: 3, episodeCount: 8 })
  })

  it('searches the original title after the English and instance language titles [spec: indexing/search/search-english-first]', async () => {
    const frieren = {
      'en-US': {
        title: "Frieren: Beyond Journey's End",
        originalTitle: '葬送のフリーレン',
        releaseYear: '2023',
      },
      'zh-CN': { title: '葬送的芙莉莲', originalTitle: '葬送のフリーレン', releaseYear: '2023' },
    }
    const { deps } = fixture('zh-CN', frieren)
    const plan = await videoSearchPlan(
      deps,
      titleCard,
      { kind: 'tv', tmdbId: 1 },
      { seasonNumber: 1, episodeNumber: 1 },
    )
    expect(plan.inputs.map((input) => input.query)).toEqual([
      "Frieren: Beyond Journey's End S01E01",
      '葬送的芙莉莲 S01E01',
      '葬送のフリーレン S01E01',
      "Frieren: Beyond Journey's End S01",
      '葬送的芙莉莲 S01',
      '葬送のフリーレン S01',
    ])
    expect(plan.inputs.map(({ intent, alternateName }) => ({ intent, alternateName }))).toEqual([
      {
        intent: { kind: 'tv', title: "Frieren: Beyond Journey's End", season: 1, episode: 1 },
        alternateName: undefined,
      },
      { intent: { kind: 'tv', title: '葬送的芙莉莲', season: 1, episode: 1 }, alternateName: true },
      { intent: { kind: 'tv', title: '葬送のフリーレン', season: 1, episode: 1 }, alternateName: true },
      { intent: { kind: 'tv', title: "Frieren: Beyond Journey's End", season: 1 }, alternateName: undefined },
      { intent: { kind: 'tv', title: '葬送的芙莉莲', season: 1 }, alternateName: true },
      { intent: { kind: 'tv', title: '葬送のフリーレン', season: 1 }, alternateName: true },
    ])
  })

  it('searches TMDB aliases and romaji after the known titles [spec: indexing/search/search-english-first]', async () => {
    const frieren = {
      'en-US': {
        title: "Frieren: Beyond Journey's End",
        originalTitle: '葬送のフリーレン',
        releaseYear: '2023',
      },
      'zh-CN': { title: '葬送的芙莉莲', originalTitle: '葬送のフリーレン', releaseYear: '2023' },
    }
    const { deps, aliasTitles } = fixture('zh-CN', frieren, [
      '葬送のフリーレン',
      'Sousou no Frieren',
      'Frieren',
      'Frieren',
    ])
    const plan = await videoSearchPlan(
      deps,
      titleCard,
      { kind: 'tv', tmdbId: 1 },
      { seasonNumber: 1, episodeNumber: 1 },
    )
    expect(aliasTitles).toHaveBeenCalledWith(expect.anything(), 'tv', 1)
    expect(plan.inputs.map((input) => input.query)).toEqual([
      "Frieren: Beyond Journey's End S01E01",
      '葬送的芙莉莲 S01E01',
      '葬送のフリーレン S01E01',
      'Sousou no Frieren S01E01',
      'Frieren S01E01',
      "Frieren: Beyond Journey's End S01",
      '葬送的芙莉莲 S01',
      '葬送のフリーレン S01',
      'Sousou no Frieren S01',
      'Frieren S01',
    ])
    expect(plan.target).toMatchObject({
      kind: 'tv',
      subject: {
        titles: ["Frieren: Beyond Journey's End", '葬送的芙莉莲', '葬送のフリーレン', 'Sousou no Frieren', 'Frieren'],
      },
    })
    expect(
      plan.inputs.every((input) => {
        const intent = input.intent
        return (
          Boolean(input.alternateName) ===
          (intent !== undefined && 'title' in intent && intent.title !== "Frieren: Beyond Journey's End")
        )
      }),
    ).toBe(true)
  })

  it('limits alias searches to six names and still searches the known titles [spec: indexing/search/search-english-first]', async () => {
    const aliases = Array.from({ length: 8 }, (_, index) => `Alias ${index + 1}`)
    const { deps } = fixture('en-US', titles, aliases)
    const plan = await videoSearchPlan(deps, titleCard, { kind: 'movie', tmdbId: 467244 })
    expect(plan.inputs.map((input) => input.query)).toEqual([
      'The Zone of Interest 2023',
      'Alias 1 2023',
      'Alias 2 2023',
      'Alias 3 2023',
      'Alias 4 2023',
      'Alias 5 2023',
      'Alias 6 2023',
    ])
  })

  it('keeps the known titles when the alias lookup fails [spec: indexing/search/search-english-first]', async () => {
    const { deps } = fixture('en-US', titles, async () => {
      throw new Error('TMDB is unavailable')
    })
    const plan = await videoSearchPlan(deps, titleCard, { kind: 'movie', tmdbId: 467244 })
    expect(plan.inputs.map((input) => input.query)).toEqual(['The Zone of Interest 2023'])
  })

  it('gives every search every name of the work, its own name first, and marks the searches under other names [spec: indexing/anynab/searched-by-every-name]', async () => {
    const wandering = {
      'en-US': { title: 'The Wandering Earth', originalTitle: '流浪地球', releaseYear: '2019' },
      'zh-CN': { title: '流浪地球', originalTitle: '流浪地球', releaseYear: '2019' },
    }
    const english = await videoSearchPlan(fixture('en-US', wandering).deps, titleCard, {
      kind: 'movie',
      tmdbId: 467244,
    })
    expect(english.inputs.map(({ intent, names, alternateName }) => ({ intent, names, alternateName }))).toEqual([
      {
        intent: { kind: 'movie', title: 'The Wandering Earth' },
        names: ['The Wandering Earth', '流浪地球'],
        alternateName: undefined,
      },
      { intent: { kind: 'movie', title: '流浪地球' }, names: ['The Wandering Earth', '流浪地球'], alternateName: true },
    ])
    const chinese = await videoSearchPlan(fixture('zh-CN', wandering).deps, titleCard, {
      kind: 'movie',
      tmdbId: 467244,
    })
    expect(chinese.inputs.map(({ intent, names, alternateName }) => ({ intent, names, alternateName }))).toEqual([
      {
        intent: { kind: 'movie', title: 'The Wandering Earth' },
        names: ['The Wandering Earth', '流浪地球'],
        alternateName: undefined,
      },
      { intent: { kind: 'movie', title: '流浪地球' }, names: ['The Wandering Earth', '流浪地球'], alternateName: true },
    ])
  })
})
