import {
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type ReactElement,
  type SetStateAction,
} from 'react'
import type {
  CustomProviderCreateResult,
  CustomProviderDraft,
  ModelDescriptor,
  ModelProvider,
  SettingsPathOperation,
} from '@dsh-vscode/domain'
import type { Translate } from '../../i18n.js'
import { formatDshError } from '../../app/friendly-error.js'
import { Icon } from '../../ui/Icon.js'
import { ModalWrapper } from '../../components/common/PopoverCard.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { formatWallet, isPositiveWallet } from '../account/wallet-display.js'
import { CustomProviderCard, type CustomProviderTemplate } from './CustomProviderCard.js'
import { ProviderAddCard, type ProviderAddMode } from './ProviderAddCard.js'
import { AuxiliaryModelSettings } from './AuxiliaryModelSettings.js'
import { ProviderSettingsEditor } from './ProviderSettingsEditor.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'
import { isDeepSeekAccountProvider, modelReasoningLevels } from './provider-helpers.js'
import type { ProviderSettingsFlows } from './provider-settings-flows.js'
import type { SettingsDrawerProps } from './settings-drawer-props.js'
import type { DshSettingsState } from './general-controls.js'

interface ModelsSettingsTabProps {
  readonly mutateAuxiliarySettings: (
    namespace: string,
    operations: readonly SettingsPathOperation[],
  ) => Promise<void>
  readonly auxiliaryRefreshPending: boolean
  readonly auxiliaryStale: boolean
  readonly retryDshSettings: () => void
  readonly props: SettingsDrawerProps
  readonly t: Translate
  readonly orderedProviderRows: readonly ModelProvider[]
  readonly modelsByProvider: ReadonlyMap<string, readonly ModelDescriptor[]>
  readonly busyField: string | undefined
  readonly setBusyField: Dispatch<SetStateAction<string | undefined>>
  readonly saveError: string | undefined
  readonly setSaveError: Dispatch<SetStateAction<string | undefined>>
  readonly dshState: DshSettingsState
  readonly dshSettingsSnapshotFresh: boolean
  readonly editingProviderId: string | undefined
  readonly setEditingProviderId: Dispatch<SetStateAction<string | undefined>>
  readonly setAddingProviderId: Dispatch<SetStateAction<string | undefined>>
  readonly setAddingProviderMode: (mode: ProviderAddMode) => void
  readonly closeProviderAddition: () => void
  readonly requestRemoval: (providerId: string, trigger: HTMLButtonElement, fieldKey?: string) => void
  readonly runSecretAction: ProviderSettingsFlows['runSecretAction']
  readonly saveProviderChanges: ProviderSettingsFlows['saveProviderChanges']
  readonly addableProviders: readonly ModelProvider[]
  readonly addingProvider: ModelProvider | undefined
  readonly addingProviderMode: ProviderAddMode | undefined
  readonly customProviderTemplate: CustomProviderTemplate | undefined
  readonly saveCustomProvider: (
    draft: CustomProviderDraft,
    draftId?: string,
    apiKey?: string,
  ) => Promise<CustomProviderCreateResult>
}

function AccountProviderBalance({
  props,
  t,
  canReadBalance,
}: {
  readonly props: SettingsDrawerProps
  readonly t: Translate
  readonly canReadBalance: boolean
}): ReactElement {
  const balance = props.accountProfileDetails?.balance
  const loading = props.accountLifecycleLoading === true || props.accountProfileLoading === true
  const value =
    canReadBalance && !props.accountProfileRequestFailed && balance?.status === 'ready'
      ? balance.value
      : undefined
  const walletText = value?.wallets
    .map(({ balance, currency }) => formatWallet(balance, currency, props.locale))
    .join(' / ')
  const bonusText = value?.bonusWallets
    .filter(isPositiveWallet)
    .map(({ balance, currency }) => formatWallet(balance, currency, props.locale))
    .join(' / ')

  return (
    <span className="dsh-settings__provider-balance" role="status">
      {loading && value === undefined ? (
        t('settings.accountBalanceLoading')
      ) : value === undefined ? (
        t('settings.accountBalanceUnavailable')
      ) : (
        <>
          {walletText ? (
            <span>
              {t('account.profile.balance')} <strong>{walletText}</strong>
            </span>
          ) : (
            t('account.profile.noBalance')
          )}
          {bonusText ? (
            <span>
              {t('account.profile.bonusBalance')} <strong>{bonusText}</strong>
            </span>
          ) : null}
        </>
      )}
    </span>
  )
}

export function ModelsSettingsTab(input: ModelsSettingsTabProps): ReactElement {
  const {
    props,
    t,
    orderedProviderRows,
    modelsByProvider,
    busyField,
    setBusyField,
    saveError,
    setSaveError,
    dshState,
    dshSettingsSnapshotFresh,
    editingProviderId,
    setEditingProviderId,
    setAddingProviderId,
    setAddingProviderMode,
    closeProviderAddition,
    requestRemoval,
    runSecretAction,
    saveProviderChanges,
    addableProviders,
    addingProvider,
    addingProviderMode,
    customProviderTemplate,
    saveCustomProvider,
  } = input

  const { onLoadAccountDetails } = props
  const canReadAccountBalance =
    props.accountLifecycleAvailable === true &&
    props.accountLifecycle?.status === 'credential-stored' &&
    orderedProviderRows.some(isDeepSeekAccountProvider)
  useEffect(() => {
    if (canReadAccountBalance) void onLoadAccountDetails?.()
  }, [canReadAccountBalance, onLoadAccountDetails])
  const refreshLabel = t(
    canReadAccountBalance ? 'settings.refreshCatalogAndBalance' : 'settings.refreshCatalog',
  )

  const [replacement, setReplacement] = useState<{ providerId: string; fieldKey: string }>()
  const replacementProvider = orderedProviderRows.find((provider) => provider.id === replacement?.providerId)
  const replacementField = replacementProvider?.fields.find(
    (field) => field.key === replacement?.fieldKey && field.secret && field.value !== undefined,
  )
  const replacementOpen = replacementField !== undefined
  if (replacement !== undefined && !replacementOpen) setReplacement(undefined)

  const replacementTitleId = useId()
  const providerEditorId = useId()
  const replacementDialogRef = useRef<HTMLFormElement>(null)
  const replacementTriggerRef = useRef<HTMLButtonElement>(null)
  const apiKeyRef = useRef<HTMLInputElement>(null)
  const closeReplacement = (): void => setReplacement(undefined)
  const dismissReplacement = (): void => {
    if (busyField !== undefined) return
    setSaveError(undefined)
    closeReplacement()
  }
  useDismissibleLayer({
    open: replacementOpen,
    refs: [replacementDialogRef],
    trapFocus: true,
    onDismiss: dismissReplacement,
  })
  useEffect(() => {
    if (replacementOpen || busyField !== undefined) return
    const trigger = replacementTriggerRef.current
    replacementTriggerRef.current = null
    if (trigger?.isConnected === true && !trigger.disabled) trigger.focus({ preventScroll: true })
  }, [replacementOpen, busyField])

  /** The host-described model reasoning levels for one namespace, when any. */
  const reasoningLevelsFor = (namespace: string | undefined): readonly string[] | undefined =>
    dshState.status === 'ready' ? modelReasoningLevels(dshState.snapshot, namespace) : undefined
  return (
    <div
      className="dsh-settings__body"
      id="dsh-settings-panel-models"
      role="tabpanel"
      aria-labelledby="dsh-settings-tab-models"
      aria-label={t('settings.modelsAria')}
    >
      <div className="dsh-settings__toolbar">
        <span className="dsh-settings__summary">
          {t(orderedProviderRows.length === 1 ? 'settings.providerCount' : 'settings.providerCountPlural', {
            count: orderedProviderRows.length,
          })}{' '}
          ·{' '}
          {t(props.models.length === 1 ? 'settings.modelCount' : 'settings.modelCountPlural', {
            count: props.models.length,
          })}
        </span>
        <button
          className="dsh-icon-button"
          type="button"
          aria-label={refreshLabel}
          title={refreshLabel}
          disabled={busyField !== undefined}
          onClick={() => {
            if (busyField !== undefined) return
            setSaveError(undefined)
            setBusyField('refresh')
            if (canReadAccountBalance) void onLoadAccountDetails?.({ force: true })
            void props
              .onRefreshCatalog()
              .catch((reason: unknown) => setSaveError(formatDshError(reason, t, t('settings.updateFailed'))))
              .finally(() => setBusyField(undefined))
          }}
        >
          <Icon name="refresh" />
        </button>
      </div>
      {saveError === undefined || replacementOpen ? null : (
        <p className="dsh-settings__error" role="alert">
          {saveError}
        </p>
      )}
      {dshState.status === 'ready' && (
        <AuxiliaryModelSettings
          snapshot={dshState.snapshot}
          models={props.models}
          disabled={busyField !== undefined || !dshSettingsSnapshotFresh || input.auxiliaryRefreshPending}
          stale={input.auxiliaryStale}
          onRetry={input.retryDshSettings}
          save={input.mutateAuxiliarySettings}
          setBusy={setBusyField}
          setError={setSaveError}
        />
      )}
      {dshState.status === 'loading' ? (
        <p className="dsh-settings__empty" role="status">
          {t('settings.loadingDsh')}
        </p>
      ) : orderedProviderRows.length === 0 ? (
        <p className="dsh-settings__empty">{t('settings.noProviders')}</p>
      ) : (
        <ul className="dsh-settings__providers">
          {orderedProviderRows.map((provider) => {
            const providerModels = modelsByProvider.get(provider.id) ?? []
            const isAccount = isDeepSeekAccountProvider(provider)
            const providerName = isAccount ? t('settings.deepseekAccount') : provider.name
            const secretFields = isAccount ? [] : provider.fields.filter((field) => field.secret)
            const hasCredential = secretFields.some((field) => field.value !== undefined)
            const editable =
              !isAccount &&
              dshState.status === 'ready' &&
              dshSettingsSnapshotFresh &&
              provider.settingsNs !== undefined &&
              provider.settingsNs.trim() !== ''
            const isEditing = !isAccount && editingProviderId === provider.id
            const editorId = `${providerEditorId}-${encodeURIComponent(provider.id)}`
            return (
              <li className="dsh-settings__provider" key={provider.id}>
                <div className="dsh-settings__provider-head">
                  <span className="dsh-settings__provider-mark" aria-hidden="true">
                    {providerMark(providerName, provider.id)}
                  </span>
                  <div className="dsh-settings__provider-identity">
                    <span className="dsh-settings__provider-name-row">
                      <strong className="dsh-settings__provider-name" title={provider.id}>
                        {providerName}
                      </strong>
                      {isAccount ? (
                        <span className="dsh-settings__provider-sign-in">
                          <span className="dsh-settings__provider-status-dot" aria-hidden="true" />
                          {t('settings.accountSignedIn')}
                        </span>
                      ) : hasCredential ? (
                        <span
                          className="dsh-settings__provider-status-dot"
                          role="img"
                          aria-label={t('settings.configured')}
                          title={t('settings.configured')}
                        />
                      ) : null}
                      {isAccount ? (
                        <AccountProviderBalance props={props} t={t} canReadBalance={canReadAccountBalance} />
                      ) : null}
                    </span>
                    <span className="dsh-settings__provider-meta">
                      {provider.id === provider.name ? null : <code>{provider.id}</code>}
                      <span className="dsh-settings__provider-kind">{provider.kind}</span>
                      <span className="dsh-settings__provider-count">
                        {t(
                          providerModels.length === 1
                            ? 'settings.modelsSummary'
                            : 'settings.modelsSummaryPlural',
                          { count: providerModels.length },
                        )}
                      </span>
                    </span>
                  </div>
                  <div className="dsh-settings__provider-actions">
                    {!isAccount && (provider.settingsPath?.length ?? 0) > 0 ? (
                      <button
                        className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__provider-remove"
                        type="button"
                        aria-label={t('settings.removeProviderHeading')}
                        title={t('settings.removeProviderHeading')}
                        disabled={busyField !== undefined || !dshSettingsSnapshotFresh}
                        onClick={(event) => requestRemoval(provider.id, event.currentTarget)}
                      >
                        <Icon name="trash" />
                        {t('settings.removeProviderConfirm')}
                      </button>
                    ) : null}
                    {editable ? (
                      <button
                        className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__provider-edit-toggle"
                        type="button"
                        aria-expanded={isEditing}
                        aria-controls={editorId}
                        id={`${editorId}-toggle`}
                        disabled={!dshSettingsSnapshotFresh || (busyField !== undefined && !isEditing)}
                        onClick={() => {
                          setSaveError(undefined)
                          closeProviderAddition()
                          setEditingProviderId(isEditing ? undefined : provider.id)
                        }}
                      >
                        {isEditing ? t('settings.collapseProvider') : t('settings.editProvider')}
                        <Icon name="chevron-down" />
                      </button>
                    ) : null}
                  </div>
                </div>
                {secretFields.length === 0 ? null : (
                  <div className="dsh-settings__provider-summary">
                    {secretFields.map((field) => {
                      const key = `${provider.id}:${field.key}`
                      return (
                        <span className="dsh-settings__provider-credential" key={field.key}>
                          <span className="dsh-settings__credential-copy">
                            <span className="dsh-settings__credential-label">{field.label}</span>
                            <span
                              className={`dsh-settings__field-state${field.value === undefined ? '' : ' dsh-settings__field-state--ok'}`}
                              title={field.label}
                            >
                              <span
                                className="dsh-settings__secret-dot"
                                data-configured={field.value === undefined ? 'false' : 'true'}
                                aria-hidden="true"
                              />
                              {field.value === undefined ? t('settings.missing') : t('settings.configured')}
                            </span>
                          </span>
                          <span className="dsh-settings__credential-actions">
                            {field.value === undefined ? null : (
                              <button
                                className="dsh-button dsh-button--secondary dsh-button--compact"
                                type="button"
                                aria-label={t('settings.removeSecret', {
                                  provider: provider.name,
                                  field: field.label,
                                })}
                                title={t('settings.clearCredential')}
                                disabled={busyField !== undefined || field.writable === false}
                                onClick={(event) =>
                                  requestRemoval(provider.id, event.currentTarget, field.key)
                                }
                              >
                                {t('settings.clearCredentialAction')}
                              </button>
                            )}
                            <button
                              className="dsh-button dsh-button--secondary dsh-button--compact"
                              type="button"
                              disabled={busyField !== undefined || field.writable === false}
                              aria-haspopup={field.value === undefined ? undefined : 'dialog'}
                              onClick={(event) => {
                                if (field.value !== undefined) {
                                  replacementTriggerRef.current = event.currentTarget
                                  setSaveError(undefined)
                                  setReplacement({ providerId: provider.id, fieldKey: field.key })
                                  return
                                }
                                runSecretAction(key, async () => {
                                  await props.onConfigureSecret(provider.id, field.key)
                                })
                              }}
                            >
                              {field.value === undefined ? t('settings.configure') : t('settings.replace')}
                            </button>
                          </span>
                        </span>
                      )
                    })}
                  </div>
                )}
                {editable || isEditing ? (
                  <SettingsDisclosure id={editorId} open={isEditing}>
                    {isEditing && dshState.status === 'ready' && provider.settingsNs !== undefined ? (
                      <ProviderSettingsEditor
                        provider={provider}
                        catalogModels={providerModels}
                        settings={dshState.snapshot}
                        reasoningLevels={reasoningLevelsFor(provider.settingsNs)}
                        writable={dshState.snapshot.schema.writable}
                        saving={busyField === `provider:${provider.id}`}
                        onSave={(changes, expectedRevision) =>
                          saveProviderChanges(provider, changes, expectedRevision)
                        }
                        onDiscover={props.onDiscoverModels}
                        onClose={(changed) => {
                          document.getElementById(`${editorId}-toggle`)?.focus({ preventScroll: true })
                          setEditingProviderId(undefined)
                          if (!changed) setSaveError(undefined)
                        }}
                      />
                    ) : null}
                  </SettingsDisclosure>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      <ProviderAddCard
        t={t}
        mode={addingProviderMode}
        disabled={busyField !== undefined}
        onModeChange={(mode) => {
          setSaveError(undefined)
          setEditingProviderId(undefined)
          setAddingProviderMode(mode)
        }}
        catalog={
          addingProvider === undefined || dshState.status !== 'ready' ? null : (
            <>
              <div className="dsh-settings__provider-add-select">
                <span>{t('settings.addProviderSelect')}</span>
                <SelectMenu
                  className="dsh-settings__provider-add-picker"
                  icon="box"
                  density="regular"
                  label={addingProvider.name}
                  ariaLabel={t('settings.addProviderSelect')}
                  title={t('settings.addProviderSelect')}
                  value={addingProvider.id}
                  disabled={busyField !== undefined}
                  options={addableProviders.map((provider) => ({
                    value: provider.id,
                    label: provider.name,
                  }))}
                  placement="below"
                  align="start"
                  onChange={(value) => {
                    const next = addableProviders.find((provider) => provider.id === value)
                    if (next === undefined) return
                    setSaveError(undefined)
                    setAddingProviderId(next.id)
                  }}
                />
              </div>
              <ProviderSettingsEditor
                key={addingProvider.id}
                provider={addingProvider}
                settings={dshState.snapshot}
                reasoningLevels={reasoningLevelsFor(addingProvider.settingsNs)}
                addingFromCatalog
                writable={dshSettingsSnapshotFresh && dshState.snapshot.schema.writable}
                saving={busyField === `provider:${addingProvider.id}`}
                forceSave={(addingProvider.settingsPath?.length ?? 0) > 0}
                onSave={(changes, expectedRevision, credential) =>
                  saveProviderChanges(addingProvider, changes, expectedRevision, true, credential)
                }
                onDiscover={props.onDiscoverModels}
                onClose={(changed) => {
                  closeProviderAddition()
                  if (!changed) setSaveError(undefined)
                }}
              />
            </>
          )
        }
        custom={
          customProviderTemplate === undefined ? null : (
            <CustomProviderCard
              template={customProviderTemplate}
              providers={props.providers}
              reasoningLevels={reasoningLevelsFor(customProviderTemplate.settingsNamespace)}
              writable={
                dshState.status === 'ready' && dshSettingsSnapshotFresh && dshState.snapshot.schema.writable
              }
              saving={busyField !== undefined}
              onClose={(changed) => {
                closeProviderAddition()
                if (!changed) setSaveError(undefined)
              }}
              onCreate={saveCustomProvider}
              onDiscover={props.onDiscoverCustomModels}
            />
          )
        }
        canOpen={dshState.status === 'ready' && dshSettingsSnapshotFresh && dshState.snapshot.schema.writable}
      />
      {replacementProvider === undefined || replacementField === undefined ? null : (
        <ModalWrapper className="dsh-settings__model-dialog-backdrop" role="presentation">
          <form
            ref={replacementDialogRef}
            className="dsh-modal-dialog dsh-settings__model-dialog dsh-settings__model-dialog--confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby={replacementTitleId}
            onSubmit={(event) => {
              event.preventDefault()
              const field = apiKeyRef.current
              if (field === null || busyField !== undefined || replacementField.writable === false) return
              const apiKey = field.value.trim()
              field.value = ''
              if (apiKey === '') {
                setSaveError(t('settings.replacementApiKeyRequired'))
                return
              }
              runSecretAction(
                `${replacementProvider.id}:${replacementField.key}`,
                async () => {
                  const saved = await props
                    .onConfigureSecret(replacementProvider.id, replacementField.key, apiKey)
                    .catch(() => false)
                  if (!saved) throw new Error(t('settings.replacementApiKeyFailed'))
                },
                closeReplacement,
              )
            }}
          >
            <header className="dsh-settings__model-dialog-head">
              <h3 id={replacementTitleId}>
                {t('settings.replaceApiKeyTitle', { provider: replacementProvider.name })}
              </h3>
            </header>
            <div className="dsh-settings__model-dialog-body">
              <label className="dsh-settings__provider-editor-field">
                <span>{t('settings.replacementApiKey')}</span>
                <input
                  ref={apiKeyRef}
                  type="password"
                  autoFocus
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={8192}
                  required
                  readOnly={busyField !== undefined}
                  onChange={() => setSaveError(undefined)}
                />
              </label>
              {saveError === undefined ? null : (
                <p className="dsh-settings__error" role="alert">
                  {saveError}
                </p>
              )}
            </div>
            <footer className="dsh-settings__model-dialog-actions">
              <button
                className="dsh-button dsh-button--secondary dsh-button--compact"
                type="button"
                disabled={busyField !== undefined}
                onClick={dismissReplacement}
              >
                {t('settings.cancel')}
              </button>
              <button
                className="dsh-button dsh-button--primary dsh-button--compact"
                type="submit"
                disabled={busyField !== undefined || replacementField.writable === false}
              >
                {t(busyField === undefined ? 'settings.replace' : 'settings.saving')}
              </button>
            </footer>
          </form>
        </ModalWrapper>
      )}
    </div>
  )
}

/** A quiet monogram anchors each provider row without adding another label. */
function providerMark(name: string, id: string): string {
  const source = name.trim() === '' ? id.trim() : name.trim()
  const first = [...source][0]
  return first === undefined ? '·' : first.toUpperCase()
}
