import { addLocale, c, setDefaultLang, useLocale } from 'ttag'
import ComponentRelay, { LocalizationOptions } from '../lib/ComponentRelay'
import { ComponentAction } from '../lib/Types/ComponentAction'

describe('Component Relay locale registration', () => {
  let relay: ComponentRelay
  let postMessage: jest.SpyInstance
  let logError: jest.SpyInstance

  beforeEach(() => {
    postMessage = jest.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined)
    logError = jest.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    relay.deinit()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  function register(onLocaleChange?: (locale: string) => void | Promise<void>, localization?: LocalizationOptions) {
    let markReady!: () => void
    const ready = new Promise<void>((resolve) => {
      markReady = resolve
    })
    const onReady = jest.fn(markReady)

    relay = new ComponentRelay({
      targetWindow: window,
      handleRequestForContentHeight: () => undefined,
      onLocaleChange,
      localization,
      onReady,
    })
    relay.streamContextItem(jest.fn())
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        data: {
          action: ComponentAction.ComponentRegistered,
          sessionKey: 'locale-test',
          data: { locale: 'pt_BR' },
        },
      }),
    )

    return { onReady, ready }
  }

  function expectRegistrationFinished() {
    expect(postMessage.mock.calls.map(([message]) => message.action)).toEqual([
      ComponentAction.StreamContextItem,
      ComponentAction.ThemesActivated,
    ])
  }

  it('waits for a successful initial catalog load before requesting the note', async () => {
    let finish!: () => void
    const catalog = new Promise<void>((resolve) => {
      finish = resolve
    })
    const onLocaleChange = jest.fn(() => catalog)
    const { onReady, ready } = register(onLocaleChange)

    expect(onLocaleChange).toHaveBeenCalledWith('pt_BR')
    expect(onReady).not.toHaveBeenCalled()
    expect(postMessage).not.toHaveBeenCalled()

    finish()
    await ready

    expectRegistrationFinished()
    expect(logError).not.toHaveBeenCalled()
  })

  it('finishes registration if the locale callback rejects', async () => {
    const error = new Error('Catalog unavailable')
    const { ready } = register(() => Promise.reject(error))

    await ready

    expectRegistrationFinished()
    expect(logError).toHaveBeenCalledWith("Unable to finish locale setup for 'pt_BR'", error)
  })

  it('finishes registration after five seconds even if the locale callback never settles', async () => {
    jest.useFakeTimers()
    const { onReady, ready } = register(() => new Promise<void>(() => undefined))

    jest.advanceTimersByTime(4999)
    expect(onReady).not.toHaveBeenCalled()
    expect(postMessage).not.toHaveBeenCalled()

    jest.advanceTimersByTime(1)
    await ready

    expectRegistrationFinished()
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith(
      "Unable to finish locale setup for 'pt_BR'",
      new Error('Locale callback timed out'),
    )
  })

  it('applies catalogs through the real relay messages at startup and while mounted', async () => {
    const originalFetch = window.fetch
    const onLocaleApplied = jest.fn()
    window.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        headers: { language: 'pt_BR', 'plural-forms': 'nplurals=2; plural=(n > 1);' },
        contexts: { 'Test.Label': { Language: ['Idioma'] } },
      }),
    })

    try {
      const { ready, onReady } = register(undefined, {
        ttag: { addLocale, setDefaultLang, useLocale },
        onLocaleApplied,
      })
      await ready

      expect(window.fetch).toHaveBeenCalledWith('dist/locales/pt_BR.json', expect.anything())
      expect(c('Test.Label').t`Language`).toBe('Idioma')
      expectRegistrationFinished()

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: { action: ComponentAction.LocaleChanged, data: { locale: 'en_US' } },
        }),
      )

      expect(c('Test.Label').t`Language`).toBe('Language')
      expect(onLocaleApplied.mock.calls).toEqual([['pt_BR'], ['en_US']])
      expect(onReady).toHaveBeenCalledTimes(1)
    } finally {
      window.fetch = originalFetch
    }
  })
})
