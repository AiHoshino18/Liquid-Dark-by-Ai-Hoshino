// Phones whose Android System WebView was never updated (Android 12 came with version 91): a browser function the app uses that they do not have.
// Without it the page stopped at its first line and stayed black. This must stay the FIRST import of main.js.
if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', { value: (o, k) => Object.prototype.hasOwnProperty.call(o, k), writable: true, configurable: true });
