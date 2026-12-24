import { useEffect, useState } from 'react'
import { type Picture, pictureView } from '../../../shared/tracks'
import { player } from '../state/player'

/** Blu-ray subtitles over the video, as they are on the disc. */
export function PictureSubtitles({ pictures }: { pictures: Picture[] }) {
  const [shown, setShown] = useState<Picture | undefined>()
  useEffect(() => {
    let frame = 0
    const tick = (): void => {
      const now = player.time()
      setShown(pictures.find((p) => p.start <= now && now < p.end))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [pictures])
  if (!shown || !player.el?.videoWidth) return null
  const { view, image } = pictureView(shown, player.el.videoWidth, player.el.videoHeight)
  return (
    <svg className="pictures" viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}>
      <image href={shown.colorUrl} {...image} preserveAspectRatio="none" />
    </svg>
  )
}
