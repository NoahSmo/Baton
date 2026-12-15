import { nativeImage } from 'electron'
import type { ImageInput, MessageAttachments } from '../shared/types'

/**
 * Long side past which an image is scaled down before it goes. A screenshot of
 * a large screen costs three times as many tokens, and it is sent again with
 * every request until the conversation is summarised.
 */
const MAX_SIDE = 1568

export function shrinkImage(image: ImageInput): ImageInput {
  // Animations would lose their frames.
  if (image.mediaType === 'image/gif') return image
  const img = nativeImage.createFromBuffer(Buffer.from(image.data, 'base64'))
  const { width, height } = img.getSize()
  const side = Math.max(width, height)
  // Empty when the format could not be read: sent as it is.
  if (!side || side <= MAX_SIDE) return image
  const scale = MAX_SIDE / side
  const resized = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' })
  return image.mediaType === 'image/jpeg'
    ? { mediaType: 'image/jpeg', data: resized.toJPEG(85).toString('base64') }
    : { mediaType: 'image/png', data: resized.toPNG().toString('base64') }
}

export function shrinkAttachments(attachments: MessageAttachments | undefined): MessageAttachments | undefined {
  if (!attachments?.images?.length) return attachments
  return { ...attachments, images: attachments.images.map(shrinkImage) }
}
