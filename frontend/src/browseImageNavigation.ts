import type { ImageItem } from './types'

export function getBrowseImageNavigation(
  images: readonly ImageItem[],
  selectedImageId: number | null,
): { siblings: ImageItem[]; index: number } {
  const siblings = [...images].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
  return { siblings, index: siblings.findIndex((image) => image.id === selectedImageId) }
}
