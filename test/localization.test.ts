import { c, addLocale, setDefaultLang, useLocale } from 'ttag'
import { Localization, LOCALE_CHANGE_TIMEOUT_MS } from '../lib/Localization'

describe('Component Relay catalog loading', () => {
  const message = () => c('Test.Label').t`Language`
  const ttag = { addLocale, setDefaultLang, useLocale }
  const onLocaleApplied = jest.fn()
  const fetch = jest.fn()
  const localeDocument = document.implementation.createHTMLDocument()
  let localization: Localization

  const portugueseCatalog = {
    headers: { language: 'pt_BR', 'plural-forms': 'nplurals=2; plural=(n > 1);' },
    contexts: { 'Test.Label': { Language: ['Idioma'] } },
  }
  const catalogResponse = () => ({ ok: true, json: async () => portugueseCatalog })
  /** Like a real fetch, stays pending until its signal is aborted. */
  const pendingUntilAborted = (_url: string, { signal }: { signal: AbortSignal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted'))))

  beforeEach(() => {
    fetch.mockReset()
    onLocaleApplied.mockClear()
    useLocale('en_US')
    localeDocument.head.innerHTML = '<base href="https://example.com/editor/index.html">'
    localization = new Localization({ fetch, document: localeDocument } as unknown as Window, {
      ttag,
      catalogsBaseUrl: 'locales/',
      onLocaleApplied,
    })
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    localization.dispose()
    jest.useRealTimers()
    jest.restoreAllMocks()
    useLocale('en_US')
  })

  it('updates the caller’s ttag instance and caches successful catalogs', async () => {
    fetch.mockResolvedValue(catalogResponse())
    await localization.activate('pt_BR')
    expect(message()).toBe('Idioma')
    expect(localeDocument.documentElement.lang).toBe('pt-BR')
    expect(onLocaleApplied).toHaveBeenLastCalledWith('pt_BR')
    expect(fetch).toHaveBeenCalledWith('locales/pt_BR.json', expect.objectContaining({ signal: expect.anything() }))

    await localization.activate('en_US')
    expect(message()).toBe('Language')
    await localization.activate('pt_BR')
    expect(message()).toBe('Idioma')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses fetch for editors served by the desktop extensions server', async () => {
    localeDocument.head.innerHTML = '<base href="http://127.0.0.1:45653/components/editor/dist/index.html">'
    fetch.mockResolvedValue(catalogResponse())
    await localization.activate('pt_BR')

    expect(fetch).toHaveBeenCalledWith('locales/pt_BR.json', expect.anything())
    expect(message()).toBe('Idioma')
  })

  describe('file-based WebViews', () => {
    const editorPath = 'file:///android_asset/Web.bundle/src/web-src/components/assets/editor/dist/'
    let xhr: XMLHttpRequest

    beforeEach(() => {
      localeDocument.head.innerHTML = `<base href="${editorPath}index.html">`
      xhr = new XMLHttpRequest()
      jest.spyOn(xhr, 'open').mockImplementation(() => undefined)
      jest.spyOn(xhr, 'send').mockImplementation(() => undefined)
      jest.spyOn(window, 'XMLHttpRequest').mockImplementation(() => xhr)
    })

    it.each([0, 200])('loads the catalog relative to the editor with status %i', async (status) => {
      jest.spyOn(xhr, 'status', 'get').mockReturnValue(status)
      jest.spyOn(xhr, 'responseText', 'get').mockReturnValue(JSON.stringify(portugueseCatalog))
      const activation = localization.activate('pt_BR')
      expect(xhr.open).toHaveBeenCalledWith('GET', `${editorPath}locales/pt_BR.json`, true)
      expect(xhr.send).toHaveBeenCalledTimes(1)
      expect(fetch).not.toHaveBeenCalled()
      xhr.dispatchEvent(new Event('load'))
      await activation

      expect(message()).toBe('Idioma')
      expect(onLocaleApplied).toHaveBeenCalledWith('pt_BR')
    })

    it.each([
      ['invalid JSON', 'load', 0, 'not JSON'],
      ['a failed read', 'error', 0, ''],
      ['an unsuccessful status', 'load', 404, JSON.stringify(portugueseCatalog)],
    ] as const)('falls back to English for %s', async (_, event, status, text) => {
      jest.spyOn(xhr, 'status', 'get').mockReturnValue(status)
      jest.spyOn(xhr, 'responseText', 'get').mockReturnValue(text)
      const activation = localization.activate('pt_BR')
      expect(xhr.send).toHaveBeenCalledTimes(1)
      xhr.dispatchEvent(new Event(event))
      await activation

      expect(onLocaleApplied).toHaveBeenCalledWith('en_US')
    })

    it('ignores a file that finishes loading after switching back to English', async () => {
      jest.spyOn(xhr, 'responseText', 'get').mockReturnValue(JSON.stringify(portugueseCatalog))
      const activation = localization.activate('pt_BR')
      await localization.activate('en_US')
      xhr.dispatchEvent(new Event('load'))
      await activation

      expect(message()).toBe('Language')
      expect(onLocaleApplied.mock.calls).toEqual([['en_US']])
    })
  })

  it('updates the relay’s translations even when the editor uses a separately bundled copy of ttag', async () => {
    const editorTtag = { addLocale: jest.fn(), setDefaultLang: jest.fn(), useLocale: jest.fn() }
    localization = new Localization({ fetch, document: localeDocument } as unknown as Window, { ttag: editorTtag })
    fetch.mockResolvedValue(catalogResponse())

    await localization.activate('pt_BR')

    expect(editorTtag.setDefaultLang).toHaveBeenCalledWith('en_US')
    expect(editorTtag.addLocale).toHaveBeenCalledWith('pt_BR', portugueseCatalog)
    expect(editorTtag.useLocale).toHaveBeenCalledWith('pt_BR')
    expect(message()).toBe('Idioma')
  })

  it('ignores a slow catalog when the host changes back to English', async () => {
    let finish!: (response: ReturnType<typeof catalogResponse>) => void
    fetch.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )

    const first = localization.activate('pt_BR')
    await localization.activate('en_US')
    finish(catalogResponse())
    await first

    expect(message()).toBe('Language')
    expect(localeDocument.documentElement.lang).toBe('en-US')
    expect(onLocaleApplied.mock.calls).toEqual([['en_US']])
  })

  it('uses the source locale for a missing catalog and can try it again', async () => {
    fetch.mockResolvedValueOnce({ ok: false, status: 404 }).mockResolvedValueOnce(catalogResponse())
    await localization.activate('pt_BR')
    expect(onLocaleApplied).toHaveBeenLastCalledWith('en_US')
    expect(message()).toBe('Language')

    await localization.activate('pt_BR')
    expect(onLocaleApplied).toHaveBeenLastCalledWith('pt_BR')
    expect(message()).toBe('Idioma')
  })

  it('falls back even if the request never settles', async () => {
    jest.useFakeTimers()
    fetch.mockImplementation(pendingUntilAborted)
    const activation = localization.activate('pt_BR')

    jest.advanceTimersByTime(LOCALE_CHANGE_TIMEOUT_MS)
    await activation

    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(onLocaleApplied).toHaveBeenLastCalledWith('en_US')
  })

  it('does not apply anything when the editor is disposed during loading', async () => {
    fetch.mockImplementation(pendingUntilAborted)

    const activation = localization.activate('pt_BR')
    localization.dispose()
    await activation

    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(onLocaleApplied).not.toHaveBeenCalled()
  })
})
