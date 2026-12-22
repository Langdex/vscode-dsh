import type { BundleUpdateInfo } from './optional-bundle-model.js'
import type {
  ManagedPluginEntry,
  PluginBundleChangeResult,
  PluginBundleUpdateResult,
  PluginManagerBundle,
  PluginRegistry,
} from '@dsh-vscode/domain'
import type { ReactElement } from 'react'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { SettingsDisclosure } from '../settings/SettingsDisclosure.js'
import { PluginIconTile } from './PluginIconTile.js'
import { failureKey, localized, pluginTitle, resultText, updateResultText } from './optional-bundle-model.js'

export type Notice =
  | { readonly kind: 'result'; readonly result: PluginBundleChangeResult }
  | { readonly kind: 'update'; readonly update: PluginBundleUpdateResult }
  | { readonly kind: 'message'; readonly key: string }

export function ReleaseWait({ held }: { held: NonNullable<BundleUpdateInfo['held']> }): ReactElement {
  const { t, locale } = useI18n()
  const time = new Date(held.until).toLocaleString(locale, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <span
      className="dsh-plugin-badge"
      title={t('plugins.manager.update.waitHint', { version: held.version, time })}
    >
      {t('plugins.manager.update.wait', { version: held.version, time })}
    </span>
  )
}

export interface PluginRowProps {
  readonly entryId: string | undefined
  readonly moduleName: string
  readonly meta?: ManagedPluginEntry['meta']
  readonly plugins: readonly ManagedPluginEntry[]
  readonly busyKey: string | undefined
  readonly installBusy: boolean
  readonly onRestartDsh?: (() => void) | undefined
  readonly restartDshBusy?: boolean | undefined
  readonly onSetPlugin: (plugin: ManagedPluginEntry, enabled: boolean) => void
}

export interface BundleCardProps {
  readonly onInstallOfficial?: ((bundle: PluginManagerBundle) => void) | undefined
  readonly bundle: PluginManagerBundle
  readonly experimental?: boolean
  readonly rows: PluginManagerBundle['rows']
  readonly open: boolean
  readonly notice: Notice | undefined
  readonly updateInfo?: BundleUpdateInfo | undefined
  readonly plugins: readonly ManagedPluginEntry[]
  readonly busyKey: string | undefined
  readonly installBusy: boolean
  readonly onRestartDsh?: (() => void) | undefined
  readonly restartDshBusy?: boolean | undefined
  readonly onSetPlugin: (plugin: ManagedPluginEntry, enabled: boolean) => void
  readonly onToggle: () => void
  readonly onSetBundle: (bundle: PluginManagerBundle, enabled: boolean) => void
  readonly onRemoveBundle: (bundle: PluginManagerBundle) => void
  readonly onCheckUpdate?: ((bundle: PluginManagerBundle) => void) | undefined
  readonly onUpdateBundle?:
    ((bundle: PluginManagerBundle, version: string, registry?: PluginRegistry) => void) | undefined
}

export function PluginRow(props: PluginRowProps): ReactElement {
  const { t, locale } = useI18n()
  const { entryId, moduleName, meta } = props
  const plugin =
    entryId === undefined ? undefined : props.plugins.find((candidate) => candidate.entryId === entryId)
  const title =
    plugin === undefined ? (localized(meta?.title, locale) ?? moduleName) : pluginTitle(plugin, locale)
  const description =
    plugin === undefined ? localized(meta?.description, locale) : localized(plugin.meta?.description, locale)
  const disabled =
    plugin === undefined ||
    plugin.readOnlyReason !== undefined ||
    props.busyKey !== undefined ||
    props.installBusy
  return (
    <li className="dsh-optional-bundles__plugin">
      <div className="dsh-optional-bundles__plugin-copy">
        <span className="dsh-optional-bundles__plugin-title">{title}</span>
        {description === undefined ? null : (
          <span className="dsh-optional-bundles__plugin-desc">{description}</span>
        )}
      </div>
      {plugin === undefined ? (
        <span className="dsh-optional-bundles__muted">{t('plugins.manager.plugin.notActive')}</span>
      ) : (
        <button
          className="dsh-plugin-switch dsh-plugin-switch--sm"
          type="button"
          data-checked={plugin.enabled ? 'true' : 'false'}
          aria-pressed={plugin.enabled}
          aria-label={t(plugin.enabled ? 'plugins.bundles.disableNamed' : 'plugins.bundles.enableNamed', {
            name: title,
          })}
          title={t(plugin.enabled ? 'plugins.bundles.disable' : 'plugins.bundles.enable')}
          disabled={disabled}
          onClick={() => props.onSetPlugin(plugin, !plugin.enabled)}
        >
          <span className="dsh-plugin-switch__thumb" aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

export function BundleCard(props: BundleCardProps): ReactElement {
  const { t, locale } = useI18n()
  const { bundle, rows, notice, open, updateInfo } = props
  const title = localized(bundle.title, locale) ?? bundle.name
  const description = localized(bundle.description, locale)
  const iconSrc =
    bundle.icon ??
    bundle.rows.find((row) => row.meta?.icon !== undefined)?.meta?.icon ??
    props.plugins.find(
      (candidate) =>
        candidate.meta?.icon !== undefined && bundle.rows.some((row) => row.entryId === candidate.entryId),
    )?.meta?.icon
  const blocked = bundle.readOnlyReason !== undefined || (!bundle.enabled && bundle.errorCode !== undefined)
  const actionDisabled = blocked || props.busyKey !== undefined || props.installBusy
  const bodyId = `dsh-bundle-body-${encodeURIComponent(bundle.name)}`
  const isBusy = props.busyKey === bundle.name
  const canUpdate = bundle.update === 'registry' && bundle.availability !== 'missing'
  const availableVersion = updateInfo?.status === 'available' ? updateInfo.version : undefined
  const matchesNotice =
    (notice?.kind === 'result' &&
      (notice.result.name === bundle.name || notice.result.bundle === bundle.name)) ||
    (notice?.kind === 'update' &&
      (notice.update.result.name === bundle.name || notice.update.result.bundle === bundle.name))

  return (
    <li
      className="dsh-optional-bundles__item"
      data-open={open ? 'true' : undefined}
      data-enabled={bundle.enabled ? 'true' : 'false'}
    >
      <div className="dsh-optional-bundles__head">
        <button
          className="dsh-optional-bundles__toggle"
          type="button"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={() => props.onToggle()}
        >
          <PluginIconTile src={iconSrc} />
          <span className="dsh-plugin-row__main">
            <span className="dsh-optional-bundles__title-row">
              <strong>{title}</strong>
              {props.experimental === true ? (
                <span className="dsh-plugin-badge dsh-plugin-badge--experimental">
                  {t('plugins.bundles.experimentalBadge')}
                </span>
              ) : null}
              {availableVersion === undefined ? null : (
                <span className="dsh-plugin-badge dsh-plugin-badge--update">
                  <Icon name="arrow-up" />
                  <span>{availableVersion}</span>
                </span>
              )}
              {updateInfo?.held && <ReleaseWait held={updateInfo.held} />}
              {bundle.availability === 'missing' ? (
                <span className="dsh-plugin-badge dsh-plugin-badge--warn">
                  {t('plugins.manager.missing')}
                </span>
              ) : null}
              <Icon name="chevron-right" className="dsh-plugin-disclosure-chevron" />
            </span>
            {description === undefined ? null : (
              <span className="dsh-plugin-row__summary">{description}</span>
            )}
          </span>
        </button>

        <div className="dsh-optional-bundles__actions">
          {bundle.installable === true ? (
            <button
              type="button"
              className="dsh-button dsh-button--primary dsh-button--compact"
              disabled={
                props.busyKey !== undefined || props.installBusy || props.onInstallOfficial === undefined
              }
              onClick={() => props.onInstallOfficial?.(bundle)}
            >
              {t('plugins.manager.installOfficial')}
              {bundle.targetVersion === undefined ? '' : ` ${bundle.targetVersion}`}
            </button>
          ) : null}
          {availableVersion !== undefined && props.onUpdateBundle !== undefined ? (
            <button
              type="button"
              className="dsh-button dsh-button--primary dsh-button--compact dsh-plugin-update-btn"
              disabled={props.busyKey !== undefined || props.installBusy}
              aria-label={t('plugins.manager.update.named', { name: title, version: availableVersion })}
              onClick={() => props.onUpdateBundle?.(bundle, availableVersion, updateInfo?.registry)}
            >
              <Icon name="arrow-up" />
              <span>{t('plugins.manager.update.action')}</span>
            </button>
          ) : null}
          {bundle.removable ? (
            <button
              className="dsh-plugin-row__icon-action dsh-plugin-remove-btn"
              type="button"
              aria-label={t('plugins.manager.remove.named', { name: title })}
              title={t('plugins.manager.remove')}
              disabled={props.busyKey !== undefined || props.installBusy}
              onClick={() => props.onRemoveBundle(bundle)}
            >
              <Icon name="trash" />
            </button>
          ) : null}
          <button
            className="dsh-plugin-switch"
            type="button"
            data-checked={bundle.enabled ? 'true' : 'false'}
            data-busy={isBusy ? 'true' : undefined}
            aria-pressed={bundle.enabled}
            aria-label={t(bundle.enabled ? 'plugins.bundles.disableNamed' : 'plugins.bundles.enableNamed', {
              name: title,
            })}
            title={t(bundle.enabled ? 'plugins.bundles.disable' : 'plugins.bundles.enable')}
            disabled={actionDisabled || bundle.availability === 'missing'}
            onClick={() => props.onSetBundle(bundle, !bundle.enabled)}
          >
            <span className="dsh-plugin-switch__thumb" aria-hidden="true" />
          </button>
        </div>
      </div>

      {updateInfo?.status === 'failed' ? (
        <p className="dsh-optional-bundles__warning" role="status">
          {t(`plugins.manager.update.checkFailed.${updateInfo.problem ?? 'unknown'}`)}
        </p>
      ) : null}
      {bundle.errorCode === undefined ? null : (
        <p className="dsh-optional-bundles__warning" role="status">
          {t(
            failureKey({
              name: bundle.name,
              changed: false,
              application: 'failed',
              errorCode: bundle.errorCode,
            }),
          )}
        </p>
      )}
      {bundle.readOnlyReason === undefined ? null : (
        <p className="dsh-optional-bundles__readonly">
          {t(
            bundle.readOnlyReason === 'management-required'
              ? 'plugins.bundles.readOnly.management'
              : 'plugins.bundles.readOnly.unaddressable',
          )}
        </p>
      )}
      {isBusy ? (
        <p className="dsh-optional-bundles__muted dsh-plugin-row__status" role="status">
          {t('plugins.bundles.working')}
        </p>
      ) : null}
      {matchesNotice && notice?.kind === 'result' ? (
        <div
          className={`dsh-optional-bundles__notice${notice.result.application === 'failed' ? ' dsh-optional-bundles__notice--error' : ''}`}
          role={notice.result.application === 'failed' ? 'alert' : 'status'}
        >
          <span>{resultText(t, notice.result)}</span>
          {notice.result.application === 'restart-required' && props.onRestartDsh !== undefined ? (
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              disabled={props.restartDshBusy === true || props.installBusy}
              onClick={props.onRestartDsh}
            >
              <Icon name="refresh" />
              <span>
                {props.restartDshBusy === true
                  ? t('settings.restartDsh.restartingShort')
                  : t('settings.restartDsh.action')}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
      {matchesNotice && notice?.kind === 'update' ? (
        <div
          className={`dsh-optional-bundles__notice${notice.update.result.application === 'failed' ? ' dsh-optional-bundles__notice--error' : ''}`}
          role={notice.update.result.application === 'failed' ? 'alert' : 'status'}
        >
          <span>{updateResultText(t, notice.update)}</span>
          {notice.update.result.application === 'restart-required' && props.onRestartDsh !== undefined ? (
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              disabled={props.restartDshBusy === true || props.installBusy}
              onClick={props.onRestartDsh}
            >
              <Icon name="refresh" />
              <span>
                {props.restartDshBusy === true
                  ? t('settings.restartDsh.restartingShort')
                  : t('settings.restartDsh.action')}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      <SettingsDisclosure id={bodyId} open={open}>
        <div className="dsh-optional-bundles__body">
          <div className="dsh-plugin-detail__meta">
            <span className="dsh-plugin-detail__pkg">{bundle.name}</span>
            {bundle.version === undefined ? null : (
              <>
                <span aria-hidden="true">·</span>
                <span className="dsh-optional-bundles__version">v{bundle.version}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {t(bundle.installed ? 'plugins.bundles.profileDependency' : 'plugins.bundles.dshProvided')}
            </span>
            {rows.length > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('plugins.manager.entryCount', { count: rows.length })}</span>
              </>
            ) : null}
            {updateInfo?.status === 'latest' ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="dsh-plugin-detail__latest">{t('plugins.manager.update.upToDate')}</span>
              </>
            ) : null}
          </div>

          {rows.length === 0 ? null : (
            <ul
              className="dsh-optional-bundles__plugins"
              aria-label={t('plugins.manager.bundle.plugins', { name: title })}
            >
              {rows.map((row) => (
                <PluginRow
                  key={`${row.rowId}:${row.entryId ?? row.moduleName}`}
                  entryId={row.entryId}
                  moduleName={row.moduleName}
                  meta={row.meta}
                  plugins={props.plugins}
                  busyKey={props.busyKey}
                  installBusy={props.installBusy}
                  onSetPlugin={props.onSetPlugin}
                />
              ))}
            </ul>
          )}

          {canUpdate ? (
            <div className="dsh-plugin-detail__footer">
              {availableVersion !== undefined && props.onUpdateBundle !== undefined ? (
                <button
                  type="button"
                  className="dsh-button dsh-button--primary dsh-button--compact"
                  disabled={props.busyKey !== undefined || props.installBusy}
                  onClick={() => props.onUpdateBundle?.(bundle, availableVersion, updateInfo?.registry)}
                >
                  <Icon name="arrow-up" />
                  <span>{t('plugins.manager.update.toVersion', { version: availableVersion })}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="dsh-button dsh-button--secondary dsh-button--compact"
                  disabled={
                    props.busyKey !== undefined ||
                    props.installBusy ||
                    updateInfo?.status === 'checking' ||
                    props.onCheckUpdate === undefined
                  }
                  onClick={() => props.onCheckUpdate?.(bundle)}
                >
                  <Icon name="refresh" />
                  <span>
                    {updateInfo?.status === 'checking'
                      ? t('plugins.manager.update.checking')
                      : t('plugins.manager.update.check')}
                  </span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      </SettingsDisclosure>
    </li>
  )
}
