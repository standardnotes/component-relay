import { addLocale, c, setDefaultLang, useLocale } from 'ttag'
import ComponentRelay from '../lib/ComponentRelay'
import { ComponentAction } from '../lib/Types/ComponentAction'
import { ComponentRelayParams } from '../lib/Types/ComponentRelayParams'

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
    jest.restoreAllMocks()
  })

  const send = (action: ComponentAction, data: unknown) =>
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        data: { action, sessionKey: 'locale-test', data },
      }),
    )

  function register(params: Partial<ComponentRelayParams>, locale?: string) {
    const onReady = jest.fn()
    relay = new ComponentRelay({
      targetWindow: window,
      handleRequestForContentHeight: () => undefined,
      onReady,
      ...params,
    })
    relay.streamContextItem(jest.fn())
    send(ComponentAction.ComponentRegistered, { locale })

    return onReady
  }

  function expectRegistrationFinished(onReady: jest.Mock) {
    expect(postMessage.mock.calls.map(([message]) => message.action)).toEqual([
      ComponentAction.StreamContextItem,
      ComponentAction.ThemesActivated,
    ])
    expect(onReady).toHaveBeenCalledTimes(1)
  }

  const flushPromises = () => new Promise((resolve) => setTimeout(resolve))

  it('requests the note without waiting for the locale callback', () => {
    const onLocaleChange = jest.fn(() => new Promise<void>(() => undefined))
    const onReady = register({ onLocaleChange }, 'pt_BR')

    expect(onLocaleChange).toHaveBeenCalledWith('pt_BR')
    expectRegistrationFinished(onReady)
  })

  it('provides the default locale before the component is ready when the host omits it', () => {
    const onLocaleChange = jest.fn()
    const onReady = jest.fn(() => expect(relay.locale).toBe('en_US'))
    register({ onLocaleChange, onReady })

    expect(onLocaleChange).toHaveBeenCalledWith('en_US')
    expectRegistrationFinished(onReady)
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('Catalog unavailable'))],
    [
      'throws',
      () => {
        throw new Error('Catalog unavailable')
      },
    ],
  ])('finishes registration if the locale callback %s', async (_, onLocaleChange) => {
    const onReady = register({ onLocaleChange }, 'pt_BR')
    expectRegistrationFinished(onReady)

    await flushPromises()
    expect(logError).toHaveBeenCalledWith(
      "Unable to finish locale setup for 'pt_BR'",
      new Error('Catalog unavailable'),
    )
  })

  it('requests the note before the catalog loads, then applies translations at startup and while mounted', async () => {
    const originalFetch = window.fetch
    let finish!: (response: unknown) => void
    window.fetch = jest.fn(() => new Promise((resolve) => (finish = resolve))) as unknown as typeof window.fetch
    const onLocaleApplied = jest.fn()

    try {
      const onReady = register(
        { localization: { ttag: { addLocale, setDefaultLang, useLocale }, onLocaleApplied } },
        'pt_BR',
      )

      expect(window.fetch).toHaveBeenCalledWith('dist/locales/pt_BR.json', expect.anything())
      expectRegistrationFinished(onReady)
      expect(onLocaleApplied).not.toHaveBeenCalled()

      finish({
        ok: true,
        json: async () => ({
          headers: { language: 'pt_BR', 'plural-forms': 'nplurals=2; plural=(n > 1);' },
          contexts: { 'Test.Label': { Language: ['Idioma'] } },
        }),
      })
      await flushPromises()
      expect(c('Test.Label').t`Language`).toBe('Idioma')

      send(ComponentAction.LocaleChanged, { locale: 'en_US' })
      expect(c('Test.Label').t`Language`).toBe('Language')
      expect(onLocaleApplied.mock.calls).toEqual([['pt_BR'], ['en_US']])
      expectRegistrationFinished(onReady)
    } finally {
      window.fetch = originalFetch
    }
  })
})
