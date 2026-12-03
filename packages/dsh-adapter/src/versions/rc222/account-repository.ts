import type { AccountLifecycleSnapshot } from '@dsh-vscode/domain'
import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { Alpha215AccountLifecycleRepository } from '../alpha215/account-repository.js'

/** rc.2 wraps account watch snapshots and replaces the old bonus notification Remote methods. */
export class Rc222AccountLifecycleRepository extends Alpha215AccountLifecycleRepository {
  protected override readWatchState(raw: unknown): AccountLifecycleSnapshot {
    const update = recordOrUndefined(raw)
    const type = update?.type
    const snapshot = super.readWatchState(
      type === 'snapshot' || type === 'credentials-changed' ? update?.state : undefined,
    )
    return type === 'credentials-changed' ? { ...snapshot, credentialsChanged: true } : snapshot
  }

  public override getUnnotifiedBonuses(): Promise<null> {
    return Promise.resolve(null)
  }

  public override ackBonusNotified(): Promise<false> {
    return Promise.resolve(false)
  }
}
