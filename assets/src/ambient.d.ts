declare module 'phoenix_html';

declare module 'phoenix-colocated/coffee_lab' {
  import type { HooksOptions } from 'phoenix_live_view';
  export const hooks: HooksOptions;
}

declare module '*vendor/topbar' {
  const topbar: {
    config(options: { barColors: Record<number, string> }): void;
    show(delay?: number): void;
    hide(): void;
  };
  export default topbar;
}
