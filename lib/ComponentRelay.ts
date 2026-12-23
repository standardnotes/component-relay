import type {
  OutgoingItemMessagePayload,
  MessageData,
  DecryptedItem,
  AppDataField,
  DecryptedTransferPayload,
  ItemContent,
  ContentType,
} from '@standardnotes/snjs'
import { environmentToString, generateUuid, isValidJsonString } from './Utils'
import Logger from './Logger'
import { ComponentRelayParams } from './Types/ComponentRelayParams'
import { MessagePayload } from './Types/MessagePayload'
import { Component } from './Types/Component'
import { MessagePayloadApi } from './Types/MessagePayloadApi'
import { ComponentRelayOptions } from './Types/ComponentRelayOptions'
import { ComponentAction } from './Types/ComponentAction'
import { Environment } from './Types/Environment'
import { CaretHandler, CaretRegistration, CaretRestoration, CaretTracker } from './CaretTracker'
import { createTextareaCaretHandler } from './textareaCaret'
import { createCodeMirrorCaretHandler } from './codeMirrorCaret'
import { ScrollContainer, ScrollContainerOptions, ScrollContainerRegistration } from './ScrollContainer'
import { DEFAULT_LOCALE, Localization, LOCALE_CHANGE_TIMEOUT_MS } from './Localization'
import { c } from 'ttag'

export type { CaretHandler, CaretRegistration } from './CaretTracker'
export type { CodeMirrorEditor } from './codeMirrorCaret'
export type { ScrollContainerOptions, ScrollContainerRegistration } from './ScrollContainer'
export type { LocalizationOptions } from './Localization'

const DEFAULT_COALLESED_SAVING_DELAY = 250

type RelayMessageData = MessageData & {
  locale?: string
}

type CaretMessageData = RelayMessageData & {
  caretOffset?: number
  restoreCaret?: boolean
}

export default class ComponentRelay {
  static createTextareaCaretHandler = createTextareaCaretHandler
  static createCodeMirrorCaretHandler = createCodeMirrorCaretHandler

  private contentWindow: Window
  private component: Component = { activeThemes: [], acceptsThemes: true }
  private sentMessages: MessagePayload[] = []
  private messageQueue: MessagePayload[] = []
  private lastStreamedItem?: DecryptedTransferPayload
  private pendingSaveItems?: DecryptedTransferPayload[]
  private pendingSaveTimeout?: NodeJS.Timeout
  private pendingSaveParams?: any
  private messageHandler?: (event: any) => void
  private keyDownEventListener?: (event: KeyboardEvent) => void
  private keyUpEventListener?: (event: KeyboardEvent) => void
  private scrollToEndShortcutListener?: (event: KeyboardEvent) => void
  private clickEventListener?: (event: MouseEvent) => void
  private concernTimeouts: NodeJS.Timeout[] = []
  private caretTracker?: CaretTracker
  private caretRestoration?: CaretRestoration
  private caretTrackingEnabled = false
  private scrollContainer?: ScrollContainer
  private scrollContainerRegistration?: {
    element: HTMLElement
    options: ScrollContainerOptions
  }
  private options: ComponentRelayOptions
  private params: Omit<ComponentRelayParams, 'options'>
  private readonly localization?: Localization

  constructor(params: ComponentRelayParams) {
    if (!params || !params.targetWindow) {
      throw new Error('contentWindow must be a valid Window object.')
    }

    this.params = params

    this.options = params.options || {}

    if (this.options.coallesedSaving == undefined) {
      this.options.coallesedSaving = true
    }
    if (this.options.coallesedSavingDelay == undefined) {
      this.options.coallesedSavingDelay = DEFAULT_COALLESED_SAVING_DELAY
    }
    if (this.options.acceptsThemes != undefined) {
      this.component.acceptsThemes = this.options.acceptsThemes ?? true
    }

    Logger.enabled = this.options.debug ?? false

    this.contentWindow = params.targetWindow
    if (params.localization) {
      this.localization = new Localization(this.contentWindow, params.localization)
    }
    this.registerMessageHandler()
    this.registerKeyboardEventListeners()
    this.registerMouseEventListeners()
  }

  public deinit(): void {
    this.localization?.dispose()
    this.caretTracker?.dispose()
    this.caretTracker = undefined
    this.caretRestoration = undefined
    this.caretTrackingEnabled = false

    this.params.onReady = undefined
    this.component = {
      acceptsThemes: true,
      activeThemes: [],
    }
    this.messageQueue = []
    this.sentMessages = []
    this.lastStreamedItem = undefined
    this.pendingSaveItems = undefined
    clearTimeout(this.pendingSaveTimeout)
    this.pendingSaveTimeout = undefined
    this.pendingSaveParams = undefined
    this.concernTimeouts.forEach((timeout) => clearTimeout(timeout))
    this.concernTimeouts = []

    this.scrollContainer?.dispose()
    this.scrollContainer = undefined
    this.scrollContainerRegistration = undefined

    if (this.messageHandler) {
      this.contentWindow.document.removeEventListener('message', this.messageHandler)
      this.contentWindow.removeEventListener('message', this.messageHandler)
    }

    if (this.keyDownEventListener) {
      this.contentWindow.removeEventListener('keydown', this.keyDownEventListener)
    }

    if (this.keyUpEventListener) {
      this.contentWindow.removeEventListener('keyup', this.keyUpEventListener)
    }

    if (this.scrollToEndShortcutListener) {
      this.contentWindow.removeEventListener('keydown', this.scrollToEndShortcutListener, true)
    }

    if (this.clickEventListener) {
      this.contentWindow.removeEventListener('click', this.clickEventListener)
    }
  }

  private registerMessageHandler() {
    this.messageHandler = (event: MessageEvent) => {
      Logger.info('Components API Message received:', event.data)

      /**
       * We don't have access to window.parent.origin due to cross-domain restrictions.
       * Check referrer if available, otherwise defer to checking for first-run value.
       * Craft URL objects so that example.com === example.com/
       */
      if (document.referrer) {
        const referrer = new URL(document.referrer).origin
        const eventOrigin = new URL(event.origin).origin

        if (referrer !== eventOrigin) {
          return
        }
      }

      // Mobile environment sends data as JSON string.
      const { data } = event
      const parsedData = isValidJsonString(data) ? JSON.parse(data) : data

      if (!parsedData) {
        Logger.error('Invalid data received. Skipping...')
        return
      }

      /**
       * The Component Registered message will be the most reliable one, so we won't change it after any subsequent events,
       * in case you receive an event from another window.
       */
      if (typeof this.component.origin === 'undefined' && parsedData.action === ComponentAction.ComponentRegistered) {
        this.component.origin = event.origin
      } else if (event.origin !== this.component.origin) {
        // If event origin doesn't match first-run value, return.
        return
      }

      void this.handleMessage(parsedData)
    }

    /**
     * Mobile (React Native) uses `document`, web/desktop uses `window`.addEventListener
     * for postMessage API to work properly.
     * Update May 2019:
     * As part of transitioning React Native webview into the community package,
     * we'll now only need to use window.addEventListener.
     * However, we want to maintain backward compatibility for Mobile < v3.0.5, so we'll keep document.addEventListener
     * Also, even with the new version of react-native-webview, Android may still require document.addEventListener (while iOS still only requires window.addEventListener)
     * https://github.com/react-native-community/react-native-webview/issues/323#issuecomment-467767933
     */
    this.contentWindow.document.addEventListener('message', this.messageHandler, false)
    this.contentWindow.addEventListener('message', this.messageHandler, false)

    Logger.info('Waiting for messages...')
  }

  private registerKeyboardEventListeners() {
    this.keyDownEventListener = (event: KeyboardEvent) => {
      if (!this.shouldForwardKeyboardEvent(event)) {
        return
      }

      Logger.info(`A key has been pressed: ${event.key}`)
      this.forwardKeyboardEvent(ComponentAction.KeyDown, event)
    }

    this.keyUpEventListener = (event: KeyboardEvent) => {
      if (!this.shouldForwardKeyboardEvent(event)) {
        return
      }

      Logger.info(`A key has been released: ${event.key}`)
      this.forwardKeyboardEvent(ComponentAction.KeyUp, event)
    }

    // Captured so the editor doesn't jump to the end before the host, which receives the forwarded shortcut, animates the scroll
    this.scrollToEndShortcutListener = (event: KeyboardEvent) => {
      if (this.scrollContainer && this.component.hostHandlesScrollToEndShortcut && this.isScrollToEndShortcut(event)) {
        event.preventDefault()
      }
    }

    this.contentWindow.addEventListener('keydown', this.keyDownEventListener, false)
    this.contentWindow.addEventListener('keyup', this.keyUpEventListener, false)
    this.contentWindow.addEventListener('keydown', this.scrollToEndShortcutListener, true)
  }

  /** Matches the host's shortcut: Cmd+Down on Mac and Ctrl+End elsewhere, with no other modifiers. Keep in sync with `getKeyboardShortcuts` in the app's ui-services */
  private isScrollToEndShortcut(event: KeyboardEvent): boolean {
    const isMac = this.platform?.startsWith('mac-') === true
    const primaryModifierOnly = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
    return event.key === (isMac ? 'ArrowDown' : 'End') && primaryModifierOnly && !event.shiftKey && !event.altKey
  }

  /**
   * Only forward keyboard events involving shortcut modifiers (Ctrl, Shift, Meta, Alt).
   * Plain typing should stay in the editor and not be sent to the parent app.
   */
  private shouldForwardKeyboardEvent(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return true
    }

    // On keyup, modifier flags may already be false when the modifier key itself is released.
    return event.key === 'Control' || event.key === 'Shift' || event.key === 'Meta' || event.key === 'Alt'
  }

  private forwardKeyboardEvent(action: ComponentAction.KeyDown | ComponentAction.KeyUp, event: KeyboardEvent): void {
    this.postMessage(action, {
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    } as MessageData)
  }

  private registerMouseEventListeners() {
    this.clickEventListener = (_event: MouseEvent) => {
      Logger.info('A click has been performed.')

      this.mouseClickEvent()
    }

    this.contentWindow.addEventListener('click', this.clickEventListener, false)
  }

  private async handleMessage(payload: MessagePayload) {
    switch (payload.action) {
      case ComponentAction.ComponentRegistered:
        if (payload.componentData) {
          this.component.data = payload.componentData
        }
        await this.onReady(payload.data as RelayMessageData, payload.sessionKey)
        Logger.info('Component successfully registered with payload:', payload)
        break

      case ComponentAction.ActivateThemes:
        this.activateThemes(payload.data.themes)
        break

      case ComponentAction.LocaleChanged:
        await this.notifyLocaleChange((payload.data as RelayMessageData).locale ?? DEFAULT_LOCALE)
        break

      case ComponentAction.ScrollToEnd:
        this.scrollContainer?.scrollToEnd((payload.data as { moveCaret?: boolean }).moveCaret === true)
        break

      default: {
        if (!payload.original) {
          return
        }

        // Get the callback from queue.
        const originalMessage = this.sentMessages?.filter((message: MessagePayload) => {
          return message.messageId === payload.original?.messageId
        })[0]

        if (!originalMessage) {
          // Connection must have been reset. We should alert the user unless it's a reply,
          // in which case we may have been deallocated and reinitialized and lost the
          // original message
          const extensionName = this.contentWindow.document.title
          const alertMessage = (
            `The extension '${extensionName}' is attempting to communicate with Standard Notes, ` +
            'but an error is preventing it from doing so. Please restart this extension and try again.'
          ).replace('  ', ' ')

          Logger.info(alertMessage)
          return
        }

        originalMessage?.callback?.(payload.data)
        break
      }
    }
  }

  private async onReady(data: CaretMessageData, sessionKey?: string) {
    const component = this.component
    this.component.environment = data.environment
    this.component.platform = data.platform
    this.component.uuid = data.uuid
    this.caretTrackingEnabled = data.restoreCaret === true
    this.caretRestoration = data.restoreCaret
      ? data.caretOffset === undefined
        ? { type: 'focus' }
        : { type: 'offset', offset: data.caretOffset }
      : undefined

    this.caretTracker?.setTrackingEnabled(this.caretTrackingEnabled)
    if (this.caretTracker?.setRestoration(this.caretRestoration)) {
      this.caretRestoration = undefined
    }
    // MessageData from the pinned snjs predates this field
    this.component.hostHandlesScrollToEndShortcut =
      (data as { handlesScrollToEndShortcut?: boolean }).handlesScrollToEndShortcut === true
    this.activateScrollContainer()

    // Applied before waiting for the locale so a theme change received in the meantime isn't overwritten
    this.activateThemes(data.activeThemeUrls || [])

    // Editors that don't handle locales finish registering synchronously
    const localeReady = this.notifyLocaleChange(data.locale ?? DEFAULT_LOCALE)
    if (localeReady) {
      await localeReady
    }

    if (this.component !== component) {
      return
    }

    // Messages are queued until the session key is set, so anything sent while waiting keeps its order
    this.component.sessionKey = sessionKey

    for (const message of this.messageQueue) {
      this.postMessage(message.action as ComponentAction, message.data, message.callback)
    }

    this.messageQueue = []

    Logger.info('Data passed to onReady:', data)

    // After activateThemes is done, we want to send a message with the ThemesActivated action.
    this.postMessage(ComponentAction.ThemesActivated, {})

    if (this.params.onReady) {
      this.params.onReady()
    }
  }

  /** Returns a promise only when there is locale work to wait for. */
  private notifyLocaleChange(locale: string): Promise<unknown> | undefined {
    if (locale === this.component.locale) {
      return
    }

    this.component.locale = locale
    if (this.localization || this.params.onLocaleChange) {
      return Promise.all([this.localization?.activate(locale), this.notifyLocaleCallback(locale)])
    }
  }

  private async notifyLocaleCallback(locale: string): Promise<void> {
    if (!this.params.onLocaleChange) {
      return
    }

    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const callback = this.params.onLocaleChange(locale)
      const deadline = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Locale callback timed out')), LOCALE_CHANGE_TIMEOUT_MS)
      })
      await Promise.race([callback, deadline])
    } catch (error) {
      Logger.error(`Unable to finish locale setup for '${locale}'`, error)
    } finally {
      clearTimeout(timeout)
    }
  }

  /**
   * Gets the component UUID.
   */
  public getSelfComponentUUID(): string | undefined {
    return this.component.uuid
  }

  /**
   * Checks if the component is running in a Desktop application.
   */
  public isRunningInDesktopApplication(): boolean {
    return this.component.environment === environmentToString(Environment.Desktop)
  }

  /**
   * Checks if the component is running in a Mobile application.
   */
  public isRunningInMobileApplication(): boolean {
    return this.component.environment === environmentToString(Environment.Mobile)
  }

  /**
   * Gets the component's data value for the specified key.
   * @param key The key for the data object.
   * @returns `undefined` if the value for the key does not exist. Returns the stored value otherwise.
   */
  public getComponentDataValueForKey(key: string): any {
    if (!this.component.data) {
      return
    }
    return this.component.data[key]
  }

  /**
   * Sets the component's data value for the specified key.
   * @param key The key for the data object.
   * @param value The value to store under the specified key.
   */
  public setComponentDataValueForKey(key: string, value: any): void {
    if (!this.component.data) {
      throw new Error('The component has not been initialized.')
    }
    if (!key || (key && key.length === 0)) {
      throw new Error('The key for the data value should be a valid string.')
    }
    this.component.data = {
      ...this.component.data,
      [key]: value,
    }
    this.postMessage(ComponentAction.SetComponentData, {
      componentData: this.component.data,
    })
  }

  /**
   * Clears the component's data object.
   */
  public clearComponentData(): void {
    this.component.data = {}
    this.postMessage(ComponentAction.SetComponentData, {
      componentData: this.component.data,
    })
  }

  private postMessage(action: ComponentAction, data: MessageData, callback?: (...params: any) => void) {
    /**
     * If the sessionKey is not set, we push the message to queue
     * that will be processed later on.
     */
    if (!this.component.sessionKey) {
      this.messageQueue.push({
        action,
        data,
        api: MessagePayloadApi.Component,
        callback: callback,
      })
      return
    }

    if (action === ComponentAction.SaveItems) {
      data.height = this.params.handleRequestForContentHeight()
    }

    const message = {
      action,
      data,
      messageId: this.generateUUID(),
      sessionKey: this.component.sessionKey,
      api: MessagePayloadApi.Component,
    }

    const sentMessage = JSON.parse(JSON.stringify(message))
    sentMessage.callback = callback
    this.sentMessages.push(sentMessage)

    let postMessagePayload

    // Mobile (React Native) requires a string for the postMessage API.
    if (this.isRunningInMobileApplication()) {
      postMessagePayload = JSON.stringify(message)
    } else {
      postMessagePayload = message
    }

    Logger.info('Posting message:', postMessagePayload)
    const targetOrigin = this.component.origin && this.component.origin !== 'null' ? this.component.origin : '*'
    this.contentWindow.parent.postMessage(postMessagePayload, targetOrigin)
  }

  private activateThemes(incomingUrls: string[] = []) {
    if (!this.component.acceptsThemes) {
      return
    }

    Logger.info('Incoming themes:', incomingUrls)

    const { activeThemes } = this.component

    if (activeThemes && activeThemes.sort().toString() == incomingUrls.sort().toString()) {
      // Incoming theme URLs are same as active, do nothing.
      return
    }

    let themesToActivate = incomingUrls
    const themesToDeactivate = []

    for (const activeUrl of activeThemes) {
      if (!incomingUrls.includes(activeUrl)) {
        // Active not present in incoming, deactivate it.
        themesToDeactivate.push(activeUrl)
      } else {
        // Already present in active themes, remove it from themesToActivate.
        themesToActivate = themesToActivate.filter((candidate) => {
          return candidate !== activeUrl
        })
      }
    }

    Logger.info('Deactivating themes:', themesToDeactivate)
    Logger.info('Activating themes:', themesToActivate)

    for (const themeUrl of themesToDeactivate) {
      this.deactivateTheme(themeUrl)
    }

    this.component.activeThemes = incomingUrls

    for (const themeUrl of themesToActivate) {
      if (!themeUrl) {
        continue
      }

      const link = this.contentWindow.document.createElement('link')
      link.id = btoa(themeUrl)
      link.href = themeUrl
      link.type = 'text/css'
      link.rel = 'stylesheet'
      link.media = 'screen,print'
      link.className = 'custom-theme'
      this.contentWindow.document.getElementsByTagName('head')[0].appendChild(link)
    }

    this.params.onThemesChange && this.params.onThemesChange()
  }

  private themeElementForUrl(themeUrl: string) {
    const elements = Array.from(this.contentWindow.document.getElementsByClassName('custom-theme')).slice()
    return elements.find((element) => {
      // We used to search here by `href`, but on desktop, with local file:// urls, that didn't work for some reason.
      return element.id == btoa(themeUrl)
    })
  }

  private deactivateTheme(themeUrl: string) {
    const element = this.themeElementForUrl(themeUrl)
    if (element && element.parentNode) {
      element.setAttribute('disabled', 'true')
      element.parentNode.removeChild(element)
    }
  }

  private generateUUID() {
    return generateUuid()
  }

  /**
   * Gets the current platform where the component is running.
   */
  public get platform(): string | undefined {
    return this.component.platform
  }

  /**
   * Gets the current environment where the component is running.
   */
  public get environment(): string | undefined {
    return this.component.environment
  }

  /**
   * Gets the current locale supplied by the host application.
   */
  public get locale(): string | undefined {
    return this.component.locale
  }

  /**
   * Streams a collection of Items, filtered by content type.
   * New items are passed to the callback as they come.
   * @param contentTypes A collection of Content Types.
   * @param callback A callback to process the streamed items.
   */
  public streamItems(contentTypes: ContentType[], callback: (data: any) => void): void {
    this.postMessage(ComponentAction.StreamItems, { content_types: contentTypes }, (data: any) => {
      callback(data.items)
    })
  }

  /**
   * Streams the current Item in context.
   * @param callback A callback to process the streamed item.
   */
  public streamContextItem(callback: (data: any) => void): void {
    this.postMessage(ComponentAction.StreamContextItem, {}, (data) => {
      const { item } = data
      /**
       * If this is a new context item than the context item the component was currently entertaining,
       * we want to immediately commit any pending saves, because if you send the new context item to the
       * component before it has commited its presave, it will end up first replacing the UI with new context item,
       * and when the debouncer executes to read the component UI, it will be reading the new UI for the previous item.
       */
      const isNewItem = !this.lastStreamedItem || this.lastStreamedItem.uuid !== item.uuid

      if (isNewItem && this.pendingSaveTimeout) {
        clearTimeout(this.pendingSaveTimeout)
        this.performSavingOfItems(this.pendingSaveParams)
        this.pendingSaveTimeout = undefined
        this.pendingSaveParams = undefined
      }

      this.lastStreamedItem = item
      callback(this.lastStreamedItem)
    })
  }

  /**
   * Creates and stores an Item in the item store.
   * @param item The Item's payload content.
   * @param callback The callback to process the created Item.
   */
  public createItem(item: DecryptedTransferPayload, callback: (data: any) => void): void {
    this.postMessage(ComponentAction.CreateItem, { item: this.jsonObjectForItem(item) }, (data: any) => {
      let { item } = data
      /**
       * A previous version of the SN app had an issue where the item in the reply to ComponentActions.CreateItems
       * would be nested inside "items" and not "item". So handle both cases here.
       */
      if (!item && data.items && data.items.length > 0) {
        item = data.items[0]
      }

      callback && callback(item)
    })
  }

  /**
   * Creates and stores a collection of Items in the item store.
   * @param items The Item(s) payload collection.
   * @param callback The callback to process the created Item(s).
   */
  public createItems(items: DecryptedTransferPayload[], callback: (data: any) => void): void {
    const mapped = items.map((item) => this.jsonObjectForItem(item))
    this.postMessage(ComponentAction.CreateItems, { items: mapped }, (data: any) => {
      callback && callback(data.items)
    })
  }

  /**
   * Deletes an Item from the item store.
   * @param item The Item to delete.
   * @param callback The callback with the result of the operation.
   */
  public deleteItem(item: DecryptedTransferPayload, callback: (data: OutgoingItemMessagePayload) => void): void {
    this.deleteItems([item], callback)
  }

  /**
   * Deletes a collection of Items from the item store.
   * @param items The Item(s) to delete.
   * @param callback The callback with the result of the operation.
   */
  public deleteItems(items: DecryptedTransferPayload[], callback: (data: OutgoingItemMessagePayload) => void): void {
    const params = {
      items: items.map((item) => {
        return this.jsonObjectForItem(item)
      }),
    }
    this.postMessage(ComponentAction.DeleteItems, params, (data) => {
      callback && callback(data)
    })
  }

  /**
   * Performs a custom action to the component manager.
   * @param action
   * @param data
   * @param callback The callback with the result of the operation.
   */
  public sendCustomEvent(action: ComponentAction, data: any, callback?: (data: any) => void): void {
    this.postMessage(action, data, (data: any) => {
      callback && callback(data)
    })
  }

  /**
   * Saves an existing Item in the item store.
   * @param item An existing Item to be saved.
   * @param callback
   * @param skipDebouncer
   */
  public saveItem(item: DecryptedTransferPayload, callback?: () => void, skipDebouncer = false): void {
    this.saveItems([item], callback, skipDebouncer)
  }

  /**
   * Runs a callback before saving an Item.
   * @param item An existing Item to be saved.
   * @param presave Allows clients to perform any actions last second before the save actually occurs (like setting previews).
   * Saves debounce by default, so if a client needs to compute a property on an item before saving, it's best to
   * hook into the debounce cycle so that clients don't have to implement their own debouncing.
   * @param callback
   */
  public saveItemWithPresave<C extends ItemContent = ItemContent>(
    item: DecryptedTransferPayload<C>,
    presave: any,
    callback?: () => void,
  ): void {
    this.saveItemsWithPresave([item], presave, callback)
  }

  /**
   * Runs a callback before saving a collection of Items.
   * @param items A collection of existing Items to be saved.
   * @param presave Allows clients to perform any actions last second before the save actually occurs (like setting previews).
   * Saves debounce by default, so if a client needs to compute a property on an item before saving, it's best to
   * hook into the debounce cycle so that clients don't have to implement their own debouncing.
   * @param callback
   */
  public saveItemsWithPresave(items: DecryptedTransferPayload[], presave: any, callback?: () => void): void {
    this.saveItems(items, callback, false, presave)
  }

  private performSavingOfItems({
    items,
    presave,
    callback,
  }: {
    items: DecryptedTransferPayload[]
    presave: () => void
    callback?: () => void
  }) {
    const ConcernIntervalMS = 5000
    const concernTimeout = setTimeout(() => {
      this.concernTimeouts.forEach((timeout) => clearTimeout(timeout))
      alert(
        c('Plugins.ComponentRelay.Error')
          .t`This editor is unable to communicate with Standard Notes. Your changes may not be saved. Please backup your changes, then restart the application and try again.`,
      )
    }, ConcernIntervalMS)

    this.concernTimeouts.push(concernTimeout)

    /**
     * Presave block allows client to gain the benefit of performing something in the debounce cycle.
     */
    presave && presave()

    const mappedItems = []
    for (const item of items) {
      mappedItems.push(this.jsonObjectForItem(item))
    }

    const wrappedCallback = () => {
      this.concernTimeouts.forEach((timeout) => clearTimeout(timeout))
      callback?.()
    }

    this.postMessage(ComponentAction.SaveItems, { items: mappedItems }, wrappedCallback)
  }

  /**
   * Saves a collection of existing Items.
   * @param items The items to be saved.
   * @param callback
   * @param skipDebouncer Allows saves to go through right away rather than waiting for timeout.
   * This should be used when saving items via other means besides keystrokes.
   * @param presave
   */
  public saveItems(
    items: DecryptedTransferPayload[],
    callback?: () => void,
    skipDebouncer = false,
    presave?: any,
  ): void {
    /**
     * We need to make sure that when we clear a pending save timeout,
     * we carry over those pending items into the new save.
     */
    if (!this.pendingSaveItems) {
      this.pendingSaveItems = []
    }

    if (this.options.coallesedSaving && !skipDebouncer) {
      if (this.pendingSaveTimeout) {
        clearTimeout(this.pendingSaveTimeout)
      }

      const incomingIds = items.map((item) => item.uuid)
      /**
       * Replace any existing save items with incoming values.
       * Only keep items here who are not in incomingIds.
       */
      const preexistingItems = this.pendingSaveItems.filter((item) => {
        return !incomingIds.includes(item.uuid)
      })

      // Add new items, now that we've made sure it's cleared of incoming items.
      this.pendingSaveItems = preexistingItems.concat(items)

      // We'll potentially need to commit early if stream-context-item message comes in.
      this.pendingSaveParams = {
        items: this.pendingSaveItems,
        presave,
        callback,
      }

      this.pendingSaveTimeout = setTimeout(() => {
        this.performSavingOfItems(this.pendingSaveParams)
        this.pendingSaveItems = []
        this.pendingSaveTimeout = undefined
        this.pendingSaveParams = null
      }, this.options.coallesedSavingDelay)
    } else {
      this.performSavingOfItems({ items, presave, callback })
    }
  }

  /**
   * Lets the host remember the caret in this component and restore it when the note is reopened.
   * Registering again replaces the previous handler.
   */
  public registerCaretHandler(handler: CaretHandler): CaretRegistration {
    this.caretTracker?.dispose()

    const tracker = new CaretTracker(
      this.contentWindow,
      handler,
      (caretOffset) => {
        const data: CaretMessageData = { caretOffset }
        this.postMessage(ComponentAction.CaretOffset, data)
      },
      this.caretRestoration,
      this.caretTrackingEnabled,
    )
    this.caretTracker = tracker

    return {
      notifyTextLoaded: () => {
        if (tracker.notifyTextLoaded() && this.caretTracker === tracker) {
          this.caretRestoration = undefined
        }
      },
    }
  }

  /**
   * Lets the host show its "scroll to bottom" button for this component and scroll it on request.
   * Registering again replaces the previous container.
   * @param element The element that scrolls the note's content.
   */
  public registerScrollContainer(
    element: HTMLElement,
    options: ScrollContainerOptions = {},
  ): ScrollContainerRegistration {
    this.scrollContainer?.dispose()
    this.scrollContainer = undefined

    const registration = { element, options }
    this.scrollContainerRegistration = registration
    this.activateScrollContainer()

    return {
      notifyContentChange: () => {
        if (this.scrollContainerRegistration === registration) {
          this.scrollContainer?.refresh()
        }
      },
    }
  }

  /** Old hosts omit the capability flag, so registration stays inert until support is explicit. */
  private activateScrollContainer(): void {
    if (!this.component.hostHandlesScrollToEndShortcut || !this.scrollContainerRegistration || this.scrollContainer) {
      return
    }

    const registration = this.scrollContainerRegistration
    const { element, options } = registration
    this.scrollContainer = new ScrollContainer(element, options, (state) => {
      if (this.scrollContainerRegistration !== registration) {
        return
      }

      // MessageData from the pinned snjs predates the scroll state fields
      this.postMessage(ComponentAction.ScrollState, state as unknown as MessageData)
    })
  }

  /**
   * Sets a new container size for the current component.
   * @param width The new width.
   * @param height The new height.
   */
  public setSize(width: string | number, height: string | number): void {
    this.postMessage(ComponentAction.SetSize, {
      type: 'container',
      width,
      height,
    })
  }

  /**
   * Sends the Click mouse event to the Standard Notes parent application.
   */
  private mouseClickEvent(): void {
    this.postMessage(ComponentAction.Click, {})
  }

  private jsonObjectForItem(item: DecryptedItem | DecryptedTransferPayload) {
    const copy = Object.assign({}, item) as any
    copy.children = null
    copy.parent = null
    return copy
  }

  /**
   * Gets the Item's appData value for the specified key.
   * Uses the default domain (org.standardnotes.sn).
   * This function is used with Items returned from streamContextItem() and streamItems()
   * @param item The Item to get the appData value from.
   * @param key The key to get the value from.
   */
  public getItemAppDataValue(item: OutgoingItemMessagePayload | undefined, key: AppDataField | string): any {
    const defaultDomain = 'org.standardnotes.sn'
    const domainData = item?.content?.appData?.[defaultDomain]
    return domainData?.[key as AppDataField]
  }
}
