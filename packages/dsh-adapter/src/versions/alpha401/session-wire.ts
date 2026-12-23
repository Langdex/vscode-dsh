import type { AlphaV4SessionProfile } from '../alpha171/session-wire.js'
import { rc222SessionProfile } from '../rc222/session-wire.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'

export const alpha401SessionProfile: AlphaV4SessionProfile = {
  ...rc222SessionProfile,
  eventValidators: {
    ...rc222SessionProfile.eventValidators,
    'environment/change': (data) => {
      const value = recordOrUndefined(data)
      return (
        !!value && Object.keys(value).length === 1 && typeof value.id === 'string' && value.id.trim() !== ''
      )
    },
  },
  normalizeEvent(event) {
    // Preserve the durable position without treating a saved environment as file access.
    if (event.type === 'environment/change')
      return { type: 'system/message', seq: event.seq, time: event.time, data: {} }
    return rc222SessionProfile.normalizeEvent?.(event) ?? event
  },
}
