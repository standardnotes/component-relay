import type { OutgoingItemMessagePayload, AppDataField, DecryptedTransferPayload, ItemContent, ContentType } from '@standardnotes/snjs';
import { ComponentRelayParams } from './Types/ComponentRelayParams';
import { ComponentAction } from './Types/ComponentAction';
import { CaretHandler, CaretRegistration } from './CaretTracker';
import { createTextareaCaretHandler } from './textareaCaret';
import { createCodeMirrorCaretHandler } from './codeMirrorCaret';
import { ScrollContainerOptions, ScrollContainerRegistration } from './ScrollContainer';
export type { CaretHandler, CaretRegistration } from './CaretTracker';
export type { CodeMirrorEditor } from './codeMirrorCaret';
export type { ScrollContainerOptions, ScrollContainerRegistration } from './ScrollContainer';
export type { LocalizationOptions } from './Localization';
export default class ComponentRelay {
    static createTextareaCaretHandler: typeof createTextareaCaretHandler;
    static createCodeMirrorCaretHandler: typeof createCodeMirrorCaretHandler;
    private contentWindow;
    private component;
    private sentMessages;
    private messageQueue;
    private lastStreamedItem?;
    private pendingSaveItems?;
    private pendingSaveTimeout?;
    private pendingSaveParams?;
    private messageHandler?;
    private keyDownEventListener?;
    private keyUpEventListener?;
    private scrollToEndShortcutListener?;
    private clickEventListener?;
    private concernTimeouts;
    private caretTracker?;
    private caretRestoration?;
    private caretTrackingEnabled;
    private scrollContainer?;
    private scrollContainerRegistration?;
    private options;
    private params;
    private readonly localization?;
    constructor(params: ComponentRelayParams);
    deinit(): void;
    private registerMessageHandler;
    private registerKeyboardEventListeners;
    /** Matches the host's shortcut: Cmd+Down on Mac and Ctrl+End elsewhere, with no other modifiers. Keep in sync with `getKeyboardShortcuts` in the app's ui-services */
    private isScrollToEndShortcut;
    /**
     * Only forward keyboard events involving shortcut modifiers (Ctrl, Shift, Meta, Alt).
     * Plain typing should stay in the editor and not be sent to the parent app.
     */
    private shouldForwardKeyboardEvent;
    private forwardKeyboardEvent;
    private registerMouseEventListeners;
    private handleMessage;
    private onReady;
    private notifyLocaleChange;
    private notifyLocaleCallback;
    /**
     * Gets the component UUID.
     */
    getSelfComponentUUID(): string | undefined;
    /**
     * Checks if the component is running in a Desktop application.
     */
    isRunningInDesktopApplication(): boolean;
    /**
     * Checks if the component is running in a Mobile application.
     */
    isRunningInMobileApplication(): boolean;
    /**
     * Gets the component's data value for the specified key.
     * @param key The key for the data object.
     * @returns `undefined` if the value for the key does not exist. Returns the stored value otherwise.
     */
    getComponentDataValueForKey(key: string): any;
    /**
     * Sets the component's data value for the specified key.
     * @param key The key for the data object.
     * @param value The value to store under the specified key.
     */
    setComponentDataValueForKey(key: string, value: any): void;
    /**
     * Clears the component's data object.
     */
    clearComponentData(): void;
    private postMessage;
    private activateThemes;
    private themeElementForUrl;
    private deactivateTheme;
    private generateUUID;
    /**
     * Gets the current platform where the component is running.
     */
    get platform(): string | undefined;
    /**
     * Gets the current environment where the component is running.
     */
    get environment(): string | undefined;
    /**
     * Gets the current locale supplied by the host application.
     */
    get locale(): string | undefined;
    /**
     * Streams a collection of Items, filtered by content type.
     * New items are passed to the callback as they come.
     * @param contentTypes A collection of Content Types.
     * @param callback A callback to process the streamed items.
     */
    streamItems(contentTypes: ContentType[], callback: (data: any) => void): void;
    /**
     * Streams the current Item in context.
     * @param callback A callback to process the streamed item.
     */
    streamContextItem(callback: (data: any) => void): void;
    /**
     * Creates and stores an Item in the item store.
     * @param item The Item's payload content.
     * @param callback The callback to process the created Item.
     */
    createItem(item: DecryptedTransferPayload, callback: (data: any) => void): void;
    /**
     * Creates and stores a collection of Items in the item store.
     * @param items The Item(s) payload collection.
     * @param callback The callback to process the created Item(s).
     */
    createItems(items: DecryptedTransferPayload[], callback: (data: any) => void): void;
    /**
     * Deletes an Item from the item store.
     * @param item The Item to delete.
     * @param callback The callback with the result of the operation.
     */
    deleteItem(item: DecryptedTransferPayload, callback: (data: OutgoingItemMessagePayload) => void): void;
    /**
     * Deletes a collection of Items from the item store.
     * @param items The Item(s) to delete.
     * @param callback The callback with the result of the operation.
     */
    deleteItems(items: DecryptedTransferPayload[], callback: (data: OutgoingItemMessagePayload) => void): void;
    /**
     * Performs a custom action to the component manager.
     * @param action
     * @param data
     * @param callback The callback with the result of the operation.
     */
    sendCustomEvent(action: ComponentAction, data: any, callback?: (data: any) => void): void;
    /**
     * Saves an existing Item in the item store.
     * @param item An existing Item to be saved.
     * @param callback
     * @param skipDebouncer
     */
    saveItem(item: DecryptedTransferPayload, callback?: () => void, skipDebouncer?: boolean): void;
    /**
     * Runs a callback before saving an Item.
     * @param item An existing Item to be saved.
     * @param presave Allows clients to perform any actions last second before the save actually occurs (like setting previews).
     * Saves debounce by default, so if a client needs to compute a property on an item before saving, it's best to
     * hook into the debounce cycle so that clients don't have to implement their own debouncing.
     * @param callback
     */
    saveItemWithPresave<C extends ItemContent = ItemContent>(item: DecryptedTransferPayload<C>, presave: any, callback?: () => void): void;
    /**
     * Runs a callback before saving a collection of Items.
     * @param items A collection of existing Items to be saved.
     * @param presave Allows clients to perform any actions last second before the save actually occurs (like setting previews).
     * Saves debounce by default, so if a client needs to compute a property on an item before saving, it's best to
     * hook into the debounce cycle so that clients don't have to implement their own debouncing.
     * @param callback
     */
    saveItemsWithPresave(items: DecryptedTransferPayload[], presave: any, callback?: () => void): void;
    private performSavingOfItems;
    /**
     * Saves a collection of existing Items.
     * @param items The items to be saved.
     * @param callback
     * @param skipDebouncer Allows saves to go through right away rather than waiting for timeout.
     * This should be used when saving items via other means besides keystrokes.
     * @param presave
     */
    saveItems(items: DecryptedTransferPayload[], callback?: () => void, skipDebouncer?: boolean, presave?: any): void;
    /**
     * Lets the host remember the caret in this component and restore it when the note is reopened.
     * Registering again replaces the previous handler.
     */
    registerCaretHandler(handler: CaretHandler): CaretRegistration;
    /**
     * Lets the host show its "scroll to bottom" button for this component and scroll it on request.
     * Registering again replaces the previous container.
     * @param element The element that scrolls the note's content.
     */
    registerScrollContainer(element: HTMLElement, options?: ScrollContainerOptions): ScrollContainerRegistration;
    /** Old hosts omit the capability flag, so registration stays inert until support is explicit. */
    private activateScrollContainer;
    /**
     * Sets a new container size for the current component.
     * @param width The new width.
     * @param height The new height.
     */
    setSize(width: string | number, height: string | number): void;
    /**
     * Sends the Click mouse event to the Standard Notes parent application.
     */
    private mouseClickEvent;
    private jsonObjectForItem;
    /**
     * Gets the Item's appData value for the specified key.
     * Uses the default domain (org.standardnotes.sn).
     * This function is used with Items returned from streamContextItem() and streamItems()
     * @param item The Item to get the appData value from.
     * @param key The key to get the value from.
     */
    getItemAppDataValue(item: OutgoingItemMessagePayload | undefined, key: AppDataField | string): any;
}
