import type { Translate } from '../i18n.js'
import { formatDshErrorMessage } from './friendly-error.js'
import { publicProtocolErrorCode, publicProtocolErrorMessage } from './protocol-client.js'

export function composerErrorMessage(reason: unknown, t: Translate, fallback: string): string {
  const code = publicProtocolErrorCode(reason)
  switch (code) {
    case 'SESSION_WRITER_HELD':
      return t('app.error.sessionWriterHeld')
    case 'BACKEND_BUSY':
      return t('app.error.promptBusy')
    case 'MODEL_IMAGE_INPUT_UNSUPPORTED':
      return t('app.error.modelDoesNotSupportImages')
    case 'IMAGE_DIMENSION_LIMIT':
      return t('app.error.sendImageDimensions')
    case 'IMAGE_PIXEL_LIMIT':
      return t('app.error.sendImagePixels')
    case 'IMAGE_FILE_SIZE_LIMIT':
      return t('app.error.sendImageSize')
    case 'IMAGE_TOTAL_SIZE_LIMIT':
      return t('app.error.sendImagesTotalSize')
    case 'IMAGE_COUNT_LIMIT':
      return t('app.error.sendImageCount')
    case 'IMAGE_FORMAT_UNSUPPORTED':
      return t('app.error.sendImageFormat')
    case 'IMAGE_DATA_INVALID':
      return t('app.error.sendImageData')
    case 'ATTACHMENT_REJECTED':
      return t('app.error.sendAttachmentRejected')
    default: {
      const message = publicProtocolErrorMessage(reason)
      return message === undefined ? fallback : formatDshErrorMessage(message, t, code)
    }
  }
}
