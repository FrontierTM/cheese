import type { DetailedHTMLProps, HTMLAttributes } from "react";

/**
 * `<electrobun-webview>` is registered by the Electrobun preload script at
 * runtime. Declaring it here lets React render the real custom element in JSX.
 * Attributes such as `sandbox` must be set with `setAttribute` (not as JSX
 * props) because React 19 assigns matching element properties directly.
 */
declare module "react" {
  namespace JSX {
    //noinspection JSUnusedGlobalSymbols
    interface IntrinsicElements {
      "electrobun-webview": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
      };
    }
  }
}
