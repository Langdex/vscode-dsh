import type { VersionAdapterIdentity } from '../../adapter-base.js'
import { Rc304VersionAdapter } from '../rc304/adapter.js'

/** dsh-v0.3.0-rc.5 / 42235f1263a2e7bd2e07617d27f498dcbb77a261 retains the rc.1 session wire. */
export class Rc305VersionAdapter extends Rc304VersionAdapter {
  protected override readonly identity: VersionAdapterIdentity = {
    id: 'dsh-0.3.0-rc.5',
    supportedVersion: '0.3.0-rc.5',
    protocolVersion: 'rc305',
    compatibilityPriority: 455,
    fallback: false,
  }
}
