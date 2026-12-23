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
  private readonly loadedLocales = new Set<string>()
  private readonly runtimes: LocalizationOptions['ttag'][]
  private request?: AbortController
  private readonly catalogsBaseUrl: string

  constructor(private readonly targetWindow: Window, private readonly options: LocalizationOptions) {
    this.catalogsBaseUrl = (options.catalogsBaseUrl ?? 'dist/locales').replace(/\/+$/, '')
    // The relay can be bundled separately; keep its own messages in the same locale as the editor.
    this.runtimes = [options.ttag]
    if (options.ttag.useLocale !== relayTtag.useLocale) {
      this.runtimes.push(relayTtag)
    }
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

    let activeLocale = DEFAULT_LOCALE
    try {
      if (locale !== DEFAULT_LOCALE && !this.loadedLocales.has(locale)) {
        if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(locale)) {
          throw new Error('Invalid locale identifier')
        }

        const catalog = await this.loadCatalog(locale, request)
        if (this.request !== request) {
          return
        }

        this.runtimes.forEach((ttag) => ttag.addLocale(locale, catalog))
        this.loadedLocales.add(locale)
      }

      activeLocale = locale
    } catch (error) {
      if (this.request === request) {
        Logger.error(`Unable to load locale '${locale}', falling back to ${DEFAULT_LOCALE}`, error)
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
    const url = `${this.catalogsBaseUrl}/${locale}.json`
    const { signal } = request
    const timeout = setTimeout(() => request.abort(), LOCALE_CHANGE_TIMEOUT_MS)

    let cancel!: () => void
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(new Error('Locale catalog request aborted'))
      signal.addEventListener('abort', cancel, { once: true })
    })

    try {
      const catalog = this.targetWindow.fetch(url, { signal }).then((response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        return response.json() as Promise<LocaleData>
      })
      return await Promise.race([catalog, aborted])
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
    }
  }
}
