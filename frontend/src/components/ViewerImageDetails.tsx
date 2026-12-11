import type { CollectionRef } from '../api'
import type { ImageItem } from '../types'
import { useImageSourceInfo } from '../useImageSourceInfo'
import { ImageDetailsContent } from './ImageDetailsDrawer'
import type { MeasurementConfig } from './imageViewerUtils'

export default function ViewerImageDetails({
  image,
  programNames,
  groupNames,
  measurement,
  collectionHomesEnabled = false,
  alsoIn,
  onOpenCollection,
}: {
  image: ImageItem
  programNames: string[]
  groupNames: string[]
  measurement?: MeasurementConfig | null
  /** Epic #2091 homes flag — gates the Location/Also in rows (#2101). */
  collectionHomesEnabled?: boolean
  /** Other caller-visible collections linking the image (home excluded). */
  alsoIn?: CollectionRef[]
  /** In-app navigation for the Also in links. */
  onOpenCollection?: (id: number) => void
}) {
  const sourceInfo = useImageSourceInfo(image.id, image.version, true)
  return (
    <ImageDetailsContent
      dense
      showAll
      image={image}
      programNames={programNames}
      groupNames={groupNames}
      measurement={measurement}
      sourceInfo={sourceInfo}
      collectionHomesEnabled={collectionHomesEnabled}
      alsoIn={alsoIn}
      onOpenCollection={onOpenCollection}
    />
  )
}
