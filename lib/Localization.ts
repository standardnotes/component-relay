import * as relayTtag from 'ttag'
import type { LocaleData } from 'ttag'
import Logger from './Logger'

export const DEFAULT_LOCALE = 'en_US'
export const LOCALE_CHANGE_TIMEOUT_MS = 5000

export type LocalizationOptions = {
  /** Pass the same ttag module instance the editor uses to translate its UI. */
  ttag: Pick<typeof import('ttag'), 'setDefaultLang' | 'addLocale' | 'useLocale'>
  /** Directory containing ttag JSON catalogs, relative to the editor document. Defaults to dist/locales. */
  catalogsBaseUrl?: string
  /** Called after a locale is active, including when falling back to English. */
  onLocaleApplied?: (locale: string) => void
}

export class Localization {
  private readonly loadedLocales = new Set<string>([DEFAULT_LOCALE])
  private readonly runtimes: LocalizationOptions['ttag'][]
  private request?: AbortController
  private readonly catalogsBaseUrl: string

  constructor(private readonly targetWindow: Window, private readonly options: LocalizationOptions) {
    this.catalogsBaseUrl = (options.catalogsBaseUrl ?? 'dist/locales').replace(/\/+$/, '')
    // The relay bundles its own copy of ttag; keep its messages in the same locale as the editor.
    this.runtimes = [options.ttag, relayTtag]
    this.runtimes.forEach((ttag) => ttag.setDefaultLang(DEFAULT_LOCALE))
  }

  public dispose(): void {
    const request = this.request
    this.request = undefined
    request?.abort()
  }

  public async activate(locale: string): Promise<void> {
    this.dispose()
    const request = new AbortController()
    this.request = request

    let activeLocale = locale
    if (!this.loadedLocales.has(locale)) {
      try {
        const catalog = await this.loadCatalog(locale, request)
        this.runtimes.forEach((ttag) => ttag.addLocale(locale, catalog))
        this.loadedLocales.add(locale)
      } catch (error) {
        activeLocale = DEFAULT_LOCALE
        if (this.request === request) {
          Logger.error(`Unable to load locale '${locale}', falling back to ${DEFAULT_LOCALE}`, error)
        }
      }
    }

    if (this.request !== request) {
      return
    }

    this.request = undefined
    try {
      this.runtimes.forEach((ttag) => ttag.useLocale(activeLocale))
      this.targetWindow.document.documentElement.lang = activeLocale.replace(/_/g, '-')
      this.options.onLocaleApplied?.(activeLocale)
    } catch (error) {
      Logger.error(`Unable to apply locale '${activeLocale}'`, error)
    }
  }

  private async loadCatalog(locale: string, request: AbortController): Promise<LocaleData> {
    if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(locale)) {
      throw new Error('Invalid locale identifier')
    }

    const url = `${this.catalogsBaseUrl}/${locale}.json`
    const catalogUrl = new URL(url, this.targetWindow.document.baseURI)
    // Android WebView supports local assets through XMLHttpRequest but not fetch.
    if (catalogUrl.protocol === 'file:') {
      return loadFileCatalog(catalogUrl.href)
    }

    const timeout = setTimeout(() => request.abort(), LOCALE_CHANGE_TIMEOUT_MS)
    try {
      const response = await this.targetWindow.fetch(url, { signal: request.signal })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      return await response.json()
    } finally {
      clearTimeout(timeout)
    }
  }
}

async function loadFileCatalog(url: string): Promise<LocaleData> {
  const text = await new Promise<string>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', url, true)
    request.responseType = 'text'
    request.onload = () => {
      const ok = request.status === 0 || (request.status >= 200 && request.status < 300)
      if (!ok) {
        reject(new Error(`Failed to load ${url}: HTTP ${request.status}`))
        return
      }
      resolve(request.responseText)
    }
    request.onerror = () => reject(new Error(`Failed to load ${url}`))
    request.send()
  })
  return JSON.parse(text)
}
