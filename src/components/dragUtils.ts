import type { DragEvent } from 'react'

export function setTransparentDragImage(event: DragEvent<HTMLDivElement>) {
  const transparentImage = document.createElement('canvas')
  transparentImage.width = 1
  transparentImage.height = 1
  transparentImage.style.position = 'fixed'
  transparentImage.style.top = '-1000px'
  transparentImage.style.left = '-1000px'
  document.body.appendChild(transparentImage)
  event.dataTransfer.setDragImage(transparentImage, 0, 0)
  window.setTimeout(() => transparentImage.remove(), 0)
}
