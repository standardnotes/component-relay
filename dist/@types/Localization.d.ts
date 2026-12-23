export declare const DEFAULT_LOCALE = "en_US";
export declare const LOCALE_CHANGE_TIMEOUT_MS = 5000;
export declare type LocalizationOptions = {
    /** Pass the same ttag module instance the editor uses to translate its UI. */
    ttag: Pick<typeof import('ttag'), 'setDefaultLang' | 'addLocale' | 'useLocale'>;
    /** Directory containing ttag JSON catalogs, relative to the editor document. Defaults to dist/locales. */
    catalogsBaseUrl?: string;
    /** Called after a locale is active, including when falling back to English. */
    onLocaleApplied?: (locale: string) => void;
};
export declare class Localization {
    private readonly targetWindow;
    private readonly options;
    private readonly loadedLocales;
    private readonly runtimes;
    private request?;
    private readonly catalogsBaseUrl;
    constructor(targetWindow: Window, options: LocalizationOptions);
    dispose(): void;
    activate(locale: string): Promise<void>;
    private loadCatalog;
}
