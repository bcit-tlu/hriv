import { describe, expect, it } from 'vitest'
import { getBrowseImageNavigation } from '../src/browseImageNavigation'
import { makeImage } from './helpers/fixtures'

describe('getBrowseImageNavigation', () => {
  it('orders siblings by sortOrder then id without changing the source list', () => {
    const images = [
      makeImage({ id: 3, sortOrder: 2 }),
      makeImage({ id: 2, sortOrder: 1 }),
      makeImage({ id: 1, sortOrder: 1, active: false }),
    ]

    const { siblings, index } = getBrowseImageNavigation(images, 2)

    expect(siblings.map((image) => image.id)).toEqual([1, 2, 3])
    expect(index).toBe(1)
    expect(images.map((image) => image.id)).toEqual([3, 2, 1])
  })

  it('returns index -1 when the open image is missing', () => {
    expect(getBrowseImageNavigation([makeImage({ id: 1 })], 2).index).toBe(-1)
  })

  it('handles an empty scope and no open image', () => {
    expect(getBrowseImageNavigation([], null)).toEqual({ siblings: [], index: -1 })
  })
})
