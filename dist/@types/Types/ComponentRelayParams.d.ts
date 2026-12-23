import type { LocalizationOptions } from '../Localization';
import { ComponentRelayOptions } from './ComponentRelayOptions';
export declare type ComponentRelayParams = {
    /**
     * Represents the window object that the component is running in.
     */
    targetWindow: Window;
    /**
     * The options to initialize
     */
    options?: ComponentRelayOptions;
    /**
     * A callback that is executed after the component has been registered.
     */
    onReady?: () => void;
    /**
     * A callback that is executed after themes have been changed.
     */
    onThemesChange?: () => void;
    /** Opts the editor into loading and applying catalogs using its own ttag instance. */
    localization?: LocalizationOptions;
    /**
     * A callback that is executed after the host locale has been received, independently of catalog loading.
     * During registration, the relay waits up to five seconds for this callback before continuing.
     * A callback failure does not prevent the component from becoming ready.
     */
    onLocaleChange?: (locale: string) => void | Promise<void>;
    handleRequestForContentHeight: () => number | undefined;
};
