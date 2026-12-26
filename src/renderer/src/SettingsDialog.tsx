import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { LANGS, mTokens, type Lang } from '../../shared/i18n'
import { SHORTCUT_LIST, shortcutLabel } from '../../shared/shortcuts'
import { newCustomTheme, THEMES, themeById, TRANSLUCENT_KEYS, type Palette, type Theme } from '../../shared/themes'
import { DEFAULT_ACCOUNT } from '../../shared/accounts'
import { COMPACT_AT_CHOICES, TURN_BUDGET_CHOICES, type TokenSaver } from '../../shared/tokenSaver'
import { NOTIFICATION_EVENTS } from '../../shared/notifications'
import { APP_ICONS, type AppIcon, type ClaudeAccounts, type ClaudeAccountStatus, type Feature, type NotificationPrefs, type TrashEntry } from '../../shared/types'
import { useLang, useT } from './i18n'
import { cleanError } from './NewFeatureDialog'
import { IS_MAC } from './platform'
import { applyTheme, cachedTheme } from './theme'
import { DialogClose } from './DialogClose'
import { Icon, type IconName } from './ui/Icon'
import { usePersisted } from './usePersisted'

export const SETTINGS_SECTIONS = ['general', 'appearance', 'agents', 'tokens', 'accounts', 'notifications', 'shortcuts', 'trash'] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

const SECTION_ICONS: Record<SettingsSection, IconName> = {
  general: 'settings',
  appearance: 'contrast',
  agents: 'chat',
  tokens: 'chart',
  accounts: 'user',
  notifications: 'bell',
  shortcuts: 'keyboard',
  trash: 'trash'
}

interface Props {
  version: string
  /** Opens on this section instead of the last one seen. */
  section?: SettingsSection
  onLanguage(lang: Lang): void
  /** Opens the update dialog when a release is found. */
  onUpdateFound(): void
  /** A removed agent came back. */
  onRestored(feature: Feature): void
  onClose(): void
}

/** A setting: its name and what it does on the left, its control on the right. */
function Row({ label, hint, children }: { label: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-label">
        <span>{label}</span>
        {hint && <p className="settings-hint">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

/** A labelled on/off row; the whole row toggles. */
function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange(value: boolean): void }) {
  return (
    <label className="settings-row">
      <div className="settings-label">
        <span>{label}</span>
        {hint && <p className="settings-hint">{hint}</p>}
      </div>
      <input type="checkbox" className="switch" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/** Buttons of which exactly one is chosen. */
function Segmented<T extends string | number>({ label, options, value, render, onChange }: { label: string; options: readonly T[]; value: T; render(option: T): ReactNode; onChange(value: T): void }) {
  return (
    <span className="lang-switch" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o)} type="button" className={o === value ? 'selected' : ''} aria-pressed={o === value} onClick={() => onChange(o)}>
          {render(o)}
        </button>
      ))}
    </span>
  )
}

export function SettingsDialog({ version, section: initialSection, onLanguage, onUpdateFound, onRestored, onClose }: Props) {
  const t = useT()
  const lang = useLang()
  const [remembered, remember] = usePersisted<SettingsSection>('settings-section', 'general', SETTINGS_SECTIONS)
  const [section, setSection] = useState<SettingsSection>(initialSection ?? remembered)
  const [maxRunning, setMaxRunning] = useState<number | null>(null)
  const [autoContinue, setAutoContinue] = useState<boolean | null>(null)
  const [splitWork, setSplitWork] = useState<boolean | null>(null)
  const [removeOnArchive, setRemoveOnArchive] = useState<boolean | null>(null)
  const [autoRemoveMerged, setAutoRemoveMerged] = useState<boolean | null>(null)
  const [saver, setSaver] = useState<TokenSaver | null>(null)
  const [rtkInstalled, setRtkInstalled] = useState(true)
  const [themeId, setThemeId] = useState(() => cachedTheme().id)
  const [customs, setCustoms] = useState<Theme[]>([])
  const [appIcon, setAppIcon] = useState<AppIcon | null>(null)
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<'upToDate' | null>(null)
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null)
  const [accounts, setAccounts] = useState<ClaudeAccounts | null>(null)
  const [accountName, setAccountName] = useState('')
  const [accountStatus, setAccountStatus] = useState<Record<string, ClaudeAccountStatus>>({})
  const [loggingIn, setLoggingIn] = useState<string | null>(null)
  /** The account whose Remove was clicked once; a second click removes it. */
  const [removing, setRemoving] = useState<string | null>(null)
  const [trash, setTrash] = useState<TrashEntry[]>([])
  const [trashError, setTrashError] = useState('')
  const pane = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.api.getNotificationPrefs().then(setPrefs)
    void window.api.trashList().then(setTrash)
    void window.api.getClaudeAccounts().then((a) => {
      setAccounts(a)
      for (const key of [DEFAULT_ACCOUNT, ...a.accounts.map((x) => x.id)]) void refreshStatus(key)
    })
    void window.api.getMaxRunning().then(setMaxRunning)
    void window.api.getAutoContinue().then(setAutoContinue)
    void window.api.getSplitWork().then(setSplitWork)
    void window.api.getRemoveWorktreeOnArchive().then(setRemoveOnArchive)
    void window.api.getAutoRemoveMerged().then(setAutoRemoveMerged)
    void window.api.getTokenSaver().then(setSaver)
    void window.api.rtkInstalled().then(setRtkInstalled)
    // The stored choice wins over the cached one, which may come from another data folder.
    void window.api.getTheme().then(setThemeId)
    void window.api.getCustomThemes().then(setCustoms)
    void window.api.getAppIcon().then(setAppIcon)
  }, [])

  // An armed Remove that is not confirmed soon goes back to normal.
  useEffect(() => {
    if (!removing) return
    const timer = setTimeout(() => setRemoving(null), 4000)
    return () => clearTimeout(timer)
  }, [removing])

  function open(next: SettingsSection) {
    setSection(next)
    remember(next)
    pane.current?.scrollTo({ top: 0 })
  }

  /** Up and down move between sections, as in a list. */
  function onNavKey(e: ReactKeyboardEvent) {
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key]
    if (!step) return
    e.preventDefault()
    const next = SETTINGS_SECTIONS[(SETTINGS_SECTIONS.indexOf(section) + step + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length]
    open(next)
    document.getElementById(`settings-tab-${next}`)?.focus()
  }

  function changeAutoContinue(enabled: boolean) {
    setAutoContinue(enabled)
    void window.api.setAutoContinue(enabled)
  }

  function changeAutoRemoveMerged(enabled: boolean) {
    setAutoRemoveMerged(enabled)
    void window.api.setAutoRemoveMerged(enabled)
  }

  function changeSplitWork(enabled: boolean) {
    setSplitWork(enabled)
    void window.api.setSplitWork(enabled)
  }

  function changeRemoveOnArchive(enabled: boolean) {
    setRemoveOnArchive(enabled)
    void window.api.setRemoveWorktreeOnArchive(enabled)
  }

  function changeSaver(patch: Partial<TokenSaver>) {
    if (!saver) return
    const next = { ...saver, ...patch }
    setSaver(next)
    void window.api.setTokenSaver(next)
  }

  function changeMaxRunning(max: number) {
    setMaxRunning(max)
    void window.api.setMaxRunning(max)
  }

  function changeAppIcon(icon: AppIcon) {
    setAppIcon(icon)
    void window.api.setAppIcon(icon)
  }

  function changeTheme(id: string, list = customs) {
    setThemeId(id)
    applyTheme(themeById(id, list))
    void window.api.setTheme(id)
  }

  /** Saves the list; the chosen theme is repainted in case it is the one that changed. */
  function saveCustoms(list: Theme[], chosen = themeId) {
    setCustoms(list)
    void window.api.setCustomThemes(list).then(() => changeTheme(chosen, list))
  }

  function addCustom(base: Theme) {
    const made = newCustomTheme(base, `${base.name} ${t.statusbar.customThemes.toLowerCase()}`)
    saveCustoms([...customs, made], made.id)
  }

  function editCustom(patch: Partial<Omit<Theme, 'colors'>> & { colors?: Partial<Palette> }) {
    const current = customs.find((c) => c.id === themeId)
    if (!current) return
    const next = { ...current, ...patch, colors: { ...current.colors, ...patch.colors } }
    const list = customs.map((c) => (c.id === current.id ? next : c))
    // Painted at once; saved without the round trip the select needs.
    setCustoms(list)
    applyTheme(next)
    void window.api.setCustomThemes(list)
  }

  function deleteCustom() {
    saveCustoms(
      customs.filter((c) => c.id !== themeId),
      themeById(themeId).id
    )
  }

  function changePrefs(patch: Partial<NotificationPrefs>) {
    if (!prefs) return
    const next = { ...prefs, ...patch }
    setPrefs(next)
    void window.api.setNotificationPrefs(next)
  }

  async function refreshStatus(key: string) {
    const status = await window.api.claudeAccountStatus(key)
    setAccountStatus((all) => ({ ...all, [key]: status }))
  }

  /** The browser opens for the sign-in; the row shows who is logged in once it is over. */
  async function login(key: string) {
    setLoggingIn(key)
    try {
      const status = await window.api.loginClaudeAccount(key)
      setAccountStatus((all) => ({ ...all, [key]: status }))
    } finally {
      setLoggingIn(null)
    }
  }

  /** A new account is useless until signed in: the sign-in starts right away. */
  async function addAccount(e: FormEvent) {
    e.preventDefault()
    const name = accountName.trim()
    if (!name || loggingIn) return
    const before = new Set(accounts?.accounts.map((a) => a.id))
    const next = await window.api.addClaudeAccount(name)
    setAccounts(next)
    setAccountName('')
    const added = next.accounts.find((a) => !before.has(a.id))
    if (added) void login(added.id)
  }

  function removeAccount(id: string) {
    if (removing !== id) return setRemoving(id)
    setRemoving(null)
    void window.api.removeClaudeAccount(id).then(setAccounts)
  }

  async function restore(entry: TrashEntry) {
    setTrashError('')
    try {
      onRestored(await window.api.trashRestore(entry.id))
      setTrash((list) => list.filter((e) => e.id !== entry.id))
    } catch (err) {
      setTrashError(cleanError(err))
    }
  }

  async function discard(entry: TrashEntry) {
    await window.api.trashDiscard(entry.id)
    setTrash((list) => list.filter((e) => e.id !== entry.id))
  }

  async function check() {
    setChecking(true)
    setResult(null)
    const { update } = await window.api.checkUpdate()
    setChecking(false)
    if (update) onUpdateFound()
    else setResult('upToDate')
  }

  const custom = customs.find((c) => c.id === themeId)

  function general() {
    return (
      <div className="settings-card">
        <Row label={t.statusbar.language}>
          <Segmented label={t.statusbar.language} options={LANGS} value={lang} render={(l) => l.toUpperCase()} onChange={onLanguage} />
        </Row>
        <Row label={t.settings.version} hint={result ? t.update.upToDate(version) : t.update.current(version)}>
          <button type="button" onClick={() => void check()} disabled={checking}>
            {checking ? t.update.checking : t.update.checkNow}
          </button>
        </Row>
      </div>
    )
  }

  function appearance() {
    return (
      <>
        <div className="settings-card">
          <Row label={t.statusbar.theme}>
            <select value={themeId} aria-label={t.statusbar.theme} onChange={(e) => changeTheme(e.target.value)}>
              {THEMES.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.name}
                </option>
              ))}
              {customs.length > 0 && (
                <optgroup label={t.statusbar.customThemes}>
                  {customs.map((theme) => (
                    <option key={theme.id} value={theme.id}>
                      {theme.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Row>
          <Row label={t.statusbar.customThemes}>
            <span className="settings-actions">
              {custom && (
                <button type="button" className="danger" onClick={deleteCustom}>
                  {t.statusbar.deleteTheme}
                </button>
              )}
              <button type="button" onClick={() => addCustom(themeById(themeId, customs))}>
                {custom ? t.statusbar.duplicateTheme : t.statusbar.newTheme}
              </button>
            </span>
          </Row>
          {custom && (
            <div className="settings-row theme-editor">
              <label className="theme-field theme-name">
                <span>{t.statusbar.themeName}</span>
                <input value={custom.name} maxLength={40} onChange={(e) => editCustom({ name: e.target.value })} />
              </label>
              <label className="theme-field theme-dark">
                <input type="checkbox" className="switch" role="switch" checked={custom.dark} onChange={(e) => editCustom({ dark: e.target.checked })} />
                <span>{t.statusbar.themeDark}</span>
              </label>
              <div className="theme-colors">
                {(Object.keys(custom.colors) as (keyof Palette)[])
                  .filter((key) => !TRANSLUCENT_KEYS.includes(key))
                  .map((key) => (
                    <label className="theme-field" key={key}>
                      <input type="color" value={custom.colors[key]} onChange={(e) => editCustom({ colors: { [key]: e.target.value } as Partial<Palette> })} />
                      <span>{t.statusbar.themeColors[key] ?? key}</span>
                    </label>
                  ))}
              </div>
            </div>
          )}
        </div>
        {appIcon && (
          <div className="settings-card">
            <Row label={t.statusbar.appIcon} hint={t.statusbar.appIconHint}>
              <Segmented label={t.statusbar.appIcon} options={APP_ICONS} value={appIcon} render={(icon) => t.statusbar.appIcons[icon]} onChange={changeAppIcon} />
            </Row>
          </div>
        )}
      </>
    )
  }

  function agents() {
    return (
      <div className="settings-card">
        {maxRunning !== null && (
          <Row label={t.statusbar.maxRunning} hint={t.statusbar.maxRunningHint}>
            <Segmented label={t.statusbar.maxRunning} options={[1, 2, 3, 0]} value={maxRunning} render={(n) => n || '∞'} onChange={changeMaxRunning} />
          </Row>
        )}
        {splitWork !== null && <Toggle label={t.statusbar.splitWork} hint={t.statusbar.splitWorkHint} checked={splitWork} onChange={changeSplitWork} />}
        {autoContinue !== null && <Toggle label={t.statusbar.autoContinue} hint={t.statusbar.autoContinueHint} checked={autoContinue} onChange={changeAutoContinue} />}
        {autoRemoveMerged !== null && <Toggle label={t.statusbar.autoRemoveMerged} hint={t.statusbar.autoRemoveMergedHint} checked={autoRemoveMerged} onChange={changeAutoRemoveMerged} />}
        {removeOnArchive !== null && <Toggle label={t.statusbar.removeWorktreeOnArchive} hint={t.statusbar.removeWorktreeOnArchiveHint} checked={removeOnArchive} onChange={changeRemoveOnArchive} />}
      </div>
    )
  }

  function accountRow(key: string, name: string, path: string) {
    if (!accounts) return null
    const status = accountStatus[key]
    const active = (accounts.activeId ?? DEFAULT_ACCOUNT) === key
    const waiting = loggingIn === key
    return (
      <div key={key} className={`account-row${active ? ' active' : ''}`} title={path}>
        <span className="account-avatar" aria-hidden="true">
          {name.trim().charAt(0).toUpperCase()}
        </span>
        <div className="account-main">
          <div className="account-name">
            <span className="account-name-text">{name}</span>
            {active && <span className="account-badge">{t.accounts.active}</span>}
          </div>
          <div className={`account-status${status?.loggedIn ? ' on' : ''}${waiting ? ' busy' : ''}`}>
            <span className="account-dot" aria-hidden="true" />
            <span className="account-status-text">{waiting ? t.accounts.loggingIn : !status ? '…' : status.loggedIn ? (status.email ?? t.accounts.loggedIn) : t.accounts.notLoggedIn}</span>
          </div>
        </div>
        <div className="account-actions">
          {!active && (
            <button type="button" className="quiet" title={t.accounts.makeActiveHint} onClick={() => void window.api.setActiveClaudeAccount(key === DEFAULT_ACCOUNT ? null : key).then(setAccounts)}>
              {t.accounts.makeActive}
            </button>
          )}
          <button type="button" onClick={() => void login(key)} disabled={loggingIn !== null}>
            {status?.loggedIn ? t.accounts.relogin : t.accounts.login}
          </button>
          {key !== DEFAULT_ACCOUNT &&
            (removing === key ? (
              <button type="button" className="danger-fill" onClick={() => removeAccount(key)} onBlur={() => setRemoving(null)} autoFocus>
                {t.accounts.confirmRemove}
              </button>
            ) : (
              <button type="button" className="icon-button danger" aria-label={`${t.accounts.remove} ${name}`} title={t.accounts.remove} onClick={() => removeAccount(key)}>
                <Icon name="trash" size={14} />
              </button>
            ))}
        </div>
      </div>
    )
  }

  function accountsSection() {
    if (!accounts) return null
    return (
      <>
        <p className="settings-lede">{t.accounts.hint}</p>
        <div className="settings-card">
          {accountRow(DEFAULT_ACCOUNT, t.accounts.unnamedDefault, '~/.claude')}
          {accounts.accounts.map((a) => accountRow(a.id, a.name, a.configDir))}
        </div>
        <form className="settings-add" onSubmit={(e) => void addAccount(e)}>
          <label htmlFor="settings-account-name">{t.accounts.addTitle}</label>
          <div className="settings-add-row">
            <input id="settings-account-name" value={accountName} placeholder={t.accounts.namePlaceholder} maxLength={40} onChange={(e) => setAccountName(e.target.value)} />
            <button type="submit" className="primary" disabled={!accountName.trim() || loggingIn !== null}>
              {t.accounts.add}
            </button>
          </div>
        </form>
      </>
    )
  }

  function notifications() {
    if (!prefs) return null
    return (
      <>
        <h4 className="settings-group">{t.settings.events}</h4>
        <div className="settings-card">
          {NOTIFICATION_EVENTS.map((event) => (
            <Toggle key={event} label={t.notifications.events[event]} checked={prefs[event]} onChange={(value) => changePrefs({ [event]: value })} />
          ))}
        </div>
        <h4 className="settings-group">{t.settings.delivery}</h4>
        <div className="settings-card">
          <Toggle label={t.notifications.sound} checked={prefs.sound} onChange={(value) => changePrefs({ sound: value })} />
          <Toggle label={t.notifications.whenFocused} hint={t.notifications.whenFocusedHint} checked={prefs.whenFocused} onChange={(value) => changePrefs({ whenFocused: value })} />
        </div>
      </>
    )
  }

  function shortcuts() {
    return (
      <div className="settings-card">
        {SHORTCUT_LIST.map((action) => (
          <Row key={action} label={t.shortcuts.actions[action.startsWith('project:') ? 'project' : (action as keyof typeof t.shortcuts.actions)]}>
            <kbd>{shortcutLabel(action, IS_MAC)}</kbd>
          </Row>
        ))}
      </div>
    )
  }

  function trashSection() {
    return (
      <>
        <p className="settings-lede">{t.trash.hint}</p>
        <div className="settings-card">
          {trash.length === 0 && <p className="settings-empty">{t.trash.empty}</p>}
          {trash.map((entry) => (
            <div key={entry.id} className="settings-row">
              <div className="settings-label" title={entry.branch}>
                <span className="settings-ellipsis">{entry.title}</span>
                <p className="settings-hint">
                  {entry.projectName} · {t.trash.files(entry.files)}
                </p>
              </div>
              <span className="settings-actions">
                <button type="button" className="danger" onClick={() => void discard(entry)}>
                  {t.trash.discard}
                </button>
                <button type="button" onClick={() => void restore(entry)}>
                  {t.trash.restore}
                </button>
              </span>
            </div>
          ))}
        </div>
        {trashError && (
          <p className="form-error" role="alert">
            {trashError}
          </p>
        )}
      </>
    )
  }

  function tokens() {
    if (!saver) return null
    return (
      <>
        <p className="settings-lede">{t.tokenSaver.hint}</p>
        <div className="settings-card">
          <Toggle label={t.tokenSaver.rtk} hint={rtkInstalled ? t.tokenSaver.rtkHint : t.tokenSaver.rtkMissing} checked={saver.rtk} onChange={(rtk) => changeSaver({ rtk })} />
          <Toggle label={t.tokenSaver.caveman} hint={t.tokenSaver.cavemanHint} checked={saver.caveman} onChange={(caveman) => changeSaver({ caveman })} />
          <Toggle label={t.tokenSaver.lightSubagents} hint={t.tokenSaver.lightSubagentsHint} checked={saver.lightSubagents} onChange={(lightSubagents) => changeSaver({ lightSubagents })} />
          <Toggle label={t.tokenSaver.capOutputs} hint={t.tokenSaver.capOutputsHint} checked={saver.capOutputs} onChange={(capOutputs) => changeSaver({ capOutputs })} />
        </div>
        <div className="settings-card">
          <Row label={t.tokenSaver.compactAt} hint={t.tokenSaver.compactAtHint}>
            <Segmented
              label={t.tokenSaver.compactAt}
              options={COMPACT_AT_CHOICES}
              value={saver.compactAt}
              render={(n) => (n ? `${n / 1000}k` : t.tokenSaver.compactAuto)}
              onChange={(compactAt) => changeSaver({ compactAt })}
            />
          </Row>
          <Row label={t.tokenSaver.turnBudget} hint={t.tokenSaver.turnBudgetHint}>
            <Segmented
              label={t.tokenSaver.turnBudget}
              options={TURN_BUDGET_CHOICES}
              value={saver.turnBudget}
              render={(n) => (n ? mTokens(n) : t.tokenSaver.turnBudgetOff)}
              onChange={(turnBudget) => changeSaver({ turnBudget })}
            />
          </Row>
        </div>
      </>
    )
  }

  const content: Record<SettingsSection, () => ReactNode> = {
    general,
    appearance,
    agents,
    tokens,
    accounts: accountsSection,
    notifications,
    shortcuts,
    trash: trashSection
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog settings-dialog" role="dialog" aria-labelledby="settings-title">
        <DialogClose onClose={onClose} />
        <nav className="settings-nav">
          <h2 id="settings-title">{t.update.settings}</h2>
          <div role="tablist" aria-orientation="vertical" aria-labelledby="settings-title" onKeyDown={onNavKey}>
            {SETTINGS_SECTIONS.map((s) => (
              <button
                key={s}
                id={`settings-tab-${s}`}
                type="button"
                role="tab"
                aria-selected={s === section}
                aria-controls="settings-pane"
                tabIndex={s === section ? 0 : -1}
                className={`settings-tab${s === section ? ' selected' : ''}`}
                onClick={() => open(s)}
              >
                <Icon name={SECTION_ICONS[s]} size={15} />
                <span>{t.settings.sections[s]}</span>
                {s === 'trash' && trash.length > 0 && <span className="settings-count">{trash.length}</span>}
                {s === 'accounts' && accounts && accounts.accounts.length > 0 && <span className="settings-count">{accounts.accounts.length + 1}</span>}
              </button>
            ))}
          </div>
        </nav>
        <div className="settings-pane" id="settings-pane" role="tabpanel" aria-labelledby={`settings-tab-${section}`} ref={pane}>
          <h3 className="settings-pane-title">{t.settings.sections[section]}</h3>
          {content[section]()}
        </div>
      </div>
    </div>
  )
}
