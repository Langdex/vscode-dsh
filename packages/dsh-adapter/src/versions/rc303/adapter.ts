import type { VersionAdapterIdentity } from '../../adapter-base.js'
import { Rc302VersionAdapter } from '../rc302/adapter.js'

/** dsh-v0.3.0-rc.3 / 181d6850adc0aee018af2e4d66def7f42f23e3be retains the rc.1 session wire. */
export class Rc303VersionAdapter extends Rc302VersionAdapter {
  protected override readonly identity: VersionAdapterIdentity = {
    id: 'dsh-0.3.0-rc.3',
    supportedVersion: '0.3.0-rc.3',
    protocolVersion: 'rc303',
    compatibilityPriority: 440,
    fallback: false,
  }
}
